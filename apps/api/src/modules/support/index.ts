// Raiz do módulo `support` (ADR-040; modules.md §2): conversas de suporte, avisos e a outbox de push/e-mail. Depende só de `audit`;
// utilizadores, famílias e envio entram por portas ligadas em `main`. Sem dados de saúde.
import type { Router } from "express";
import type { Kysely } from "kysely";
import type PgBoss from "pg-boss";
import type { Clock } from "../../platform/clock/index.js";
import { withTransaction, type Database } from "../../platform/db/index.js";
import type { AuditModule } from "../audit/index.js";
import { createAdminSupportUseCases } from "./application/admin-support.js";
import { createDeliverNoticesUseCase, createPurgeSupportUseCase } from "./application/delivery.js";
import type { FamilyAudience, NoticeSender, SupportDeps, UsersDirectory } from "./application/ports.js";
import { createUserSupportUseCases } from "./application/user-support.js";
import { registerSupportWorkers } from "./infrastructure/jobs.js";
import { KyselySupportRepository } from "./infrastructure/repo.js";
import { createAdminSupportRouter } from "./interface/admin-router.js";
import { createUserSupportRouter } from "./interface/user-router.js";

export type { NoticeSender } from "./application/ports.js";

export interface SupportModuleDeps {
  db: Kysely<Database>;
  audit: AuditModule;
  clock: Clock;
  users: UsersDirectory<Kysely<Database>>;
  families: FamilyAudience<Kysely<Database>>;
}

export interface SupportModule {
  router: Router;
  adminRouter: Router;
}

function buildDeps(deps: SupportModuleDeps): SupportDeps<Kysely<Database>> {
  return {
    repo: new KyselySupportRepository(),
    users: deps.users,
    families: deps.families,
    audit: deps.audit,
    withTransaction: (fn) => withTransaction(deps.db, fn),
    clock: deps.clock,
  };
}

/** Processo "api". */
export function createSupportModule(deps: SupportModuleDeps): SupportModule {
  const supportDeps = buildDeps(deps);
  return {
    router: createUserSupportRouter(createUserSupportUseCases(supportDeps)),
    adminRouter: createAdminSupportRouter(createAdminSupportUseCases(supportDeps)),
  };
}

export interface SupportWorkerModule {
  registerWorkers: () => Promise<string[]>;
  deliverNotices: () => Promise<{ sent: number; skipped: number; retried: number; failed: number }>;
  purge: () => Promise<{ threads: number; announcements: number }>;
}

/** Processo "worker" (jobs `support.deliver-notices` e `support.purge-expired`). */
export function createSupportWorkerModule(deps: SupportModuleDeps & { sender: NoticeSender; boss: PgBoss }): SupportWorkerModule {
  const supportDeps = buildDeps(deps);
  const deliverNotices = createDeliverNoticesUseCase({ ...supportDeps, sender: deps.sender });
  const purge = createPurgeSupportUseCase(supportDeps);
  return {
    deliverNotices,
    purge,
    registerWorkers: () => registerSupportWorkers(deps.boss, { deliver: deliverNotices, purge }),
  };
}
