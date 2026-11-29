// Controllers HTTP dos administradores (openapi.yaml: adminGetMe, adminListAdmins, adminCreateAdmin, adminUpdateAdminRole, adminRemoveAdmin).
import { Router } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, buildRequestContext, requireParam } from "../../../platform/http/index.js";
import type { ActorIdentity } from "../application/accounts.js";
import type { AdminAccountSummary, AdminsUseCases } from "../application/admins.js";

function requireActor(): ActorIdentity {
  const actor = getActor();
  if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  return { userId: actor.userId, platformAdmin: actor.platformAdmin, ...(actor.adminRole ? { adminRole: actor.adminRole } : {}) };
}

const dto = (a: AdminAccountSummary) => ({ userId: a.userId, email: a.email, name: a.name, role: a.role, status: a.status, createdAt: a.createdAt.toISOString() });

export function createAdminsRouter(useCases: AdminsUseCases): Router {
  const router = Router();

  router.get("/admin/me", (_req, res, next) => {
    try {
      res.json(useCases.me(requireActor()));
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/admin/admins",
    asyncHandler(async (_req, res) => {
      res.json((await useCases.list(requireActor())).map(dto));
    }),
  );

  router.post(
    "/admin/admins",
    asyncHandler(async (req, res) => {
      const created = await useCases.create(requireActor(), req.body as { email: string; role: string }, buildRequestContext(req));
      res.status(201).json(dto(created));
    }),
  );

  router.put(
    "/admin/admins/:userId",
    asyncHandler(async (req, res) => {
      res.json(dto(await useCases.changeRole(requireActor(), requireParam(req, "userId"), req.body as { role: string }, buildRequestContext(req))));
    }),
  );

  router.delete(
    "/admin/admins/:userId",
    asyncHandler(async (req, res) => {
      await useCases.remove(requireActor(), requireParam(req, "userId"), buildRequestContext(req));
      res.status(204).end();
    }),
  );

  return router;
}
