// Fornecedores e modelos do assistente de IA escolhidos pelo administrador (ADR-040, BR-ADM-16/17). Puro.
// ADR-039 mantém-se: a chave é do utilizador e a chamada sai do dispositivo; aqui só se guarda QUE modelos a app usa.

export const AI_PROVIDERS = ["GEMINI", "CLAUDE", "OPENAI"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export interface AiProviderConfig {
  provider: AiProvider;
  enabled: boolean;
  model: string;
  fallbackModel: string | null;
}

/** O identificador entra num URL do fornecedor: sem `/`, `?`, `#`, espaços nem começo por ponto. */
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export const DEFAULT_AI_PROVIDERS: readonly AiProviderConfig[] = [
  { provider: "GEMINI", enabled: true, model: "gemini-flash-lite-latest", fallbackModel: "gemini-flash-latest" },
  { provider: "CLAUDE", enabled: true, model: "claude-haiku-5-5", fallbackModel: null },
  { provider: "OPENAI", enabled: true, model: "gpt-4o-mini", fallbackModel: null },
];

export interface AiSettingsIssue {
  field: string;
  message: string;
}

/** Exige os três fornecedores, cada um uma vez, com modelos bem formados. Devolve a lista normalizada (ordem fixa) ou os problemas. */
export function checkAiProviders(input: readonly unknown[]): { ok: true; providers: AiProviderConfig[] } | { ok: false; issues: AiSettingsIssue[] } {
  const issues: AiSettingsIssue[] = [];
  const found = new Map<AiProvider, AiProviderConfig>();
  for (const entry of input) {
    const raw = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
    const provider = AI_PROVIDERS.find((p) => p === raw.provider);
    if (!provider || found.has(provider)) {
      issues.push({ field: "providers", message: "cada fornecedor exatamente uma vez" });
      continue;
    }
    const model = typeof raw.model === "string" ? raw.model.trim() : "";
    const fallback = typeof raw.fallbackModel === "string" && raw.fallbackModel.trim() !== "" ? raw.fallbackModel.trim() : null;
    if (!MODEL_PATTERN.test(model)) issues.push({ field: `${provider}.model`, message: "identificador de modelo inválido" });
    if (fallback !== null && !MODEL_PATTERN.test(fallback)) issues.push({ field: `${provider}.fallbackModel`, message: "identificador de modelo inválido" });
    found.set(provider, { provider, enabled: raw.enabled === true, model, fallbackModel: fallback });
  }
  if (found.size !== AI_PROVIDERS.length && issues.length === 0) issues.push({ field: "providers", message: "cada fornecedor exatamente uma vez" });
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    providers: AI_PROVIDERS.flatMap((p) => {
      const config = found.get(p);
      return config ? [config] : [];
    }),
  };
}
