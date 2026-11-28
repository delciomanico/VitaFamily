import type { Request } from "express";

export const body = (req: Request): Record<string, unknown> => (typeof req.body === "object" && req.body !== null ? (req.body as Record<string, unknown>) : {});

export function queryString(req: Request, name: string): string | undefined {
  const value: unknown = req.query[name];
  return typeof value === "string" ? value : undefined;
}

/** O validador do contrato já converte inteiros; sem ele (testes) vêm como texto. */
export function queryNumber(req: Request, name: string): number | undefined {
  const value: unknown = req.query[name];
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  const n = Number(value);
  return Number.isInteger(n) ? n : undefined;
}

export function pageQuery(req: Request): { limit?: number; cursor?: string } {
  const limit = queryNumber(req, "limit");
  const cursor = queryString(req, "cursor");
  return { ...(limit !== undefined ? { limit } : {}), ...(cursor !== undefined ? { cursor } : {}) };
}
