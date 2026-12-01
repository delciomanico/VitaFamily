// Validação pela Ordem dos Médicos de Angola (BR-MKT-82, ADR-042): funções puras sobre o registo público. Sem I/O.
import { ValidationError } from "../../../platform/errors/index.js";

/** Um registo devolvido pela consulta pública da Ordem (só os campos de que precisamos). */
export interface OrderMember {
  orderNumber: string;
  name: string;
  /** `inscrito` = inscrição em vigor; qualquer outro valor (`cancelado`, …) não valida. */
  status: string;
  profession: string;
  specialties: string[];
  region: string | null;
}

/** Mensagem única para qualquer falha de correspondência: não revela se o n.º existe, se está inscrito nem se o nome difere. */
export const ORDER_NOT_VALIDATED_DETAIL = "Não foi possível validar com estes dados. Reveja-os ou use a validação manual.";

export function orderValidationError(field: string): ValidationError {
  return new ValidationError([{ field, message: "não confere com o registo da Ordem" }], { detail: ORDER_NOT_VALIDATED_DETAIL });
}

const ORDER_NUMBER = /^\d{1,6}(-[A-Za-z])?$/;

/** `1234`, `1234-A`, `1234-E` (como na carteira); devolve em maiúsculas. */
export function normalizeOrderNumber(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!ORDER_NUMBER.test(trimmed)) {
    throw new ValidationError([{ field: "orderNumber", message: "formato esperado: 1234, 1234-A ou 1234-E" }], { detail: "N.º de Ordem inválido." });
  }
  return trimmed.toUpperCase();
}

/** Sem acentos, minúsculas, só letras/dígitos separados por um espaço. */
export function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Todas as palavras indicadas (≥ 2) constam do nome oficial; ignora partículas de 1–2 letras («da», «de», «do»). */
export function nameMatches(typed: string, official: string): boolean {
  const significant = (text: string) => normalizeName(text).split(" ").filter((word) => word.length > 2);
  const typedWords = significant(typed);
  if (typedWords.length < 2) return false;
  const officialWords = new Set(significant(official));
  return typedWords.every((word) => officialWords.has(word));
}

/** A pesquisa devolve também `1234-A`/`1234-E` para `q=1234`: só a correspondência exata do n.º conta. */
export function selectExactMember(items: readonly OrderMember[], orderNumber: string): OrderMember | null {
  return items.find((item) => item.orderNumber.trim().toUpperCase() === orderNumber) ?? null;
}

/** Inscrição em vigor e profissão da Ordem (`Medicina` ou `Medicina Dentária`; a Ordem inscreve ambas). */
const ACCEPTED_PROFESSIONS = new Set(["medicina", "medicina dentaria"]);
export function isActivePhysician(member: OrderMember): boolean {
  return member.status.trim().toLowerCase() === "inscrito" && ACCEPTED_PROFESSIONS.has(normalizeName(member.profession));
}

export const DEFAULT_ORDER_SPECIALTY = "Clínico geral";

/** Especialidades oficiais (sem repetidos, ≤ 5, 2–80 caracteres) ou a omissão «Clínico geral». */
export function specialtyNamesOf(member: OrderMember): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of member.specialties) {
    const name = raw.trim().replace(/\s+/g, " ");
    const key = name.toLowerCase();
    if (name.length < 2 || name.length > 80 || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return (names.length > 0 ? names : [DEFAULT_ORDER_SPECIALTY]).slice(0, 5);
}
