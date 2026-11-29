// Limites de taxa do assistente (BR-AI-13: 20/hora e 100/dia por utilizador nas sessões; 20/hora no consentimento; ADR-038). Fechado: se o suporte
// falhar, `RateLimiterUnavailableError` (503) sobe e o pedido não passa. `subject` é sempre o id do utilizador (UUID, sem PII).
import { RateLimitedError } from "../../../platform/errors/index.js";
import type { RateLimiter, RateLimitRule } from "../../../platform/rate-limit/async.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const AI_RATE_LIMITS = {
  "session-hour": { max: 20, windowMs: HOUR_MS },
  "session-day": { max: 100, windowMs: DAY_MS },
  "consent-hour": { max: 20, windowMs: HOUR_MS },
  read: { max: 60, windowMs: MINUTE_MS },
} as const satisfies Record<string, RateLimitRule>;

export type AiLimit = keyof typeof AI_RATE_LIMITS;

export interface AiUsageWindow {
  limit: number;
  remaining: number;
  /** 0 enquanto houver pedidos; esgotado, segundos até libertar o próximo. */
  retryAfterSeconds: number;
}

export interface AiUsage {
  hourly: AiUsageWindow;
  daily: AiUsageWindow;
}

/** Quanto resta ao utilizador (janelas deslizantes de 1 h e 24 h). Só lê: não gasta nenhum pedido. */
export async function readAiUsage(limiter: RateLimiter, subject: string): Promise<AiUsage> {
  const window = async (rule: AiLimit): Promise<AiUsageWindow> => {
    const decision = await limiter.peek({ rule, subject }, AI_RATE_LIMITS[rule]);
    return { limit: AI_RATE_LIMITS[rule].max, remaining: decision.remaining, retryAfterSeconds: decision.allowed ? 0 : Math.max(1, Math.ceil(decision.retryAfterMs / 1000)) };
  };
  return { hourly: await window("session-hour"), daily: await window("session-day") };
}

export async function enforceAiRate(limiter: RateLimiter, rule: AiLimit, subject: string): Promise<void> {
  const decision = await limiter.consume({ rule, subject }, AI_RATE_LIMITS[rule]);
  if (!decision.allowed) throw new RateLimitedError(Math.max(1, decision.retryAfterMs));
}
