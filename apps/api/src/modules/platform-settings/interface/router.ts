// Controllers HTTP das definições (openapi.yaml: getPlatformConfig, adminListServices, adminSetService, adminGet/PutAiSettings) e o
// portão de serviços, montado em `main` antes de todos os routers (BR-ADM-14).
import { Router, type RequestHandler } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, buildRequestContext, requireParam } from "../../../platform/http/index.js";
import type { ActorIdentity, ServiceState, SettingsUseCases } from "../application/settings.js";

function requireActor(): ActorIdentity {
  const actor = getActor();
  if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  return { userId: actor.userId, platformAdmin: actor.platformAdmin, ...(actor.adminRole ? { adminRole: actor.adminRole } : {}) };
}

const dto = (s: ServiceState) => ({ key: s.key, enabled: s.enabled, message: s.message, serverBlocked: s.serverBlocked, updatedAt: s.updatedAt?.toISOString() ?? null });

/** Fornecedor de IA do pedido: no caminho (`…/ai/consents/{provider}`) ou no corpo (`…/ai/sessions`). */
function providerOf(path: string, body: unknown): string | undefined {
  const fromPath = /\/ai\/consents\/([^/]+)\/*$/i.exec(path)?.[1];
  if (fromPath) return fromPath;
  const fromBody = typeof body === "object" && body !== null ? (body as Record<string, unknown>).provider : undefined;
  return typeof fromBody === "string" ? fromBody : undefined;
}

export function createServiceGate(useCases: Pick<SettingsUseCases, "assertAllowed">): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    await useCases.assertAllowed(req.method, req.path, providerOf(req.path, req.body));
    next();
  });
}

export function createSettingsRouter(useCases: SettingsUseCases): Router {
  const router = Router();

  router.get(
    "/platform/config",
    asyncHandler(async (_req, res) => {
      res.set("Cache-Control", "public, max-age=30").json(await useCases.publicConfig());
    }),
  );

  router.get(
    "/admin/settings/services",
    asyncHandler(async (_req, res) => {
      res.json((await useCases.listServices(requireActor())).map(dto));
    }),
  );

  router.put(
    "/admin/settings/services/:serviceKey",
    asyncHandler(async (req, res) => {
      const input = req.body as { enabled: boolean; message?: string | null };
      res.json(dto(await useCases.setService(requireActor(), requireParam(req, "serviceKey"), input, buildRequestContext(req))));
    }),
  );

  router.get(
    "/admin/settings/ai",
    asyncHandler(async (_req, res) => {
      res.json(await useCases.getAiSettings(requireActor()));
    }),
  );

  router.put(
    "/admin/settings/ai",
    asyncHandler(async (req, res) => {
      res.json(await useCases.putAiSettings(requireActor(), req.body as { providers: unknown[] }, buildRequestContext(req)));
    }),
  );

  return router;
}
