// Gestão de administradores (ADR-040, BR-ADM-11..13): listar, promover, mudar de papel e retirar. Só `SUPER_ADMIN`.
import type { Clock } from "../../../platform/clock/index.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../../platform/errors/index.js";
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
  users: {
    byId: (trx: Trx, id: string) => Promise<AdminCandidate | null>;
    byEmail: (trx: Trx, email: string) => Promise<AdminCandidate | null>;
    lockAdmins: (trx: Trx) => Promise<AdminCandidate[]>;
    setPlatformRole: (trx: Trx, id: string, role: "NONE" | "PLATFORM_ADMIN", adminRole?: AdminRole) => Promise<unknown>;
  };
  families: { countFamiliesOfUser: (trx: Trx, userId: string) => Promise<number> };
  auth: { revokeAllSessions: (trx: Trx, userId: string) => Promise<void> };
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
    const target = admins.find((a) => a.id === userId);
    if (!target) throw new NotFoundError({ detail: "Administrador não encontrado." });
    return { admins, target };
  }

  return {
    me(actor: ActorIdentity): { role: AdminRole; permissions: readonly AdminPermission[] } {
      if (!actor.platformAdmin || !actor.adminRole) throw new ForbiddenError({ detail: "Sem permissão de administração." });
      return { role: actor.adminRole, permissions: permissionsOf(actor.adminRole) };
    },

    async list(actor: ActorIdentity): Promise<AdminAccountSummary[]> {
      requireSuperAdmin(actor);
      const admins = await deps.withTransaction((trx) => deps.users.lockAdmins(trx));
      return admins.flatMap((a) => (a.adminRole ? [summary(a, a.adminRole)] : [])).sort((a, b) => a.email.localeCompare(b.email));
    },

    async create(actor: ActorIdentity, input: { email: string; role: string }, context: RequestContext): Promise<AdminAccountSummary> {
      requireSuperAdmin(actor);
      const role = parseRole(input.role);
      return deps.withTransaction(async (trx) => {
        const user = await deps.users.byEmail(trx, input.email.trim().toLowerCase());
        if (!user) throw new NotFoundError({ detail: "Não existe conta com esse e-mail. A pessoa tem de se registar primeiro." });
        if (user.platformRole === "PLATFORM_ADMIN") throw new ConflictError({ detail: "Essa conta já é de administrador." });
        if (user.status !== "ACTIVE") throw new ConflictError({ detail: "A conta tem de estar ativa e com o e-mail verificado." });
        // BR-ADM-12: o administrador não acede a dados de saúde — promover quem tem família cortava-lhe o acesso a eles.
        if ((await deps.families.countFamiliesOfUser(trx, user.id)) > 0) {
          throw new ConflictError({ detail: "A conta pertence a uma família. Use uma conta dedicada à administração." });
        }
        await deps.users.setPlatformRole(trx, user.id, "PLATFORM_ADMIN", role);
        await record(trx, actor, "ADMIN_ADMIN_CREATE", user.id, context, { role });
        return summary(user, role);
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
        await deps.users.setPlatformRole(trx, userId, "PLATFORM_ADMIN", role);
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
        await deps.users.setPlatformRole(trx, userId, "NONE");
        await deps.auth.revokeAllSessions(trx, userId);
        await record(trx, actor, "ADMIN_ADMIN_REMOVE", userId, context, { role: target.adminRole ?? "NONE" });
      });
    },
  };
}

export type AdminsUseCases = ReturnType<typeof createAdminsUseCases>;
