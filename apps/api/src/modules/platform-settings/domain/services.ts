// Catálogo fechado de serviços desligáveis e o mapa rota → serviço (ADR-040, BR-ADM-14/15). Puro.
// Só ações NOVAS são recusadas; leitura, fecho e revogação continuam. Autenticação, saúde, medicação, lembretes, exportação e eliminação
// não aparecem aqui de propósito: não se podem desligar.

export const SERVICE_KEYS = [
  "family_signup",
  "professional_signup",
  "marketplace_search",
  "marketplace_booking",
  "professional_messaging",
  "record_sharing",
  "document_upload",
  "ai_assistant",
  "support_chat",
] as const;

export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const DEFAULT_DISABLED_MESSAGE = "Este serviço está temporariamente indisponível.";
export const MAX_MESSAGE_LENGTH = 200;

interface Rule {
  service: ServiceKey;
  methods: readonly string[];
  pattern: RegExp;
}

const MEMBER = "^/families/[^/]+/members/[^/]+";
const rule = (service: ServiceKey, methods: readonly string[], pattern: string): Rule => ({ service, methods, pattern: new RegExp(pattern) });

const RULES: readonly Rule[] = [
  rule("family_signup", ["POST"], "^/auth/register$"),
  rule("professional_signup", ["POST"], "^/professional-portal/auth/register$"),
  rule("marketplace_search", ["GET", "HEAD"], "^/marketplace(/|$)"),
  rule("marketplace_booking", ["POST"], `${MEMBER}/bookings$`),
  rule("professional_messaging", ["POST"], `${MEMBER}/conversations(/[^/]+/messages)?$`),
  rule("professional_messaging", ["POST"], "^/professional-portal/conversations/[^/]+/messages$"),
  rule("record_sharing", ["POST"], `${MEMBER}/record-shares$`),
  rule("document_upload", ["POST"], `${MEMBER}/documents$`),
  rule("ai_assistant", ["PUT"], `${MEMBER}/ai/consents/[^/]+$`),
  rule("ai_assistant", ["POST"], `${MEMBER}/ai/sessions$`),
  rule("support_chat", ["POST"], "^/users/me/support-threads(/[^/]+/messages)?$"),
];

/** Minúsculas e sem barras finais: o Express encaminha sem distinguir maiúsculas nem a barra final. */
export function normalizePath(path: string): string {
  return path.toLowerCase().replace(/\/+$/, "") || "/";
}

/** Serviço de que o pedido depende, ou `null` se nada o pode desligar. `path` sem o prefixo `/api/v1`. */
export function serviceForRequest(method: string, path: string): ServiceKey | null {
  const normalized = normalizePath(path);
  const verb = method.toUpperCase();
  return RULES.find((r) => r.methods.includes(verb) && r.pattern.test(normalized))?.service ?? null;
}
