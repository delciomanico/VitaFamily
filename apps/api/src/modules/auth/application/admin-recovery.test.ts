// ADR-041 (BR-ADM-11/18): convite e recuperação das contas de administrador.
import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../platform/clock/index.js";
import type { User } from "../../users/index.js";
import { hashPassword, verifyPassword } from "../domain/password.js";
import { ADMIN_INVITE_TTL_MS, createAdminAccessIssuer, createAdminForgotPasswordUseCase } from "./admin-recovery.js";
import { createAuthFixtures } from "./fixtures.js";
import { createResetPasswordUseCase } from "./reset-password.js";

const NOW = new Date("2026-11-29T10:00:00Z");
const CONTEXT = { requestId: "req-1", ip: "203.0.113.1" };
const PASSWORD = "Correcto-Cavalo-7";

async function setup(status: User["status"] = "PENDING_VERIFICATION") {
  const clock = new FixedClock(NOW);
  const fixtures = createAuthFixtures(clock);
  const user: User = {
    id: "a1",
    email: "ana@example.com",
    passwordHash: await hashPassword("Antiga-Palavra-9"),
    name: "Ana",
    birthDate: "1900-01-01",
    timezone: "Africa/Luanda",
    status,
    platformRole: "PLATFORM_ADMIN",
    adminRole: "SUPPORT",
    termsAcceptedVersion: "1.0.0",
    termsAcceptedAt: NOW,
    createdAt: NOW,
  };
  fixtures.usersPort.seed(user);
  const issuer = createAdminAccessIssuer({
    authTokenRepo: fixtures.deps.authTokenRepo,
    sessionRepo: fixtures.deps.sessionRepo,
    setPasswordHash: (trx, id, hash) => fixtures.deps.usersPort.setPasswordHash(trx, id, hash),
    mailer: fixtures.deps.mailer,
    logger: fixtures.deps.logger,
    clock,
    appBaseUrl: "https://app.exemplo/",
  });
  const current = (): User => {
    const found = fixtures.usersPort.byIdMap.get("a1");
    if (!found) throw new Error("sem conta");
    return found;
  };
  return { clock, fixtures, issuer, user, current };
}

const codeOf = (link: string): string => new URLSearchParams(link.split("#")[1]).get("codigo") ?? "";

describe("convite de administrador", () => {
  it("invalida a palavra-passe anterior e envia a ligação com o código no fragmento", async () => {
    const { fixtures, issuer, user, current } = await setup("ACTIVE");
    const { link, code } = await issuer.invite({}, user);

    expect(await verifyPassword(current().passwordHash, "Antiga-Palavra-9")).toBe(false);
    expect(link).toBe(`https://app.exemplo/backoffice/definir-palavra-passe#email=ana%40example.com&codigo=${code}`);
    expect(code.length).toBeGreaterThanOrEqual(40);
    expect(fixtures.mailer.sent.at(-1)?.text).toContain(link);
    expect([...fixtures.authTokenRepo.tokens.values()].map((t) => t.tokenHash)).not.toContain(code);
  });

  it("definir a palavra-passe com o código ativa a conta pendente; o código só serve uma vez", async () => {
    const { fixtures, issuer, user, current } = await setup();
    const { link } = await issuer.invite({}, user);
    const reset = createResetPasswordUseCase(fixtures.deps, { activatePending: true });

    await reset(user.email, codeOf(link), PASSWORD, CONTEXT);

    expect(current().status).toBe("ACTIVE");
    expect(await verifyPassword(current().passwordHash, PASSWORD)).toBe(true);
    await expect(reset(user.email, codeOf(link), "Outra-Palavra-11", CONTEXT)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("o convite caduca ao fim de 48 horas", async () => {
    const { clock, fixtures, issuer, user, current } = await setup();
    const { code } = await issuer.invite({}, user);
    clock.set(new Date(NOW.getTime() + ADMIN_INVITE_TTL_MS + 1));

    await expect(createResetPasswordUseCase(fixtures.deps, { activatePending: true })(user.email, code, PASSWORD, CONTEXT)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(current().status).toBe("PENDING_VERIFICATION");
  });

  it("um novo convite invalida o anterior", async () => {
    const { fixtures, issuer, user } = await setup();
    const first = await issuer.invite({}, user);
    await issuer.invite({}, user);

    await expect(createResetPasswordUseCase(fixtures.deps, { activatePending: true })(user.email, first.code, PASSWORD, CONTEXT)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("nunca reativa uma conta suspensa", async () => {
    const { fixtures, issuer, user, current } = await setup("SUSPENDED");
    const { code } = await issuer.reset({}, user);

    await createResetPasswordUseCase(fixtures.deps, { activatePending: true })(user.email, code, PASSWORD, CONTEXT);

    expect(current().status).toBe("SUSPENDED");
  });
});

describe("recuperação no backoffice", () => {
  it("conta ativa: envia ligação sem mudar a palavra-passe", async () => {
    const { fixtures, issuer, user, current } = await setup("ACTIVE");
    await createAdminForgotPasswordUseCase(fixtures.deps, issuer)(user.email, CONTEXT);

    expect(fixtures.mailer.sent).toHaveLength(1);
    expect(await verifyPassword(current().passwordHash, "Antiga-Palavra-9")).toBe(true);
  });

  it.each([["suspensa", "SUSPENDED", "ana@example.com"], ["inexistente", "ACTIVE", "ninguem@example.com"]] as const)(
    "conta %s: resolve sem enviar nada",
    async (_label, status, email) => {
      const { fixtures, issuer } = await setup(status);
      await expect(createAdminForgotPasswordUseCase(fixtures.deps, issuer)(email, CONTEXT)).resolves.toBeUndefined();
      expect(fixtures.mailer.sent).toHaveLength(0);
    },
  );
});
