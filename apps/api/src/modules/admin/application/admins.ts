// Gestão de administradores (ADR-040/041, BR-ADM-11..13): listar, convidar, mudar de papel e retirar. Só `SUPER_ADMIN`.
import type { Clock } from "../../../platform/clock/index.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../../platform/errors/index.js";
import { newId } from "../../../platform/ids/index.js";
import { auditContextFields, type AuditAction, type AuditEvent } from "../../audit/index.js";
import { ADMIN_ROLES, keepsActiveSuperAdmin, permissionsOf, type AdminPermission, type AdminRole } from "../domain/permissions.js";
import type { ActorIdentity, RequestContext } from "./accounts.js";

export interface AdminCandidate {
  id: string;
  email: string;
  name: string;
  status: "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED";
  platformRole?: "NONE" | "PLATFORM_ADMIN";
  adminRole?: AdminRole;
  createdAt: Date;
}

export interface AdminsDeps<Trx> {
  /** Só contas de administrador (ADR-041): independentes das de família com o mesmo e-mail. */
  users: {
    byId: (trx: Trx, id: string) => Promise<AdminCandidate | null>;
    adminByEmail: (trx: Trx, email: string) => Promise<AdminCandidate | null>;
    createAdminAccount: (
      trx: Trx,
      account: { id: string; email: string; name: string; adminRole: AdminRole; passwordHash: string; termsVersion: string; createdAt: Date },
    ) => Promise<AdminCandidate>;
    setAdminAccess: (trx: Trx, id: string, changes: { role: AdminRole | null; name?: string; pending?: boolean }) => Promise<AdminCandidate>;
    lockAdmins: (trx: Trx) => Promise<AdminCandidate[]>;
  };
  auth: {
    revokeAllSessions: (trx: Trx, userId: string) => Promise<void>;
    /** Define uma palavra-passe aleatória, termina sessões e envia a ligação de convite. */
    invite: (trx: Trx, user: { id: string; email: string }) => Promise<unknown>;
  };
  /** Leitura fora de transação (`/admin/me`). */
  db: Trx;
  currentTermsVersion: string;
  audit: { record: (trx: Trx, event: AuditEvent) => Promise<void> };
  withTransaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;
  clock: Clock;
}

export interface AdminStanding {
  role: AdminRole;
}

export interface AdminAccountSummary {
  userId: string;
  email: string;
  name: string;
  role: AdminRole;
  status: AdminCandidate["status"];
  createdAt: Date;
}

/** Só um administrador `ACTIVE` com papel conta como administrador (BR-ADM-10). */
export function standingFrom(user: AdminCandidate | null): AdminStanding | null {
  if (user?.status !== "ACTIVE" || user.platformRole !== "PLATFORM_ADMIN" || !user.adminRole) return null;
  return { role: user.adminRole };
}

function requireSuperAdmin(actor: ActorIdentity): void {
  if (!actor.platformAdmin || actor.adminRole !== "SUPER_ADMIN") {
    throw new ForbiddenError({ detail: "Só um Super admin gere administradores." });
  }
}

function parseRole(value: string): AdminRole {
  const role = ADMIN_ROLES.find((r) => r === value);
  if (!role) throw new ValidationError([{ field: "role", message: "inválido" }], { detail: "Papel inválido." });
  return role;
}

const summary = (u: AdminCandidate, role: AdminRole): AdminAccountSummary => ({ userId: u.id, email: u.email, name: u.name, role, status: u.status, createdAt: u.createdAt });

