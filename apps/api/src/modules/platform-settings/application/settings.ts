// Definições da plataforma (ADR-040, BR-ADM-14..17): interruptores de serviços e modelos de IA. Lidas com cache curta (≤ 10 s) e a cache
// é limpa em cada escrita deste processo. Escritas só por administrador com a permissão `settings` (guarda de `/admin/*`), auditadas.
import type { Clock } from "../../../platform/clock/index.js";
import { DomainError, ForbiddenError, NotFoundError, ValidationError } from "../../../platform/errors/index.js";
import { auditContextFields, type AuditEvent } from "../../audit/index.js";
import { AI_PROVIDERS, DEFAULT_AI_PROVIDERS, checkAiProviders, type AiProviderConfig } from "../domain/ai.js";
import { DEFAULT_DISABLED_MESSAGE, MAX_MESSAGE_LENGTH, SERVICE_KEYS, serviceForRequest, type ServiceKey } from "../domain/services.js";

export const SETTINGS_CACHE_MS = 10_000;
const AI_KEY = "ai:providers";
const serviceKey = (key: ServiceKey): string => `service:${key}`;

export interface ActorIdentity {
  userId: string;
  platformAdmin: boolean;
  adminRole?: string;
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export interface SettingRow {
  key: string;
  value: unknown;
  updatedAt: Date;
}

export interface SettingsDeps<Trx> {
  repo: {
    all: (trx: Trx) => Promise<SettingRow[]>;
    put: (trx: Trx, key: string, value: unknown, userId: string, at: Date) => Promise<void>;
  };
  audit: { record: (trx: Trx, event: AuditEvent) => Promise<void> };
  db: Trx;
  withTransaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;
  clock: Clock;
  /** Flags do servidor que prevalecem sobre o painel (BR-ADM-15): `true` = o serviço existe neste servidor. */
  serverAvailable: Partial<Record<ServiceKey, boolean>>;
}

export interface ServiceState {
  key: ServiceKey;
  enabled: boolean;
  message: string | null;
  serverBlocked: boolean;
  updatedAt: Date | null;
}

interface Snapshot {
  services: Map<ServiceKey, ServiceState>;
  providers: AiProviderConfig[];
}

function requireAdmin(actor: ActorIdentity): void {
  if (!actor.platformAdmin || actor.adminRole !== "SUPER_ADMIN") throw new ForbiddenError({ detail: "Só um Super admin altera as definições." });
}

export function createSettingsUseCases<Trx>(deps: SettingsDeps<Trx>) {
  let cache: { at: number; snapshot: Snapshot } | null = null;

  function build(rows: SettingRow[]): Snapshot {
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const services = new Map<ServiceKey, ServiceState>();
    for (const key of SERVICE_KEYS) {
      const row = byKey.get(serviceKey(key));
      const value = (row?.value ?? {}) as { enabled?: unknown; message?: unknown };
      const serverBlocked = deps.serverAvailable[key] === false;
      services.set(key, {
        key,
        enabled: !serverBlocked && value.enabled !== false,
        message: typeof value.message === "string" && value.message !== "" ? value.message : null,
        serverBlocked,
        updatedAt: row?.updatedAt ?? null,
      });
    }
    const stored = byKey.get(AI_KEY)?.value as { providers?: unknown } | null | undefined;
    const checked = Array.isArray(stored?.providers) ? checkAiProviders(stored.providers) : null;
    return { services, providers: checked?.ok ? checked.providers : DEFAULT_AI_PROVIDERS.map((p) => ({ ...p })) };
  }

  async function snapshot(): Promise<Snapshot> {
    const now = deps.clock.now().getTime();
    if (cache && now - cache.at < SETTINGS_CACHE_MS && now >= cache.at) return cache.snapshot;
    const built = build(await deps.repo.all(deps.db));
    cache = { at: now, snapshot: built };
    return built;
  }

  /** `build` preenche todas as chaves do catálogo. */
  function serviceOf(built: Snapshot, key: ServiceKey): ServiceState {
    const state = built.services.get(key);
    if (!state) throw new NotFoundError({ detail: "Serviço desconhecido." });
    return state;
  }

  const disabled = (state: ServiceState): DomainError => new DomainError("SERVICE_DISABLED", { detail: state.message ?? DEFAULT_DISABLED_MESSAGE });

  return {
    /** Portão de serviços: lança `503 SERVICE_DISABLED`. Só consulta a BD quando o pedido depende de um serviço. */
    async assertAllowed(method: string, path: string, provider?: string): Promise<void> {
      const service = serviceForRequest(method, path);
      if (!service) return;
      const { services, providers } = await snapshot();
      const state = services.get(service);
      // Serviço indisponível por flag do servidor: as rotas nem se montam (404, comportamento anterior); o portão não o substitui.
      if (!state || state.serverBlocked) return;
      if (!state.enabled) throw disabled(state);
      if (service === "ai_assistant" && provider !== undefined) {
        const config = providers.find((p) => p.provider === provider.toUpperCase());
        if (config && !config.enabled) throw new DomainError("SERVICE_DISABLED", { detail: "Este fornecedor de IA está temporariamente indisponível." });
      }
    },

    async publicConfig() {
      const { services, providers } = await snapshot();
      return {
        services: [...services.values()].map((s) => ({ key: s.key, enabled: s.enabled, message: s.enabled ? null : s.message })),
        ai: { available: services.get("ai_assistant")?.enabled === true && providers.some((p) => p.enabled), providers },
      };
    },

    async listServices(actor: ActorIdentity): Promise<ServiceState[]> {
      requireAdmin(actor);
      return [...build(await deps.repo.all(deps.db)).services.values()];
    },

    async setService(actor: ActorIdentity, key: string, input: { enabled: boolean; message?: string | null }, context: RequestContext): Promise<ServiceState> {
      requireAdmin(actor);
      const service = SERVICE_KEYS.find((k) => k === key);
      if (!service) throw new NotFoundError({ detail: "Serviço desconhecido." });
      const trimmed = input.message?.trim() ?? "";
      const message = trimmed === "" ? null : trimmed;
      if (message && message.length > MAX_MESSAGE_LENGTH) throw new ValidationError([{ field: "message", message: "máximo 200 caracteres" }]);
      const now = deps.clock.now();
      const state = await deps.withTransaction(async (trx) => {
        await deps.repo.put(trx, serviceKey(service), { enabled: input.enabled, message }, actor.userId, now);
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "PLATFORM_ADMIN",
          actorUserId: actor.userId,
          action: "ADMIN_SERVICE_TOGGLE",
          resourceType: "PlatformService",
          result: "SUCCESS",
          requestId: context.requestId,
          metadata: { service, enabled: input.enabled },
          ...auditContextFields(context),
        });
        return serviceOf(build(await deps.repo.all(trx)), service);
      });
      cache = null;
      return state;
    },

