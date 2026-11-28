// Ator do pedido (equivalente a httpx.ActorInfo/httpx.Actor do ADR-012): quem faz o pedido.
// Preenchido pelo middleware de autenticação + pertença à família (M1/M3); o tipo e o mecanismo de
// transporte (AsyncLocalStorage) já existem em M0 para que M1 em diante só tenha de os preencher.
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Identifica quem faz o pedido. `familyId`/`memberId` são `undefined` fora de rotas com contexto
 * de família (ex.: `/users/me`, `/admin/*`). `sessionId` é o `sid` do access token (M1, módulo
 * `auth`) — usado por operações que precisam de distinguir a sessão atual das restantes (ex.:
 * `changePassword` revoga "as outras sessões", `logout` revoga só esta).
 */
/** ADR-040 (BR-ADM-10): papel do administrador; preenchido pelo guarda de `/admin/*`, lido da BD em cada pedido. */
export type AdminRole = "SUPER_ADMIN" | "SUPPORT" | "MODERATOR";

export interface ActorInfo {
  adminRole?: AdminRole;
  userId: string;
  sessionId?: string;
  familyId?: string;
  memberId?: string;
  platformAdmin: boolean;
}

const actorStorage = new AsyncLocalStorage<ActorInfo>();

/**
 * Executa `fn` com `actor` disponível a `getActor()` durante toda a cadeia assíncrona (equivalente
 * a `httpx.WithActor`). Usado pelo middleware de autenticação para envolver o resto do pedido.
 */
export function runWithActor<T>(actor: ActorInfo, fn: () => T): T {
  return actorStorage.run(actor, fn);
}

/** Devolve o ator do pedido atual, ou `undefined` se o pedido não está autenticado. */
export function getActor(): ActorInfo | undefined {
  return actorStorage.getStore();
}

/**
 * Segundo ator, do portal da clínica parceira (D17/D18, ADR-020): `ClinicAccount`, identidade
 * TOTALMENTE separada de `User` (sem `userId`, sem pertença de família). Transporte própio
 * (`AsyncLocalStorage` dedicado, não o mesmo de `ActorInfo`) para que as duas árvores de rotas
 * (`/clinic-portal/*` vs. o resto) nunca partilhem contexto de pedido, mesmo por acidente —
 * decisão explícita do ADR-020, não apenas um União de tipos sobre o mesmo storage.
 */
export interface ClinicActorInfo {
  clinicAccountId: string;
  clinicId: string;
  role: "CLINIC_ADMIN" | "CLINIC_MANAGER" | "CLINIC_DOCTOR";
  /** M14 R (BR-CLN-39): profissional do Médico; ausente em Admin/Gestor. */
  professionalId?: string;
  sessionId: string;
}

const clinicActorStorage = new AsyncLocalStorage<ClinicActorInfo>();

/** Equivalente a `runWithActor`, mas para o ator do portal da clínica (ADR-020). */
export function runWithClinicActor<T>(actor: ClinicActorInfo, fn: () => T): T {
  return clinicActorStorage.run(actor, fn);
}

/** Devolve o ator do portal da clínica do pedido atual, ou `undefined` fora de `/clinic-portal/*`. */
export function getClinicActor(): ClinicActorInfo | undefined {
  return clinicActorStorage.getStore();
}

/**
 * Terceiro ator, do portal do profissional (MK1, ADR-037, BR-MKT-13): `ProfessionalAccount`, identidade separada de `User` e de
 * `ClinicAccount`; `AsyncLocalStorage` próprio. O estado de validação NÃO está aqui (lê-se da BD por pedido, BR-MKT-29).
 */
export interface ProfessionalActorInfo {
  professionalAccountId: string;
  professionalId: string;
  sessionId: string;
}

const professionalActorStorage = new AsyncLocalStorage<ProfessionalActorInfo>();

export function runWithProfessionalActor<T>(actor: ProfessionalActorInfo, fn: () => T): T {
  return professionalActorStorage.run(actor, fn);
}

/** Ator do portal do profissional do pedido atual, ou `undefined` fora de `/professional-portal/*`. */
export function getProfessionalActor(): ProfessionalActorInfo | undefined {
  return professionalActorStorage.getStore();
}
