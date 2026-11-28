// Raiz do módulo `platform-settings` (ADR-040; modules.md §2): serviços desligáveis e modelos de IA. Depende só de `audit`.
import type { RequestHandler, Router } from "express";
import type { Kysely } from "kysely";
import type { Clock } from "../../platform/clock/index.js";
import { withTransaction, type Database } from "../../platform/db/index.js";
import type { AuditModule } from "../audit/index.js";
import { createSettingsUseCases } from "./application/settings.js";
import { settingsRepository } from "./infrastructure/repo.js";
import { createServiceGate, createSettingsRouter } from "./interface/router.js";

export type { ServiceKey } from "./domain/services.js";

export interface PlatformSettingsModuleDeps {
  db: Kysely<Database>;
  audit: AuditModule;
  clock: Clock;
  /** `AI_ASSISTANT_ENABLED`: o teto do servidor sobre o painel (BR-ADM-15). */
  aiAssistantAvailable: boolean;
}

export interface PlatformSettingsModule {
  router: Router;
  /** Montar antes de todos os routers de negócio (`503 SERVICE_DISABLED`). */
  serviceGate: RequestHandler;
}

export function createPlatformSettingsModule(deps: PlatformSettingsModuleDeps): PlatformSettingsModule {
  const useCases = createSettingsUseCases<Kysely<Database>>({
    repo: settingsRepository,
    audit: deps.audit,
    db: deps.db,
    withTransaction: (fn) => withTransaction(deps.db, fn),
    clock: deps.clock,
    serverAvailable: { ai_assistant: deps.aiAssistantAvailable },
  });
  return { router: createSettingsRouter(useCases), serviceGate: createServiceGate(useCases) };
}
