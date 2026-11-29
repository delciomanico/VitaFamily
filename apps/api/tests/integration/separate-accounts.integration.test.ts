// ADR-041 contra PostgreSQL real (testcontainers) e a app real: `auth`, `users`, `families` e `admin` são os reais, com a validação de
// pedidos E respostas pelo openapi.yaml. Prova que a conta de família e a de administrador com o MESMO e-mail não interferem, e que a
// migração 0049 separa os dados existentes.
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import type { Kysely } from "kysely";
import { Pool } from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultMigrationsDir, runMigrations } from "../../db/migrate-runner.js";
import { createAdminModule, createCreatePlatformAdminUseCase } from "../../src/modules/admin/index.js";
import { createAuditModule } from "../../src/modules/audit/index.js";
import { createAuthModule, FakeMailer, type AuthModule } from "../../src/modules/auth/index.js";
import { createFamiliesModule } from "../../src/modules/families/index.js";
import { createUsersModule, type UsersModule } from "../../src/modules/users/index.js";
import { FixedClock } from "../../src/platform/clock/index.js";
import { createDb, withTransaction, type Database } from "../../src/platform/db/index.js";
import { createApp } from "../../src/platform/http/index.js";
import { createLogger } from "../../src/platform/logger/index.js";
import { InMemoryRateLimiter } from "../../src/platform/rate-limit/in-memory.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const KEYS = [{ kid: "k1", secret: new TextEncoder().encode("0123456789abcdef0123456789abcdef") }];
const API = "/api/v1";
const EMAIL = "dona@x.ao";
const FAMILY_PASSWORD = "Familia-Segura-2026";
const ADMIN_PASSWORD = "Backoffice-Seguro-2026";

interface Session {
  token: string;
  cookie: string;
}