    async getAiSettings(actor: ActorIdentity) {
      requireAdmin(actor);
      const built = build(await deps.repo.all(deps.db));
      return { serverEnabled: deps.serverAvailable.ai_assistant !== false, providers: built.providers };
    },

    async putAiSettings(actor: ActorIdentity, input: { providers: unknown[] }, context: RequestContext) {
      requireAdmin(actor);
      const checked = checkAiProviders(input.providers);
      if (!checked.ok) throw new ValidationError(checked.issues, { detail: "Configuração de IA inválida." });
      const now = deps.clock.now();
      await deps.withTransaction(async (trx) => {
        await deps.repo.put(trx, AI_KEY, { providers: checked.providers }, actor.userId, now);
        const metadata: Record<string, string | boolean> = {};
        for (const name of AI_PROVIDERS) {
          const config = checked.providers.find((p) => p.provider === name);
          if (!config) continue;
          metadata[`${name}.enabled`] = config.enabled;
          metadata[`${name}.model`] = config.model;
          metadata[`${name}.fallback`] = config.fallbackModel ?? "";
        }
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "PLATFORM_ADMIN",
          actorUserId: actor.userId,
          action: "ADMIN_AI_SETTINGS_UPDATE",
          resourceType: "PlatformAiSettings",
          result: "SUCCESS",
          requestId: context.requestId,
          metadata,
          ...auditContextFields(context),
        });
      });
      cache = null;
      return { serverEnabled: deps.serverAvailable.ai_assistant !== false, providers: checked.providers };
    },
  };
}

export type SettingsUseCases = ReturnType<typeof createSettingsUseCases>;
