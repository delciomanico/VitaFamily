// Cookies de sessão (authentication.md §1; ADR-041): HttpOnly; Secure; SameSite=Strict. Cada lado tem nome e caminho próprios:
// família `refresh_token` em `/api/v1/auth`; administrador `admin_refresh_token` em `/api/v1/admin-portal/auth`.
import type { CookieOptions, Response } from "express";
import { API_BASE_PATH } from "../../../platform/http/index.js";
import { ADMIN_REFRESH_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from "../domain/cookie.js";

export interface RefreshCookie {
  name: string;
  path: string;
}

export const FAMILY_COOKIE: RefreshCookie = { name: REFRESH_TOKEN_COOKIE, path: `${API_BASE_PATH}/auth` };
export const ADMIN_COOKIE: RefreshCookie = { name: ADMIN_REFRESH_TOKEN_COOKIE, path: `${API_BASE_PATH}/admin-portal/auth` };

function options(res: Response, cookie: RefreshCookie, cookieDomain: string): CookieOptions {
  return {
    httpOnly: true,
    secure: res.req.secure || res.req.headers["x-forwarded-proto"] === "https",
    sameSite: "strict",
    path: cookie.path,
    ...(cookieDomain.length > 0 ? { domain: cookieDomain } : {}),
  };
}

export function setRefreshCookie(res: Response, cookie: RefreshCookie, token: string, expiresAt: Date, cookieDomain: string): void {
  res.cookie(cookie.name, token, { ...options(res, cookie, cookieDomain), expires: expiresAt });
}

export function clearRefreshCookie(res: Response, cookie: RefreshCookie, cookieDomain: string): void {
  res.clearCookie(cookie.name, options(res, cookie, cookieDomain));
}
