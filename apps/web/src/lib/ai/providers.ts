import { hasApiBackend } from '@/lib/apiClient'
import type { AiProviderId } from '@/types/ai'

/*
 * Adaptadores dos fornecedores de IA (porta `callProvider`; ADR-015: substituíveis). A chamada sai DIRETAMENTE do dispositivo para o fornecedor
 * (BR-AI-01): a Vita não faz de relé. CORS e quotas por fornecedor ficam por confirmar no *spike* (OP-133): um fornecedor sem CORS utilizável
 * não deve ser oferecido. Nunca se regista nem se propaga o corpo de uma resposta de erro (pode conter dados): só uma categoria.
 */

/** Sempre a chave de API da conta do próprio utilizador: o limite e os custos são os dessa conta (ADR-039, emenda de 2026-11-29). */
export type ProviderCredential = { kind: 'apiKey'; key: string }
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
  /** Onde o utilizador cria a chave (texto, sem ligação com dados). */
  keyHelp: string
  /** Página do fornecedor onde se cria a chave (abre noutro separador, sem dados). */
  keyUrl?: string
}

export const PROVIDERS: ProviderInfo[] = [
  { id: 'GEMINI', label: 'Gemini (Google)', keyHelp: 'Com a sua conta Google, crie uma chave de API no Google AI Studio e cole-a aqui.', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'CLAUDE', label: 'Claude (Anthropic)', keyHelp: 'Crie uma chave de API na sua conta de programador da Anthropic (console.anthropic.com).' },
  { id: 'OPENAI', label: 'ChatGPT (OpenAI)', keyHelp: 'Crie uma chave de API na sua conta de programador da OpenAI (platform.openai.com).' },
]

export const providerLabel = (id: AiProviderId): string => PROVIDERS.find((p) => p.id === id)?.label ?? id

/** Limite atingido ou fornecedor ocupado (529: sobrecarga na Anthropic). */
const BUSY_STATUSES = [429, 500, 502, 503, 504, 529]

interface ModelChoice {
  model: string
  fallbackModel: string | null
}

/**
 * Modelos por omissão; o administrador escolhe outros (ADR-040, `GET /platform/config` → `applyModelConfig`). Confirmar a disponibilidade na
 * conta do utilizador (OP-133). No Gemini o modelo leve é o principal (mais rápido, quota maior).
 */
const DEFAULT_MODELS: Record<AiProviderId, ModelChoice> = {
  CLAUDE: { model: 'claude-haiku-5-5', fallbackModel: null },
  OPENAI: { model: 'gpt-4o-mini', fallbackModel: null },
  GEMINI: { model: 'gemini-flash-lite-latest', fallbackModel: 'gemini-flash-latest' },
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

const isBusy = (error: unknown): error is ProviderError => error instanceof ProviderError && error.status !== undefined && BUSY_STATUSES.includes(error.status)

/**
 * Chama com o modelo principal e, com limite atingido ou fornecedor ocupado, passa ao de reserva. Se também falhar, o «limite atingido» (429) é
 * a informação que prevalece.
 */
async function withFallback<T>(id: AiProviderId, call: (model: string) => Promise<T>): Promise<T> {
  const { model, fallbackModel } = models[id]
  try {
    return await call(model)
  } catch (first) {
    if (!fallbackModel || !isBusy(first)) throw first
    return call(fallbackModel).catch((second: unknown) => {
      throw first.status !== 429 && isBusy(second) ? second : first
    })
  }
}

const MAX_TOKENS = 1400
/** Nos modelos Gemini atuais o «raciocínio» conta para o limite de saída: com 1400 a resposta podia vir cortada ou vazia. */
const GEMINI_MAX_TOKENS = 8192
/** Sem isto, um fornecedor que não responde deixava o botão a girar para sempre. */
export const PROVIDER_TIMEOUT_MS = 45_000

function failureFor(status: number): ProviderFailure {
  if (status === 401 || status === 403) return 'AUTH'
  if (BUSY_STATUSES.includes(status)) return 'QUOTA' // limite ou fornecedor ocupado: tentar mais tarde
  return 'FAILED'
}

/** A Google responde 400 (e não 401) a uma chave inválida. Do corpo só se lê este código; nada mais sai daqui. */
async function isInvalidKey(response: Response): Promise<boolean> {
  try {
    const body = (await response.json()) as { error?: { details?: Array<{ reason?: unknown }> } }
    return body.error?.details?.some((detail) => detail.reason === 'API_KEY_INVALID') === true
  } catch {
    return false
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal, retry = true): Promise<unknown> {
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
  // Fornecedor temporariamente sobrecarregado: uma segunda tentativa curta antes de desistir (o Gemini passa antes a outro modelo).
  if (retry && [500, 502, 503, 504].includes(response.status)) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return post(url, headers, body, signal, false)
  }
  if (response.status === 400 && (await isInvalidKey(response))) throw new ProviderError('AUTH', 400)
  if (!response.ok) throw new ProviderError(failureFor(response.status), response.status)
  try {
    return (await response.json()) as unknown
  } catch {
    throw new ProviderError('FAILED')
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

type Adapter = (credential: ProviderCredential, request: ProviderRequest, signal?: AbortSignal) => Promise<string>

const secret = (credential: ProviderCredential): string => credential.key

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
    const generate = async (model: string) => {
      const call = (thinking: boolean) =>
        post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          { 'x-goog-api-key': secret(credential) },
          {
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            // «Raciocínio» no nível baixo: as respostas chegam bastante mais depressa.
            generationConfig: { responseMimeType: 'application/json', maxOutputTokens: GEMINI_MAX_TOKENS, ...(thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
          },
          signal,
          false,
        )
      try {
        return await call(true)
      } catch (error) {
        // Um modelo que não aceite este parâmetro responde 400: repete-se sem ele.
        if (error instanceof ProviderError && error.status === 400 && error.failure !== 'AUTH') return call(false)
        throw error
      }
    }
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
