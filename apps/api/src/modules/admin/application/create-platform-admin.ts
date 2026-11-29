// CLI `create-platform-admin <email> [nome]` (environment.md §4, ADR-041): o primeiro Super admin é criado por um comando explícito e
// auditado — nunca há conta admin por defeito. Cria ou RECUPERA a conta de administrador (independente de qualquer conta de família com
// o mesmo e-mail) e devolve a ligação para definir a palavra-passe, que o operador vê no terminal (funciona sem SMTP).
import type { Clock } from "../../../platform/clock/index.js";
import { newId } from "../../../platform/ids/index.js";
import type { AuditEvent } from "../../audit/index.js";

type AdminRole = "SUPER_ADMIN" | "SUPPORT" | "MODERATOR";

interface AdminRecord {
  id: string;
  email: string;
  status: "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED";
  adminRole?: AdminRole;
}

export interface PlatformAdminUsersPort<Trx> {
  adminByEmail: (trx: Trx, email: string) => Promise<AdminRecord | null>;
  createAdminAccount: (
    trx: Trx,
    account: { id: string; email: string; name: string; adminRole: AdminRole; passwordHash: string; termsVersion: string; createdAt: Date },
  ) => Promise<AdminRecord>;
  setAdminAccess: (trx: Trx, id: string, changes: { role: AdminRole | null; name?: string; pending?: boolean }) => Promise<AdminRecord>;
}

export interface CreatePlatformAdminDeps<Trx> {
  users: PlatformAdminUsersPort<Trx>;
  /** `auth.adminAccess` (ligado na composição). */
  access: {
    invite: (trx: Trx, user: { id: string; email: string }) => Promise<{ link: string }>;
    reset: (trx: Trx, user: { id: string; email: string }) => Promise<{ link: string }>;
  };
  currentTermsVersion: string;
  audit: { record: (trx: Trx, event: AuditEvent) => Promise<void> };
  withTransaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;
  clock: Clock;
}

export interface CreatePlatformAdminResult {
  /** `INVITED`: define a palavra-passe pela ligação (48 h). `RECOVERY`: já ativo; a palavra-passe atual continua válida (1 h). */
  status: "INVITED" | "RECOVERY";
  link: string;
}

function displayName(name: string | undefined): string {
  const trimmed = name?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : "Administrador";
}

export function createCreatePlatformAdminUseCase<Trx>(deps: CreatePlatformAdminDeps<Trx>) {
  return async function createPlatformAdmin(email: string, name?: string): Promise<CreatePlatformAdminResult> {
    return deps.withTransaction(async (trx) => {
      const existing = await deps.users.adminByEmail(trx, email);
      const active = existing?.status === "ACTIVE" && existing.adminRole !== undefined;
      let account: AdminRecord;
      if (!existing) {
        account = await deps.users.createAdminAccount(trx, {
          id: newId(),
          email,
          name: displayName(name),
          adminRole: "SUPER_ADMIN",
          passwordHash: "!",
          termsVersion: deps.currentTermsVersion,
          createdAt: deps.clock.now(),
        });
      } else if (active && existing.adminRole === "SUPER_ADMIN") {
        account = existing;
      } else {
        // BR-ADM-11: recupera o acesso (retirado, suspenso, pendente) ou sobe um administrador ativo a Super admin.
        account = await deps.users.setAdminAccess(trx, existing.id, { role: "SUPER_ADMIN", ...(active ? {} : { pending: true }) });
      }
      const { link } = active ? await deps.access.reset(trx, account) : await deps.access.invite(trx, account);
      await deps.audit.record(trx, {
        occurredAt: deps.clock.now(),
        actorType: "SYSTEM",
        action: "ADMIN_PLATFORM_ADMIN_CREATE",
        resourceType: "User",
        resourceId: account.id,
        result: "SUCCESS",
        requestId: newId(),
      });
      return { status: active ? "RECOVERY" : "INVITED", link };
    });
  };
}
