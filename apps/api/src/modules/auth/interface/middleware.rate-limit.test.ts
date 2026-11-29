// Limite geral por ator (ADR-038 §5): GET/HEAD degradam para memória local; escritas falham fechadas (503).
import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../platform/clock/index.js";
import { FailingRateLimiter } from "../../../platform/rate-limit/failing.js";
import { RateLimiterUnavailableError } from "../../../platform/rate-limit/async.js";
import { createActorContextMiddleware } from "./middleware.js";

function run(method: string, limiter: FailingRateLimiter): Promise<unknown> {
  const middleware = createActorContextMiddleware({
    resolveActorState: () =>
      Promise.resolve({
        userId: "u1",
        sessionId: "s1",
        platformAdmin: false,
        suspended: false,
        termsReacceptanceRequired: false,
      }),
    generalRateLimiter: limiter,
  });
  const req = { method, path: "/users/me", authSubject: { userId: "u1", sessionId: "s1" }, openapi: undefined } as unknown as Request;
  return new Promise((resolve) => {
    const next: NextFunction = (error?: unknown) => {
      resolve(error);
    };
    middleware(req, {} as Response, next);
  });
}

describe("limite geral com o limitador em falha", () => {
  const clock = new FixedClock(new Date("2026-10-08T10:00:00Z"));

  it.each(["GET", "HEAD"])("%s: degrada para memória e segue", async (method) => {
    expect(await run(method, new FailingRateLimiter(clock, "auth"))).toBeUndefined();
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("%s: falha fechada (503)", async (method) => {
    expect(await run(method, new FailingRateLimiter(clock, "auth"))).toBeInstanceOf(RateLimiterUnavailableError);
  });
});

describe("separação por tipo de conta (ADR-041, BR-ADM-18)", () => {
  const clock = new FixedClock(new Date("2026-11-29T10:00:00Z"));
  function call(platformAdmin: boolean, path: string): Promise<unknown> {
    const middleware = createActorContextMiddleware({
      resolveActorState: () => Promise.resolve({ userId: "u1", sessionId: "s1", platformAdmin, suspended: false, termsReacceptanceRequired: false }),
      generalRateLimiter: new FailingRateLimiter(clock, "auth"),
    });
    const req = { method: "GET", path, authSubject: { userId: "u1", sessionId: "s1" }, openapi: undefined } as unknown as Request;
    return new Promise((resolve) => {
      middleware(req, {} as Response, (error?: unknown) => {
        resolve(error);
      });
    });
  }

  it.each(["/admin/users", "/ADMIN/me", "/admin-portal/auth/logout"])("administrador entra em %s; família não", async (path) => {
    expect(await call(true, path)).toBeUndefined();
    expect(await call(false, path)).toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(["/users/me", "/families", "/auth/logout", "/administrators", "/families/x/admin"])("família entra em %s; administrador não", async (path) => {
    expect(await call(false, path)).toBeUndefined();
    expect(await call(true, path)).toMatchObject({ code: "UNAUTHENTICATED" });
  });
});
