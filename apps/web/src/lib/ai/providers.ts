import { hasApiBackend } from '@/lib/apiClient'
import type { AiProviderId } from '@/types/ai'

/*
 * Adaptadores dos fornecedores de IA (porta `callProvider`; ADR-015: substituíveis). A chamada sai DIRETAMENTE do dispositivo para o fornecedor
 * (BR-AI-01): a Vita não faz de relé. CORS e quotas por fornecedor ficam por confirmar no *spike* (OP-133): um fornecedor sem CORS utilizável
 * não deve ser oferecido. Nunca se regista nem se propaga o corpo de uma resposta de erro (pode conter dados): só uma categoria.
 */

export type ProviderCredential = { kind: 'apiKey'; key: string } | { kind: 'token'; token: string }
export type ProviderFailure = 'AUTH' | 'QUOTA' | 'NETWORK' | 'FAILED'

export class ProviderError extends Error {
  constructor(readonly failure: ProviderFailure, readonly status?: number) {
    super(failure)
    this.name = 'ProviderError'
  }
}

export interface ProviderRequest {
  system: string
  user: string
}

export interface ProviderInfo {
  id: AiProviderId
  /** Nome para o utilizador. */
  label: string
  /** Como se liga: login Google ou chave de API da conta de programador do utilizador. */
  connect: 'google' | 'apiKey'
  /** Onde o utilizador cria a chave (texto, sem ligação com dados). */
  keyHelp?: string
}

export const PROVIDERS: ProviderInfo[] = [
  { id: 'GEMINI', label: 'Gemini (Google)', connect: 'google' },
  { id: 'CLAUDE', label: 'Claude (Anthropic)', connect: 'apiKey', keyHelp: 'Crie uma chave de API na sua conta de programador da Anthropic (console.anthropic.com).' },
  { id: 'OPENAI', label: 'ChatGPT (OpenAI)', connect: 'apiKey', keyHelp: 'Crie uma chave de API na sua conta de programador da OpenAI (platform.openai.com).' },
]

export const providerLabel = (id: AiProviderId): string => PROVIDERS.find((p) => p.id === id)?.label ?? id

interface ModelChoice {
  model: string
  fallbackModel: string | null
}

/**
 * Modelos por omissão; o administrador escolhe outros (ADR-040, `GET /platform/config` → `applyModelConfig`). Confirmar a disponibilidade na
 * conta do utilizador (OP-133). Se o principal continuar sobrecarregado, tenta-se o de reserva.
 */
const DEFAULT_MODELS: Record<AiProviderId, ModelChoice> = {
  CLAUDE: { model: 'claude-haiku-5-5', fallbackModel: null },
  OPENAI: { model: 'gpt-4o-mini', fallbackModel: null },
  GEMINI: { model: 'gemini-flash-latest', fallbackModel: 'gemini-flash-lite-latest' },
}
/** O nome entra no URL do Gemini: nada fora deste padrão é usado, venha de onde vier. */
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
let models: Record<AiProviderId, ModelChoice> = { ...DEFAULT_MODELS }

export function applyModelConfig(configs: ReadonlyArray<{ provider: AiProviderId; model: string; fallbackModel: string | null }>): void {
  const next = { ...DEFAULT_MODELS }
  for (const config of configs) {
    if (!MODEL_PATTERN.test(config.model)) continue
    const fallback = config.fallbackModel !== null && MODEL_PATTERN.test(config.fallbackModel) ? config.fallbackModel : null
    next[config.provider] = { model: config.model, fallbackModel: fallback }
  }
  models = next
}

/** Chama com o modelo principal e, se o fornecedor estiver sobrecarregado, com o de reserva. */
async function withFallback<T>(id: AiProviderId, call: (model: string) => Promise<T>): Promise<T> {
  const { model, fallbackModel } = models[id]
  try {
    return await call(model)
  } catch (error) {
    if (fallbackModel && error instanceof ProviderError && (error.status === 503 || error.status === 529)) return call(fallbackModel)
    throw error
  }
}

