// Guarda único de `/admin/*` (ADR-040, BR-ADM-10; authorization.md §7.0): corre antes de todos os routers com rotas de administração.
// Lê papel e estado na BD em cada pedido (revogação imediata, sem a cache de 60 s de `auth`) e preenche o ator para os casos de uso,
// que mantêm a sua própria verificação `platformAdmin`.
import type { RequestHandler } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { ForbiddenError, UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler } from "../../../platform/http/index.js";
import { canAccessAdminPath } from "../domain/permissions.js";
import type { AdminStanding } from "../application/admins.js";

export function createAdminGuard(standingOf: (userId: string) => Promise<AdminStanding | null>): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const actor = getActor();
    if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
    const standing = await standingOf(actor.userId);
    if (!standing || !canAccessAdminPath(standing.role, req.path)) throw new ForbiddenError({ detail: "Sem permissão de administração." });
    actor.platformAdmin = true;
    actor.adminRole = standing.role;
    next();
  });
}
