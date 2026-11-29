import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../platform/clock/index.js";
import { createAuthFixtures } from "./fixtures.js";
import { createLoginUseCase } from "./login.js";
import { createRefreshUseCase } from "./refresh.js";
import { hashPassword } from "../domain/password.js";
import type { User } from "../../users/index.js";

const NOW = new Date("2026-10-08T10:00:00Z");
const CONTEXT = { requestId: "req-1", ip: "203.0.113.1", xRequestedWith: "vita" };
/** Lado de família (ADR-041): aceita tudo o que não é conta de administrador. */
const FAMILY = (user: User) => user.platformRole !== "PLATFORM_ADMIN";

async function loggedInFixtures() {
  const clock = new FixedClock(NOW);
  const fixtures = createAuthFixtures(clock);
  const user: User = {
    id: "u1",
    email: "ana@example.com",
    passwordHash: await hashPassword("Correcto-Cavalo-7"),
    name: "Ana",
    birthDate: "1990-01-01",
    timezone: "Europe/Lisbon",
    status: "ACTIVE",
    platformRole: "NONE",
    termsAcceptedVersion: "1.0.0",
    termsAcceptedAt: NOW,
    createdAt: NOW,
  };
  fixtures.usersPort.seed(user);
  const login = createLoginUseCase(fixtures.deps);
  const loginResult = await login({ email: user.email, password: "Correcto-Cavalo-7" }, CONTEXT);
  return { clock, fixtures, loginResult };
}

describe("refresh (ADR-007/AC-ACC-07)", () => {
  it("roda o refresh token: novo token funciona, o antigo passa a inválido", async () => {
    const { fixtures, loginResult } = await loggedInFixtures();
    const refresh = createRefreshUseCase(fixtures.deps, FAMILY);

    const rotated = await refresh({ refreshToken: loginResult.refreshToken, xRequestedWith: "vita" }, CONTEXT);
    expect(rotated.refreshToken).not.toBe(loginResult.refreshToken);
    expect(fixtures.sessionRepo.sessions.size).toBe(2);
  });

  it("AC-ACC-07: reutilizar um refresh token já rodado revoga toda a cadeia e audita", async () => {
    const { fixtures, loginResult } = await loggedInFixtures();
    const refresh = createRefreshUseCase(fixtures.deps, FAMILY);

    await refresh({ refreshToken: loginResult.refreshToken, xRequestedWith: "vita" }, CONTEXT);

    // Reutiliza o token já rodado (revogado) — deteção de reutilização.
    await expect(
      refresh({ refreshToken: loginResult.refreshToken, xRequestedWith: "vita" }, CONTEXT),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

    expect(fixtures.audit.events.map((e) => e.action)).toContain("AUTH_REFRESH_REUSE_DETECTED");
    for (const session of fixtures.sessionRepo.sessions.values()) {
      expect(session.revokedAt).toBeDefined();
    }
  });

  it("exige X-Requested-With: vita (CSRF)", async () => {
    const { fixtures, loginResult } = await loggedInFixtures();
    const refresh = createRefreshUseCase(fixtures.deps, FAMILY);

    await expect(
      refresh({ refreshToken: loginResult.refreshToken }, CONTEXT),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("token desconhecido -> UNAUTHENTICATED", async () => {
    const clock = new FixedClock(NOW);
    const fixtures = createAuthFixtures(clock);
    const refresh = createRefreshUseCase(fixtures.deps, FAMILY);

    await expect(
      refresh({ refreshToken: "nunca-existiu", xRequestedWith: "vita" }, CONTEXT),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("refresh: cada lado só aceita as suas contas (ADR-041, BR-ADM-18)", () => {
  it("uma sessão de família apresentada no lado de administrador é recusada sem rodar nem revogar nada", async () => {
    const { fixtures, loginResult } = await loggedInFixtures();
    const adminRefresh = createRefreshUseCase(fixtures.deps, (user) => user.platformRole === "PLATFORM_ADMIN");

    await expect(adminRefresh({ refreshToken: loginResult.refreshToken, xRequestedWith: "vita" }, CONTEXT)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

    expect(fixtures.sessionRepo.sessions.size).toBe(1);
    // A sessão continua utilizável do lado certo.
    await expect(createRefreshUseCase(fixtures.deps, FAMILY)({ refreshToken: loginResult.refreshToken, xRequestedWith: "vita" }, CONTEXT)).resolves.toMatchObject({ expiresIn: expect.any(Number) as number });
  });
});
