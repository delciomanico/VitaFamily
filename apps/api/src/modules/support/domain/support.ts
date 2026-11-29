// Regras puras do suporte e dos avisos (ADR-040, BR-SUP-02..13). Sem I/O.

export const SUPPORT_LIMITS = {
  openThreadsPerUser: 3,
  userMessagesPerHour: 30,
  announcementsPerAdminPerHour: 20,
  /** BR-SUP-06: no máximo uma notificação por conversa e canal neste intervalo. */
  noticeCooldownMs: 15 * 60_000,
  retentionMonths: 12,
} as const;

export const THREAD_SUBJECT = { min: 3, max: 120 } as const;
export const MESSAGE_BODY = { min: 1, max: 2000 } as const;
export const ANNOUNCEMENT_TITLE = { min: 3, max: 120 } as const;
export const ANNOUNCEMENT_BODY = { min: 1, max: 1000 } as const;
export const MAX_SELECTED_RECIPIENTS = 100;

export type Side = "USER" | "ADMIN";
export type ThreadStatus = "OPEN" | "CLOSED";
export type Audience = "ALL" | "FAMILY_ADMINS" | "WITHOUT_FAMILY" | "SELECTED";
export type Channel = "PUSH" | "EMAIL";
export type NoticeKind = "ANNOUNCEMENT" | "SUPPORT_MESSAGE";

/** Caracteres de controlo (exceto a mudança de linha) e marcas de direção que permitem disfarçar texto. */
const FORBIDDEN_CHARS = /[^\P{Cc}\n]|[‪-‮⁦-⁩]/gu;

/** Texto de várias linhas, simples: normaliza quebras de linha, remove controlos e apara. */
export function cleanBody(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(FORBIDDEN_CHARS, "").trim();
}

/** Uma só linha (assunto e título: vão para o assunto do e-mail). */
export function cleanLine(value: string): string {
  return cleanBody(value).replace(/\s+/g, " ");
}

export function withinLength(value: string, range: { min: number; max: number }): boolean {
  // Pontos de código, como o `char_length` do PostgreSQL.
  const length = Array.from(value).length;
  return length >= range.min && length <= range.max;
}

/** BR-SUP-12: só `SELECTED` é permitido a quem não pode difundir. */
export function needsBroadcastPermission(audience: Audience): boolean {
  return audience !== "SELECTED";
}

const RETRY_BACKOFF_MS = [1, 5, 15, 60, 240].map((minutes) => minutes * 60_000);

/** Próxima tentativa depois de `attempts` falhas, ou `null` quando se esgotaram. */
export function nextRetryAt(attempts: number, now: Date): Date | null {
  const delay = RETRY_BACKOFF_MS[attempts - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay);
}

export function retentionCutoff(now: Date): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - SUPPORT_LIMITS.retentionMonths);
  return cutoff;
}
