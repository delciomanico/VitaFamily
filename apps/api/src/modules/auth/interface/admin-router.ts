// Controllers HTTP de `/admin-portal/auth/*` (ADR-041; openapi.yaml: adminLogin, adminRefreshToken, adminLogout, adminForgotPassword,
// adminResetPassword, adminChangePassword). Mesmos casos de uso de `/auth/*`, ligados só às contas de administrador; cookie próprio.
// `logout` e `password/change` exigem ator de administrador (o middleware já o garante pelo caminho).
import { Router } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { ForbiddenError, UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, buildRequestContext } from "../../../platform/http/index.js";
import type { LoginInput } from "../application/login.js";
import type { RefreshInput } from "../application/refresh.js";
import { ADMIN_REFRESH_TOKEN_COOKIE, parseCookieHeader } from "../domain/cookie.js";
import { ADMIN_COOKIE, clearRefreshCookie, setRefreshCookie } from "./cookies.js";
import type { AuthController } from "./router.js";

export type AdminAuthController = Pick<AuthController, "login" | "refresh" | "logout" | "forgotPassword" | "resetPassword" | "changePassword">;

function requireAdmin(): { userId: string; sessionId: string } {
  const actor = getActor();
  if (!actor?.sessionId) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  if (!actor.platformAdmin) throw new ForbiddenError({ detail: "Só para contas de administrador." });
  return { userId: actor.userId, sessionId: actor.sessionId };
}

export function createAdminAuthRouter(controller: AdminAuthController, cookieDomain: string): Router {
  const router = Router();

  router.post(
    "/admin-portal/auth/login",
    asyncHandler(async (req, res) => {
      const result = await controller.login(req.body as LoginInput, buildRequestContext(req));
      setRefreshCookie(res, ADMIN_COOKIE, result.refreshToken, result.refreshExpiresAt, cookieDomain);
      res.json({ accessToken: result.accessToken, expiresIn: result.expiresIn });
    }),
  );

  router.post(
    "/admin-portal/auth/refresh",
    asyncHandler(async (req, res) => {
      const refreshToken = parseCookieHeader(req.headers.cookie)[ADMIN_REFRESH_TOKEN_COOKIE];
      if (!refreshToken) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
      const xRequestedWith = req.header("X-Requested-With");
      const input: RefreshInput = { refreshToken, ...(xRequestedWith !== undefined ? { xRequestedWith } : {}) };
      const result = await controller.refresh(input, buildRequestContext(req));
      setRefreshCookie(res, ADMIN_COOKIE, result.refreshToken, result.refreshExpiresAt, cookieDomain);
      res.json({ accessToken: result.accessToken, expiresIn: result.expiresIn });
    }),
  );

  router.post(
    "/admin-portal/auth/logout",
    asyncHandler(async (req, res) => {
      const actor = requireAdmin();
      await controller.logout(actor.userId, actor.sessionId, buildRequestContext(req));
      clearRefreshCookie(res, ADMIN_COOKIE, cookieDomain);
      res.status(204).end();
    }),
  );

  router.post(
    "/admin-portal/auth/password/forgot",
    asyncHandler(async (req, res) => {
      await controller.forgotPassword((req.body as { email: string }).email, buildRequestContext(req));
      res.status(202).json({ message: "Se a conta existir, enviámos instruções de recuperação." });
    }),
  );

  router.post(
    "/admin-portal/auth/password/reset",
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string; token: string; newPassword: string };
      await controller.resetPassword(body.email, body.token, body.newPassword, buildRequestContext(req));
      res.status(204).end();
    }),
  );

  router.post(
    "/admin-portal/auth/password/change",
    asyncHandler(async (req, res) => {
      const actor = requireAdmin();
      await controller.changePassword(actor.userId, actor.sessionId, req.body as { currentPassword: string; newPassword: string }, buildRequestContext(req));
      res.status(204).end();
    }),
  );

  return router;
}