const MAX_TOKENS = 1400
/** Nos modelos Gemini atuais o «raciocínio» conta para o limite de saída: com 1400 a resposta podia vir cortada ou vazia. */
const GEMINI_MAX_TOKENS = 8192
/** Sem isto, um fornecedor que não responde deixava o botão a girar para sempre. */
export const PROVIDER_TIMEOUT_MS = 45_000

function failureFor(status: number): ProviderFailure {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return 'QUOTA' // limite ou fornecedor ocupado: tentar mais tarde
  return 'FAILED'
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal, retried = false): Promise<unknown> {
  let response: Response
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), PROVIDER_TIMEOUT_MS)
  const abort = () => timeout.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: timeout.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch {
    // Demorou demais = fornecedor ocupado; o resto é falha de rede.
    throw new ProviderError(timeout.signal.aborted && !signal?.aborted ? 'QUOTA' : 'NETWORK')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
  // Fornecedor temporariamente sobrecarregado (ex.: Gemini 503): uma segunda tentativa curta antes de desistir.
  if (!retried && [500, 502, 503, 504].includes(response.status)) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return post(url, headers, body, signal, true)
  }
  if (!response.ok) throw new ProviderError(failureFor(response.status), response.status)
  try {
    return (await response.json()) as unknown
  } catch {
    throw new ProviderError('FAILED')
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

type Adapter = (credential: ProviderCredential, request: ProviderRequest, signal?: AbortSignal) => Promise<string>

const secret = (credential: ProviderCredential): string => (credential.kind === 'apiKey' ? credential.key : credential.token)

const adapters: Record<AiProviderId, Adapter> = {
  CLAUDE: async (credential, { system, user }, signal) => {
    const data = (await withFallback('CLAUDE', (model) =>
      post(
        'https://api.anthropic.com/v1/messages',
        { 'x-api-key': secret(credential), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        { model, max_tokens: MAX_TOKENS, system, messages: [{ role: 'user', content: user }] },
        signal,
      ),
    )) as { content?: Array<{ text?: unknown }> }
    return text(data.content?.[0]?.text)
  },
  OPENAI: async (credential, { system, user }, signal) => {
    const data = (await withFallback('OPENAI', (model) =>
      post(
        'https://api.openai.com/v1/chat/completions',
        { Authorization: `Bearer ${secret(credential)}` },
        { model, max_tokens: MAX_TOKENS, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] },
        signal,
      ),
    )) as { choices?: Array<{ message?: { content?: unknown } }> }
    return text(data.choices?.[0]?.message?.content)
  },
  GEMINI: async (credential, { system, user }, signal) => {
    const generate = (model: string) =>
      post(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { Authorization: `Bearer ${secret(credential)}` },
        { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { responseMimeType: 'application/json', maxOutputTokens: GEMINI_MAX_TOKENS } },
        signal,
      )
    const data = (await withFallback('GEMINI', generate)) as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> }
    return text(data.candidates?.[0]?.content?.parts?.[0]?.text)
  },
}

/** Resposta de demonstração (sem backend real não há fornecedor nem dados: nada sai do dispositivo). */
const DEMO_ANSWER = JSON.stringify({
  summary: 'Este é um exemplo de demonstração: as tomas confirmadas mantiveram-se estáveis no período.',
  observations: ['A adesão foi mais baixa numa das semanas do período.', 'Houve poucos exames com resultados registados.'],
  generalGuidance: ['Manter o registo das tomas ajuda a ver a evolução.', 'Se tiver dúvidas sobre os resultados, fale com um profissional de saúde.'],
  urgency: 'ROUTINE',
})

let override: Adapter | undefined
/** Só para testes: substitui a chamada ao fornecedor. */
export function setProviderOverrideForTests(adapter: Adapter | undefined): void {
  override = adapter
}

/** Chama o fornecedor com a credencial do utilizador e devolve o texto cru da resposta (a validar/filtrar a seguir). */
export async function callProvider(id: AiProviderId, credential: ProviderCredential, request: ProviderRequest, signal?: AbortSignal): Promise<string> {
  if (override) return override(credential, request, signal)
  if (!hasApiBackend()) return DEMO_ANSWER
  return adapters[id](credential, request, signal)
}
