import { RateLimitedError, ValidationError } from "../../../platform/errors/index.js";
import { decodeCursor, encodeCursor, parsePageParams, type KeysetCursor, type Page } from "../../../platform/page/index.js";
import { MESSAGE_BODY, THREAD_SUBJECT, cleanBody, cleanLine, withinLength } from "../domain/support.js";

export const HOUR_MS = 3_600_000;
export const MESSAGES_PAGE = 50;

export function requireSubject(value: string): string {
  const subject = cleanLine(value);
  if (!withinLength(subject, THREAD_SUBJECT)) throw new ValidationError([{ field: "subject", message: "entre 3 e 120 caracteres" }], { detail: "Assunto inválido." });
  return subject;
}

export function requireBody(value: string): string {
  const body = cleanBody(value);
  if (!withinLength(body, MESSAGE_BODY)) throw new ValidationError([{ field: "body", message: "entre 1 e 2000 caracteres" }], { detail: "Escreva uma mensagem (até 2000 caracteres)." });
  return body;
}

export function assertWithinHourlyLimit(count: number, max: number, detail: string): void {
  if (count >= max) throw new RateLimitedError(HOUR_MS, { detail });
}

export interface PageQuery {
  limit?: number;
  cursor?: string;
}

export function pageParams(query: PageQuery): { limit: number; cursor?: KeysetCursor } {
  const { limit, cursor } = parsePageParams(query.limit === undefined ? undefined : String(query.limit), query.cursor);
  return { limit, ...(cursor ? { cursor: decodeCursor(cursor) } : {}) };
}

/** Recebe `limit + 1` linhas e corta a página, com o cursor da última devolvida. */
export function toPage<T>(rows: T[], limit: number, keyOf: (row: T) => { at: Date; id: string }): Page<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  const key = last === undefined ? undefined : keyOf(last);
  return { items, nextCursor: rows.length > limit && key ? encodeCursor({ createdAt: key.at.toISOString(), id: key.id }) : null };
}
