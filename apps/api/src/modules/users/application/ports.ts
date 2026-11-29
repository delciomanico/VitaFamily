// Portas do módulo `users` (conventions.md §3.2): definidas aqui, implementadas em
// `infrastructure` (Kysely/pg) ou injetadas pela raiz (`audit`, `Clock`). Genéricas em `Trx` para
// que esta camada nunca precise de importar "kysely" (banido em domain/application).
import type { AuditEvent } from "../../audit/index.js";
import type { Clock } from "../../../platform/clock/index.js";
import type { AdminRole, User } from "../domain/user.js";

export interface NewUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  birthDate: string;
  timezone: string;
  termsAcceptedVersion: string;
  termsAcceptedAt: Date;
  createdAt: Date;
  /** ADR-041: omissão `NONE` (conta de família). */
  platformRole?: User["platformRole"];
  adminRole?: AdminRole;
}

/** ADR-041: dados de uma conta de administrador criada por convite. */
export interface NewAdminAccount {
  id: string;
  email: string;
  name: string;
  adminRole: AdminRole;
  /** Valor provisório; `auth` substitui-o na mesma transação por um hash aleatório. */
  passwordHash: string;
  termsVersion: string;
  createdAt: Date;
}

export interface AdminAccessChanges {
  /** `null` retira o acesso (a conta continua a ser de administrador, inerte). */
  role: AdminRole | null;
  name?: string;
  /** Volta a convite por aceitar: `PENDING_VERIFICATION`, sem suspensão. */
  pending?: boolean;
}

export interface ProfileChanges {
  name?: string;
  timezone?: string;
}

export interface AccountListFilter {
  status?: User["status"];
  /** BR-ADM-01: pesquisa parcial (sem distinguir maiúsculas) por e-mail ou nome. */
  q?: string;
  limit: number;
  cursor?: string;
}

export interface AccountPage {
  items: User[];
  nextCursor: string | null;
}

/** `null` = reativar (BR-ACC-05: a conta volta ao estado anterior à suspensão). */
export interface Suspension {
  at: Date;
  reason: string;
}

export interface UsersRepository<Trx> {
  insert(trx: Trx, record: NewUserRecord): Promise<User>;
  /** ADR-041: o e-mail só é único dentro de cada tipo de conta. */
  findByEmail(trx: Trx, email: string, platformRole: User["platformRole"]): Promise<User | null>;
  findById(trx: Trx, id: string): Promise<User | null>;
  updateProfile(trx: Trx, id: string, changes: ProfileChanges): Promise<User>;
  updateTermsAcceptance(trx: Trx, id: string, version: string, acceptedAt: Date): Promise<User>;
  updateEmailVerified(trx: Trx, id: string, verifiedAt: Date): Promise<User>;
  updatePasswordHash(trx: Trx, id: string, passwordHash: string): Promise<void>;
  /** Para `admin` (FR-ADM-01): contas de família, por ordem de criação. */
  listAll(trx: Trx, filter: AccountListFilter): Promise<AccountPage>;
  setSuspension(trx: Trx, id: string, suspension: Suspension | null): Promise<User>;
  /** Só afeta contas de administrador (o tipo de uma conta nunca muda). */
  updateAdminAccess(trx: Trx, id: string, changes: AdminAccessChanges): Promise<User>;
  /** Todos os administradores, bloqueados até ao fim da transação (BR-ADM-13). */
  lockAdmins(trx: Trx): Promise<User[]>;
  /** Contas `ACTIVE` sem papel de administrador (destinatários de avisos, BR-SUP-11); `onlyIds` filtra uma escolha. */
  listActiveNonAdminIds(trx: Trx, onlyIds?: string[]): Promise<string[]>;
  findBriefs(trx: Trx, ids: string[]): Promise<{ id: string; email: string; name: string }[]>;
  /** Eliminação definitiva (BR-ACC-07): sessões, tokens e preferências saem por cascata. */
  deleteById(trx: Trx, id: string): Promise<void>;
}

export interface AuditPort<Trx> {
  record(trx: Trx, event: AuditEvent): Promise<void>;
}

/** Equivalente a `withTransaction` de `platform/db`, mas opaco em `Trx` (sem importar "kysely"). */
export type WithTransaction<Trx> = <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;

export interface UsersDeps<Trx> {
  usersRepo: UsersRepository<Trx>;
  audit: AuditPort<Trx>;
  /** Ligação não transacional, para leituras que não escrevem (ex.: `getMe`). */
  db: Trx;
  withTransaction: WithTransaction<Trx>;
  clock: Clock;
  /** `TERMS_VERSION` (config) — injetada pela raiz, nunca lida diretamente aqui. */
  currentTermsVersion: string;
}