export function createAdminsUseCases<Trx>(deps: AdminsDeps<Trx>) {
  const record = (trx: Trx, actor: ActorIdentity, action: AuditAction, userId: string, context: RequestContext, metadata?: Record<string, string>) =>
    deps.audit.record(trx, {
      occurredAt: deps.clock.now(),
      actorType: "PLATFORM_ADMIN",
      actorUserId: actor.userId,
      action,
      resourceType: "User",
      resourceId: userId,
      result: "SUCCESS",
      requestId: context.requestId,
      ...(metadata ? { metadata } : {}),
      ...auditContextFields(context),
    });

  /** Bloqueia os administradores e confirma que `userId` é um deles e não é o próprio ator. */
  async function lockTarget(trx: Trx, actor: ActorIdentity, userId: string) {
    if (userId === actor.userId) throw new ForbiddenError({ detail: "Não pode mudar o seu próprio acesso." });
    const admins = await deps.users.lockAdmins(trx);
    // O ator tem de continuar a ser super admin ativo DEPOIS do bloqueio (dois super admins a retirarem-se um ao outro).
    const self = admins.find((a) => a.id === actor.userId);
    if (self?.adminRole !== "SUPER_ADMIN" || self.status !== "ACTIVE") throw new ForbiddenError({ detail: "Só um Super admin gere administradores." });
    // Uma conta já retirada (sem papel) não é um administrador.
    const target = admins.find((a) => a.id === userId && a.adminRole);
    if (!target) throw new NotFoundError({ detail: "Administrador não encontrado." });
    return { admins, target };
  }

  return {
    async me(actor: ActorIdentity): Promise<{ userId: string; email: string; name: string; role: AdminRole; permissions: readonly AdminPermission[] }> {
      if (!actor.platformAdmin || !actor.adminRole) throw new ForbiddenError({ detail: "Sem permissão de administração." });
      const user = await deps.users.byId(deps.db, actor.userId);
      if (!user) throw new ForbiddenError({ detail: "Sem permissão de administração." });
      return { userId: user.id, email: user.email, name: user.name, role: actor.adminRole, permissions: permissionsOf(actor.adminRole) };
    },

    async list(actor: ActorIdentity): Promise<AdminAccountSummary[]> {
      requireSuperAdmin(actor);
      const admins = await deps.withTransaction((trx) => deps.users.lockAdmins(trx));
      return admins.flatMap((a) => (a.adminRole ? [summary(a, a.adminRole)] : [])).sort((a, b) => a.email.localeCompare(b.email));
    },

    /** BR-ADM-11: convite. Cria a conta, reenvia um convite pendente ou reativa uma conta retirada. */
    async create(actor: ActorIdentity, input: { email: string; name: string; role: string }, context: RequestContext): Promise<AdminAccountSummary> {
      requireSuperAdmin(actor);
      const role = parseRole(input.role);
      const name = input.name.trim();
      if (name.length < 2) throw new ValidationError([{ field: "name", message: "obrigatório" }], { detail: "Indique o nome da pessoa." });
      const email = input.email.trim().toLowerCase();
      return deps.withTransaction(async (trx) => {
        // Bloqueia os administradores: dois convites em simultâneo não criam estados cruzados.
        await deps.users.lockAdmins(trx);
        const existing = await deps.users.adminByEmail(trx, email);
        if (existing?.adminRole && existing.status !== "PENDING_VERIFICATION") {
          throw new ConflictError({ detail: "Esse e-mail já tem uma conta de administrador. Mude o papel ou retire o acesso na lista." });
        }
        if (existing?.id === actor.userId) throw new ForbiddenError({ detail: "Não pode mudar o seu próprio acesso." });
        const account = existing
          ? await deps.users.setAdminAccess(trx, existing.id, { role, name, pending: true })
          : await deps.users.createAdminAccount(trx, {
              id: newId(),
              email,
              name,
              adminRole: role,
              passwordHash: "!",
              termsVersion: deps.currentTermsVersion,
              createdAt: deps.clock.now(),
            });
        await deps.auth.invite(trx, { id: account.id, email: account.email });
        await record(trx, actor, "ADMIN_ADMIN_CREATE", account.id, context, { role });
        return summary(account, role);
      });
    },

    async changeRole(actor: ActorIdentity, userId: string, input: { role: string }, context: RequestContext): Promise<AdminAccountSummary> {
      requireSuperAdmin(actor);
      const role = parseRole(input.role);
      return deps.withTransaction(async (trx) => {
        const { admins, target } = await lockTarget(trx, actor, userId);
        if (target.adminRole === role) return summary(target, role);
        if (target.adminRole === "SUPER_ADMIN" && !keepsActiveSuperAdmin(admins, userId)) {
          throw new ConflictError({ detail: "Tem de ficar pelo menos um Super admin ativo." });
        }
        await deps.users.setAdminAccess(trx, userId, { role });
        await record(trx, actor, "ADMIN_ADMIN_ROLE_CHANGE", userId, context, { from: target.adminRole ?? "NONE", to: role });
        return summary(target, role);
      });
    },

    async remove(actor: ActorIdentity, userId: string, context: RequestContext): Promise<void> {
      requireSuperAdmin(actor);
      await deps.withTransaction(async (trx) => {
        const { admins, target } = await lockTarget(trx, actor, userId);
        if (target.adminRole === "SUPER_ADMIN" && !keepsActiveSuperAdmin(admins, userId)) {
          throw new ConflictError({ detail: "Tem de ficar pelo menos um Super admin ativo." });
        }
        await deps.users.setAdminAccess(trx, userId, { role: null });
        await deps.auth.revokeAllSessions(trx, userId);
        await record(trx, actor, "ADMIN_ADMIN_REMOVE", userId, context, { role: target.adminRole ?? "NONE" });
      });
    },
  };
}

export type AdminsUseCases = ReturnType<typeof createAdminsUseCases>;
