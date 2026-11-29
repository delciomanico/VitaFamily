// Raiz do módulo `backups` (ADR-040; modules.md §2): pedido, horário e estado. Depende só de `audit`.
import type { Router } from "express";
import type { Kysely } from "kysely";
import type { Clock } from "../../platform/clock/index.js";
import { withTransaction, type Database } from "../../platform/db/index.js";
import type { AuditModule } from "../audit/index.js";
import { createBackupsUseCases } from "./application/backups.js";
import { backupsRepository } from "./infrastructure/repo.js";
import { createBackupsRouter } from "./interface/router.js";

export interface BackupsModuleDeps {
  db: Kysely<Database>;
  audit: AuditModule;
  clock: Clock;
}

export interface BackupsModule {
  router: Router;
}

export function createBackupsModule(deps: BackupsModuleDeps): BackupsModule {
  const useCases = createBackupsUseCases<Kysely<Database>>({
    repo: backupsRepository,
    audit: deps.audit,
    db: deps.db,
    withTransaction: (fn) => withTransaction(deps.db, fn),
    clock: deps.clock,
  });
  return { router: createBackupsRouter(useCases) };
}