describe("contas separadas por tipo (ADR-041, integração)", () => {
  let container: StartedTestContainer;
  let pool: Pool;
  let db: Kysely<Database>;
  let app: Express;
  let auth: AuthModule;
  let users: UsersModule;
  const clock = new FixedClock(new Date("2026-11-29T10:00:00.000Z"));
  const mailer = new FakeMailer();
  const audit = () => createAuditModule({ db, clock });

  const url = (database: string) => `postgres://vita:vita@${container.getHost()}:${String(container.getMappedPort(5432))}/${database}`;
  const lastMail = (to: string) => [...mailer.sent].reverse().find((m) => m.to === to)?.text ?? "";
  const linkCode = (text: string) => /codigo=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? "";

  const login = (base: "/auth" | "/admin-portal/auth", email: string, password: string) =>
    request(app).post(`${API}${base}/login`).send({ email, password });

  async function session(base: "/auth" | "/admin-portal/auth", email: string, password: string): Promise<Session> {
    const res = await login(base, email, password);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cookie = (res.headers["set-cookie"] as unknown as string[])[0] ?? "";
    return { token: (res.body as { accessToken: string }).accessToken, cookie };
  }

  const get = (path: string, token: string) => request(app).get(`${API}${path}`).set("Authorization", `Bearer ${token}`);
  const post = (path: string, token: string, body?: object) => request(app).post(`${API}${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const refresh = (base: "/auth" | "/admin-portal/auth", cookie: string) =>
    request(app).post(`${API}${base}/refresh`).set("Cookie", cookie.split(";")[0] ?? "").set("X-Requested-With", "vita");
  const setAdminPassword = (email: string, token: string, newPassword: string) =>
    request(app).post(`${API}/admin-portal/auth/password/reset`).send({ email, token, newPassword });

  async function runCli(email: string, name?: string) {
    return createCreatePlatformAdminUseCase<Kysely<Database>>({
      users,
      access: auth.adminAccess,
      currentTermsVersion: "1",
      audit: audit(),
      clock,
      withTransaction: (fn) => withTransaction(db, fn),
    })(email, name);
  }

  beforeAll(async () => {
    container = await new GenericContainer("postgres:16-alpine")
      .withEnvironment({ POSTGRES_USER: "vita", POSTGRES_PASSWORD: "vita", POSTGRES_DB: "vita" })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start();
    pool = new Pool({ connectionString: url("vita") });
    await runMigrations(pool, defaultMigrationsDir());
    db = createDb(pool);

    users = createUsersModule({ db, audit: audit(), clock, currentTermsVersion: "1" });
    const families = createFamiliesModule({
      db,
      audit: audit(),
      users,
      clock,
      mailer: { send: () => Promise.resolve() },
      appBaseUrl: "https://app.exemplo",
      memberData: { purgeMemberFiles: () => Promise.resolve(), purgeFamilyFiles: () => Promise.resolve(), exportBeforeRemoval: () => Promise.reject(new Error("não usado")) },
    });
    auth = createAuthModule({
      db,
      audit: audit(),
      users,
      families,
      clock,
      mailer,
      logger: createLogger({ level: "silent" }),
      rateLimiter: new InMemoryRateLimiter(clock),
      signingKeys: KEYS,
      accessTtlSeconds: 900,
      refreshTtlMs: 30 * 86_400_000,
      appBaseUrl: "https://app.exemplo",
      cookieDomain: "",
      currentTermsVersion: "1",
    });
    const admin = createAdminModule({
      db,
      users,
      auth,
      clinics: { adminListClinicAccounts: () => Promise.resolve([]), adminSuspendClinicAccount: () => Promise.resolve(), adminReactivateClinicAccount: () => Promise.resolve() },
      families: { countFamiliesOfUser: families.countFamiliesOfUser },
      audit: audit(),
      clock,
      currentTermsVersion: "1",
    });
    app = createApp({
      openApiSpecPath: join(REPO_ROOT, "docs/05-api/openapi.yaml"),
      logger: createLogger({ level: "silent" }),
      validateResponses: true,
      securityHandlers: auth.securityHandlers,
      actorContextMiddleware: auth.actorContextMiddleware,
      registerHealthRoutes: () => undefined,
      registerRoutes: (router) => {
        router.use("/admin", admin.guard);
        router.use(admin.adminsRouter);
        router.use(users.router);
        router.use(auth.router);
        router.use(auth.adminRouter);
        router.use(admin.router);
      },
    });

    // Conta de família criada pelo fluxo real (registo + código por e-mail).
    await request(app)
      .post(`${API}/auth/register`)
      .send({ email: EMAIL, password: FAMILY_PASSWORD, name: "Dona", birthDate: "1990-05-05", timezone: "Africa/Luanda", acceptTerms: true, termsVersion: "1" })
      .expect(202);
    const code = /(\d{6})/.exec(lastMail(EMAIL))?.[1] ?? "";
    await request(app).post(`${API}/auth/verify-email`).send({ email: EMAIL, token: code }).expect(204);
  }, 180_000);

  afterAll(async () => {
    await pool.end();
    await container.stop();
  });

  it("a CLI cria um Super admin com o mesmo e-mail da conta de família; cada palavra-passe só entra no seu lado", async () => {
    const result = await runCli(EMAIL, "Dona Admin");
    expect(result.status).toBe("INVITED");
    // Antes de definir a palavra-passe não há como entrar no backoffice.
    expect((await login("/admin-portal/auth", EMAIL, FAMILY_PASSWORD)).status).toBe(401);
    await setAdminPassword(EMAIL, linkCode(result.link), ADMIN_PASSWORD).expect(204);

    await session("/auth", EMAIL, FAMILY_PASSWORD);
    await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
    expect((await login("/auth", EMAIL, ADMIN_PASSWORD)).body).toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
    expect((await login("/admin-portal/auth", EMAIL, FAMILY_PASSWORD)).body).toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
    const rows = await pool.query("SELECT platform_role, admin_role, name FROM users WHERE email = $1 ORDER BY platform_role", [EMAIL]);
    expect(rows.rows).toEqual([
      { platform_role: "NONE", admin_role: null, name: "Dona" },
      { platform_role: "PLATFORM_ADMIN", admin_role: "SUPER_ADMIN", name: "Dona Admin" },
    ]);
  });

  it("cada token só serve o seu lado", async () => {
    const family = await session("/auth", EMAIL, FAMILY_PASSWORD);
    const admin = await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);

    expect((await get("/users/me", family.token)).status).toBe(200);
    expect((await get("/admin/me", admin.token)).body).toMatchObject({ email: EMAIL, name: "Dona Admin", role: "SUPER_ADMIN" });
    expect((await get("/admin/me", family.token)).status).toBe(403);
    expect((await get("/admin/users", family.token)).status).toBe(403);
    expect((await get("/users/me", admin.token)).status).toBe(401);
    expect((await post("/auth/logout", admin.token)).status).toBe(401);
    expect((await post("/admin-portal/auth/logout", family.token)).status).toBe(403);
  });

  it("os cookies são distintos e a sessão de um lado é recusada no outro, sem se estragar", async () => {
    const family = await session("/auth", EMAIL, FAMILY_PASSWORD);
    const admin = await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
    expect(family.cookie).toMatch(/^refresh_token=.*Path=\/api\/v1\/auth;/);
    expect(admin.cookie).toMatch(/^admin_refresh_token=.*Path=\/api\/v1\/admin-portal\/auth;/);

    const familyValue = (family.cookie.split(";")[0] ?? "").split("=")[1] ?? "";
    const adminValue = (admin.cookie.split(";")[0] ?? "").split("=")[1] ?? "";
    expect((await refresh("/admin-portal/auth", `admin_refresh_token=${familyValue}`)).status).toBe(401);
    expect((await refresh("/auth", `refresh_token=${adminValue}`)).status).toBe(401);

    expect((await refresh("/auth", family.cookie)).status).toBe(200);
    const rotated = await refresh("/admin-portal/auth", admin.cookie);
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
  });

  it("terminar a sessão ou mudar a palavra-passe de um lado não toca no outro", async () => {
    const family = await session("/auth", EMAIL, FAMILY_PASSWORD);
    const admin = await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
    await post("/admin-portal/auth/logout", admin.token).expect(204);
    expect((await refresh("/auth", family.cookie)).status).toBe(200);

    await request(app).post(`${API}/auth/password/forgot`).send({ email: EMAIL }).expect(202);
    const code = /(\d{6})/.exec(lastMail(EMAIL))?.[1] ?? "";
    // O código da conta de família não serve no backoffice.
    expect((await setAdminPassword(EMAIL, code, "Outra-Coisa-Longa-1")).status).toBe(404);
    await request(app).post(`${API}/auth/password/reset`).send({ email: EMAIL, token: code, newPassword: "Familia-Nova-2027" }).expect(204);
    await session("/auth", EMAIL, "Familia-Nova-2027");
    await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
  });

  it("falhar muitas vezes numa conta não bloqueia a outra", async () => {
    for (let i = 0; i < 5; i += 1) await login("/auth", EMAIL, "errada-errada-1");
    expect((await login("/auth", EMAIL, "Familia-Nova-2027")).status).toBe(429);
    expect((await login("/admin-portal/auth", EMAIL, ADMIN_PASSWORD)).status).toBe(200);
    clock.advance(16 * 60 * 1000);
  });

  it("convite pelo painel, aceitação, retirada e novo convite; a conta de família com o mesmo e-mail fica intacta", async () => {
    const root = await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
    const email = "apoio@x.ao";
    await pool.query(
      "INSERT INTO users (email, password_hash, name, birth_date, timezone, status, terms_accepted_version, terms_accepted_at) VALUES ($1,'hash-familia','Apoio Família','1990-01-01','Africa/Luanda','ACTIVE','1',now())",
      [email],
    );

    const invited = await post("/admin/admins", root.token, { email, name: "Apoio", role: "SUPPORT" });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    expect(invited.body).toMatchObject({ email, name: "Apoio", role: "SUPPORT", status: "PENDING_VERIFICATION" });
    const firstCode = linkCode(lastMail(email));
    // Reenviar invalida a ligação anterior.
    expect((await post("/admin/admins", root.token, { email, name: "Apoio", role: "SUPPORT" })).status).toBe(201);
    expect((await setAdminPassword(email, firstCode, "Apoio-Seguro-2026")).status).toBe(404);
    await setAdminPassword(email, linkCode(lastMail(email)), "Apoio-Seguro-2026").expect(204);

    const support = await session("/admin-portal/auth", email, "Apoio-Seguro-2026");
    expect((await get("/admin/me", support.token)).body).toMatchObject({ role: "SUPPORT" });
    expect((await post("/admin/admins", root.token, { email, name: "Apoio", role: "SUPPORT" })).status).toBe(409);

    // `/admin/users` é só de contas de família.
    const listed = (await get(`/admin/users?q=x.ao`, root.token)).body as { items: { id: string }[] };
    const adminId = (invited.body as { userId: string }).userId;
    expect(listed.items.map((u) => u.id)).not.toContain(adminId);
    expect((await get(`/admin/users/${adminId}`, root.token)).status).toBe(404);

    await request(app).delete(`${API}/admin/admins/${adminId}`).set("Authorization", `Bearer ${root.token}`).expect(204);
    expect((await get("/admin/me", support.token)).status).toBe(403);
    expect((await refresh("/admin-portal/auth", support.cookie)).status).toBe(401);
    expect((await login("/admin-portal/auth", email, "Apoio-Seguro-2026")).body).toMatchObject({ code: "AUTH_INVALID_CREDENTIALS" });
    const mailsBefore = mailer.sent.length;
    await request(app).post(`${API}/admin-portal/auth/password/forgot`).send({ email }).expect(202);
    expect(mailer.sent).toHaveLength(mailsBefore);

    expect((await post("/admin/admins", root.token, { email, name: "Apoio", role: "MODERATOR" })).body).toMatchObject({ userId: adminId, role: "MODERATOR" });
    // A palavra-passe antiga não volta a servir com o novo convite.
    expect((await login("/admin-portal/auth", email, "Apoio-Seguro-2026")).status).toBe(401);
    const family = await pool.query("SELECT password_hash, status, admin_role FROM users WHERE email = $1 AND platform_role = 'NONE'", [email]);
    expect(family.rows).toEqual([{ password_hash: "hash-familia", status: "ACTIVE", admin_role: null }]);
  });

  it("a mudança de termos não bloqueia o administrador (B6 é das contas de família)", async () => {
    await pool.query("UPDATE users SET terms_accepted_version = 'antiga' WHERE email = $1", [EMAIL]);
    const admin = await session("/admin-portal/auth", EMAIL, ADMIN_PASSWORD);
    clock.advance(61_000);
    expect((await get("/admin/me", admin.token)).status).toBe(200);
  });

  it("a migração 0049 separa os dados existentes: quem tem família fica com as duas contas; os restantes não mudam", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vita-mig49-"));
    for (const file of (await readdir(defaultMigrationsDir())).filter((f) => f.endsWith(".sql") && f < "0049_")) {
      await copyFile(join(defaultMigrationsDir(), file), join(dir, file));
    }
    await pool.query("CREATE DATABASE legacy49");
    const legacy = new Pool({ connectionString: url("legacy49") });
    try {
      await runMigrations(legacy, dir);
      const ids = { solo: randomUUID(), mixed: randomUUID(), person: randomUUID() };
      for (const [id, email, role, adminRole] of [
        [ids.solo, "so.admin@x.ao", "PLATFORM_ADMIN", "SUPER_ADMIN"],
        [ids.mixed, "misto@x.ao", "PLATFORM_ADMIN", "SUPPORT"],
        [ids.person, "pessoa@x.ao", "NONE", null],
      ] as const) {
        await legacy.query(
          "INSERT INTO users (id, email, password_hash, name, birth_date, timezone, status, platform_role, admin_role, terms_accepted_version, terms_accepted_at) VALUES ($1,$2,$3,'U','1990-01-01','Africa/Luanda','ACTIVE',$4::text::platform_role,$5::text::admin_role,'1',now())",
          [id, email, `hash-${email}`, role, adminRole],
        );
        await legacy.query("INSERT INTO sessions (user_id, refresh_token_hash, token_chain_id, expires_at) VALUES ($1,$2,$3,'2030-01-01')", [id, randomUUID(), randomUUID()]);
      }
      const familyId = randomUUID();
      await legacy.query("INSERT INTO families (id, name) VALUES ($1,'F')", [familyId]);
      await legacy.query("INSERT INTO family_members (family_id, user_id, name, birth_date, role) VALUES ($1,$2,'U','1990-01-01','FAMILY_ADMIN')", [familyId, ids.mixed]);

      await runMigrations(legacy, defaultMigrationsDir());

      const rows = (await legacy.query("SELECT id, email, password_hash, platform_role, admin_role FROM users ORDER BY email, platform_role")).rows as Record<string, string>[];
      expect(rows.map((r) => [r.email, r.platform_role, r.admin_role, r.password_hash])).toEqual([
        ["misto@x.ao", "NONE", null, "hash-misto@x.ao"],
        ["misto@x.ao", "PLATFORM_ADMIN", "SUPPORT", "hash-misto@x.ao"],
        ["pessoa@x.ao", "NONE", null, "hash-pessoa@x.ao"],
        ["so.admin@x.ao", "PLATFORM_ADMIN", "SUPER_ADMIN", "hash-so.admin@x.ao"],
      ]);
      // A conta de família mantém o id (e a pertença); a de administrador é nova.
      expect(rows[0]?.id).toBe(ids.mixed);
      expect(rows[1]?.id).not.toBe(ids.mixed);
      const live = (await legacy.query("SELECT user_id FROM sessions WHERE revoked_at IS NULL")).rows;
      expect(live).toEqual([{ user_id: ids.person }]);
      await expect(
        legacy.query("INSERT INTO users (email, password_hash, name, birth_date, timezone, terms_accepted_version, terms_accepted_at) VALUES ('pessoa@x.ao','x','D','1990-01-01','Africa/Luanda','1',now())"),
      ).rejects.toMatchObject({ code: "23505" });
    } finally {
      await legacy.end();
    }
  });
});
