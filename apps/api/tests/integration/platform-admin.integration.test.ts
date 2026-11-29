// ADR-040 contra PostgreSQL real (testcontainers, todas as migrações) e a app real com validação de pedidos E respostas pelo openapi.yaml:
// guarda de papéis, gestão de administradores, portão de serviços, modelos de IA, suporte, avisos com entrega e backups.
// `admin`, `platform-settings`, `support`, `backups`, `users`, `families` e o envio de `notifications` são os reais; o ator de User é
// simplificado (o `sub` do token), como nos outros harnesses.
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { Kysely } from "kysely";
import { Pool } from "pg";
import request from "supertest";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultMigrationsDir, runMigrations } from "../../db/migrate-runner.js";
import { createAdminModule } from "../../src/modules/admin/index.js";
import { createAuditModule } from "../../src/modules/audit/index.js";
import { signAccessToken } from "../../src/modules/auth/domain/jwt.js";
import { createBearerAuthSecurityHandler } from "../../src/modules/auth/interface/middleware.js";
import { createBackupsModule } from "../../src/modules/backups/index.js";
import { createFamiliesModule } from "../../src/modules/families/index.js";
import { createNotificationsWorkerModule } from "../../src/modules/notifications/index.js";
import { createPlatformSettingsModule } from "../../src/modules/platform-settings/index.js";
import { createSupportModule, createSupportWorkerModule, type SupportWorkerModule } from "../../src/modules/support/index.js";
import { createUsersModule } from "../../src/modules/users/index.js";
import { runWithActor } from "../../src/platform/actor/index.js";
import { FixedClock } from "../../src/platform/clock/index.js";
import { createDb, type Database } from "../../src/platform/db/index.js";
import { createApp } from "../../src/platform/http/index.js";
import { createLogger } from "../../src/platform/logger/index.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const KEYS = [{ kid: "k1", secret: new TextEncoder().encode("0123456789abcdef0123456789abcdef") }];
const API = "/api/v1";
const START = new Date("2026-11-28T10:00:00.000Z");

describe("administração da plataforma (ADR-040, integração)", () => {
  let container: StartedTestContainer;
  let pool: Pool;
  let db: Kysely<Database>;
  let app: Express;
  let worker: SupportWorkerModule;
  const clock = new FixedClock(START);
  const mails: { to: string; subject: string; body: string }[] = [];
  const pushes: string[] = [];
  const revoked: string[] = [];
  const invited: string[] = [];

  const ids = { root: randomUUID(), support: randomUUID(), moderator: randomUUID(), ana: randomUUID(), bruno: randomUUID(), candidate: randomUUID(), pending: randomUUID() };

  async function insertUser(id: string, email: string, options: { status?: string; role?: string } = {}) {
    await pool.query(
      "INSERT INTO users (id, email, password_hash, name, birth_date, timezone, status, platform_role, admin_role, email_verified_at, terms_accepted_version, terms_accepted_at) VALUES ($1,$2,'x',$3,'1990-01-01','Africa/Luanda',$4::text::user_status,$5::text::platform_role,$6::text::admin_role,now(),'1',now())",
      [id, email, email.split("@")[0], options.status ?? "ACTIVE", options.role ? "PLATFORM_ADMIN" : "NONE", options.role ?? null],
    );
  }

  /** Token de vida longa: os testes avançam o relógio mais de um ano. */
  const token = async (userId: string) => (await signAccessToken({ subject: { userId, sessionId: randomUUID() }, now: clock.now(), ttlSeconds: 900 * 86_400, signingKeys: KEYS })).token;

  async function call(method: "get" | "post" | "put" | "delete", userId: string, path: string, body?: object) {
    const req = request(app)[method](`${API}${path}`).set("Authorization", `Bearer ${await token(userId)}`);
    return body === undefined ? req : req.send(body);
  }

  const itemsOf = <T>(res: { body: unknown }): T[] => (res.body as { items: T[] }).items;

  const auditActions = async (action: string) => (await pool.query("SELECT metadata FROM audit_logs WHERE action = $1", [action])).rows as { metadata: Record<string, unknown> | null }[];

  beforeAll(async () => {
    container = await new GenericContainer("postgres:16-alpine")
      .withEnvironment({ POSTGRES_USER: "vita", POSTGRES_PASSWORD: "vita", POSTGRES_DB: "vita" })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start();
    pool = new Pool({ connectionString: `postgres://vita:vita@${container.getHost()}:${String(container.getMappedPort(5432))}/vita` });
    await runMigrations(pool, defaultMigrationsDir());
    db = createDb(pool);

    await insertUser(ids.root, "root@vita.ao", { role: "SUPER_ADMIN" });
    await insertUser(ids.support, "apoio@vita.ao", { role: "SUPPORT" });
    await insertUser(ids.moderator, "moderacao@vita.ao", { role: "MODERATOR" });
    await insertUser(ids.ana, "ana@x.ao");
    await insertUser(ids.bruno, "bruno@x.ao");
    await insertUser(ids.candidate, "novo.admin@x.ao");
    await insertUser(ids.pending, "pendente@x.ao", { status: "PENDING_VERIFICATION" });
    const familyId = randomUUID();
    await pool.query("INSERT INTO families (id, name) VALUES ($1,'Família')", [familyId]);
    await pool.query("INSERT INTO family_members (family_id, user_id, name, birth_date, role) VALUES ($1,$2,'Ana','1990-01-01','FAMILY_ADMIN')", [familyId, ids.ana]);

    const audit = createAuditModule({ db, clock });
    const users = createUsersModule({ db, audit, clock, currentTermsVersion: "1" });
    const families = createFamiliesModule({
      db,
      audit,
      users,
      clock,
      mailer: { send: () => Promise.resolve() },
      appBaseUrl: "https://vitafamily.cassfrei.com",
      memberData: { purgeMemberFiles: () => Promise.resolve(), purgeFamilyFiles: () => Promise.resolve(), exportBeforeRemoval: () => Promise.reject(new Error("não usado")) },
    });
    const supportDeps = {
      db,
      audit,
      clock,
      users: { findBriefs: users.findBriefs, listActiveNonAdminIds: users.listActiveNonAdminIds },
      families: { listUserIdsByMembership: families.listUserIdsByMembership },
    };
    const boss = {} as Parameters<typeof createSupportWorkerModule>[0]["boss"];
    const notifications = createNotificationsWorkerModule({
      db,
      users,
      clock,
      boss,
      appBaseUrl: "https://vitafamily.cassfrei.com",
      mailer: {
        send: (to, subject, body) => {
          mails.push({ to, subject, body });
          return Promise.resolve();
        },
      },
      pushSender: {
        send: (_subscription, payload) => {
          pushes.push(payload);
          return Promise.resolve({ delivered: true });
        },
      },
    });
    worker = createSupportWorkerModule({ ...supportDeps, boss, sender: { deliver: notifications.sendDirect } });

    const admin = createAdminModule({
      db,
      users,
      clock,
      audit,
      families: { countFamiliesOfUser: families.countFamiliesOfUser },
      currentTermsVersion: "1",
      auth: {
        resetUserAccess: () => Promise.resolve("PASSWORD_RESET"),
        getSessionStats: () => Promise.resolve({ activeCount: 0, lastUsedAt: null }),
        revokeAllSessions: (_trx, userId) => {
          revoked.push(userId);
          return Promise.resolve();
        },
        // O convite real é coberto por `separate-accounts.integration.test.ts`.
        adminAccess: {
          invite: (_trx, user) => {
            invited.push(user.email);
            return Promise.resolve({ code: "c", link: "l" });
          },
          reset: () => Promise.resolve({ code: "c", link: "l" }),
        },
      },
      clinics: { adminListClinicAccounts: () => Promise.resolve([]), adminSuspendClinicAccount: () => Promise.resolve(), adminReactivateClinicAccount: () => Promise.resolve() },
    });
    const settings = createPlatformSettingsModule({ db, audit, clock, aiAssistantAvailable: true });
    const support = createSupportModule(supportDeps);
    const backups = createBackupsModule({ db, audit, clock });

    // O ator começa sempre sem `platformAdmin`: é o guarda que o estabelece, lendo a BD.
    const actorContextMiddleware: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
      const subject = req.authSubject;
      if (!subject) {
        next();
        return;
      }
      runWithActor({ userId: subject.userId, sessionId: subject.sessionId, platformAdmin: false }, () => {
        next();
      });
    };
    app = createApp({
      openApiSpecPath: join(REPO_ROOT, "docs/05-api/openapi.yaml"),
      logger: createLogger({ level: "silent" }),
      validateResponses: true,
      securityHandlers: { bearerAuth: createBearerAuthSecurityHandler({ signingKeys: KEYS, clock }) },
      actorContextMiddleware,
      registerHealthRoutes: () => undefined,
      registerRoutes: (router) => {
        router.use("/admin", admin.guard);
        router.use(settings.serviceGate);
        router.use(settings.router);
        router.use(support.router);
        router.use(support.adminRouter);
        router.use(backups.router);
        router.use(admin.adminsRouter);
        router.use(admin.router);
      },
    });
  }, 180_000);

  afterAll(async () => {
    await pool.end();
    await container.stop();
  });

  it("a migração 0048 sobre dados existentes passa os administradores a SUPER_ADMIN e não altera mais nada", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vita-mig48-"));
    for (const file of (await readdir(defaultMigrationsDir())).filter((f) => f.endsWith(".sql") && f < "0048_")) {
      await copyFile(join(defaultMigrationsDir(), file), join(dir, file));
    }
    await pool.query("CREATE DATABASE legacy48");
    const legacy = new Pool({ connectionString: `postgres://vita:vita@${container.getHost()}:${String(container.getMappedPort(5432))}/legacy48` });
    try {
      await runMigrations(legacy, dir);
      for (const [email, role] of [["antigo.admin@x.ao", "PLATFORM_ADMIN"], ["pessoa@x.ao", "NONE"]]) {
        await legacy.query(
          "INSERT INTO users (email, password_hash, name, birth_date, timezone, platform_role, terms_accepted_version, terms_accepted_at) VALUES ($1,'x','U','1990-01-01','Africa/Luanda',$2,'1',now())",
          [email, role],
        );
      }
      const rows = "SELECT to_jsonb(t) - 'admin_role' AS row FROM users t ORDER BY email";
      const before = (await legacy.query(rows)).rows;
      await copyFile(join(defaultMigrationsDir(), "0048_platform_admin.sql"), join(dir, "0048_platform_admin.sql"));
      await runMigrations(legacy, dir);
      expect((await legacy.query(rows)).rows).toEqual(before);
      expect((await legacy.query("SELECT email, admin_role FROM users ORDER BY email")).rows).toEqual([
        { email: "antigo.admin@x.ao", admin_role: "SUPER_ADMIN" },
        { email: "pessoa@x.ao", admin_role: null },
      ]);
    } finally {
      await legacy.end();
    }
  });

  describe("guarda de papéis (BR-ADM-10)", () => {
    it.each([
      ["root", "/admin/users", 200],
      ["root", "/admin/backups", 200],
      ["root", "/admin/admins", 200],
      ["support", "/admin/users", 200],
      ["support", "/admin/support-threads", 200],
      ["support", "/admin/backups", 403],
      ["support", "/admin/admins", 403],
      ["support", "/admin/settings/ai", 403],
      ["moderator", "/admin/users", 403],
      ["moderator", "/admin/support-threads", 403],
      ["moderator", "/admin/me", 200],
      ["ana", "/admin/me", 403],
      ["ana", "/admin/users", 403],
    ] as const)("%s em %s ⇒ %i", async (who, path, status) => {
      expect((await call("get", ids[who], path)).status).toBe(status);
    });

    it("não se contorna com maiúsculas nem barra final", async () => {
      for (const path of ["/ADMIN/backups", "/admin/BACKUPS", "/admin/backups/"]) {
        expect((await call("get", ids.support, path)).status, path).not.toBe(200);
      }
    });

    it("sem token ⇒ 401", async () => {
      await request(app).get(`${API}/admin/me`).expect(401);
    });

    it("/admin/me devolve papel e permissões", async () => {
      const res = await call("get", ids.support, "/admin/me");
      expect(res.body).toEqual({ userId: ids.support, email: "apoio@vita.ao", name: "apoio", role: "SUPPORT", permissions: ["users", "support"] });
    });
  });

  describe("administradores (BR-ADM-11..13)", () => {
    it("convida sem tocar nas contas de família; muda o papel; retirar revoga sessões e o acesso é imediato", async () => {
      const created = await call("post", ids.root, "/admin/admins", { email: "Novo.Admin@x.ao", name: "Novo", role: "MODERATOR" });
      expect(created.status).toBe(201);
      const adminId = (created.body as { userId: string }).userId;
      // ADR-041: conta nova e separada da de família com o mesmo e-mail.
      expect(adminId).not.toBe(ids.candidate);
      expect(created.body).toMatchObject({ role: "MODERATOR", status: "PENDING_VERIFICATION" });
      expect(invited).toEqual(["novo.admin@x.ao"]);
      expect((await call("get", adminId, "/admin/me")).status).toBe(403);

      await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [adminId]);
      expect((await call("get", adminId, "/admin/me")).body).toMatchObject({ role: "MODERATOR" });
      expect((await call("post", ids.root, "/admin/admins", { email: "novo.admin@x.ao", name: "Novo", role: "SUPPORT" })).status).toBe(409);

      expect((await call("put", ids.root, `/admin/admins/${adminId}`, { role: "SUPPORT" })).body).toMatchObject({ role: "SUPPORT" });
      expect((await call("delete", ids.root, `/admin/admins/${adminId}`)).status).toBe(204);
      expect(revoked).toContain(adminId);
      expect((await call("get", adminId, "/admin/me")).status).toBe(403);
      expect((await call("put", ids.root, `/admin/admins/${adminId}`, { role: "SUPPORT" })).status).toBe(404);
      expect((await pool.query("SELECT platform_role, admin_role FROM users WHERE id = $1", [ids.candidate])).rows).toEqual([{ platform_role: "NONE", admin_role: null }]);
      expect(await auditActions("ADMIN_ADMIN_REMOVE")).toHaveLength(1);
    });

    it("ninguém muda o próprio acesso", async () => {
      expect((await call("delete", ids.root, `/admin/admins/${ids.root}`)).status).toBe(403);
      expect((await call("put", ids.root, `/admin/admins/${ids.root}`, { role: "SUPPORT" })).status).toBe(403);
    });

    it("/admin/users não age sobre administradores, seja quem for", async () => {
      for (const who of [ids.support, ids.root]) {
        expect((await call("post", who, `/admin/users/${ids.moderator}/suspend`, { reason: "x" })).status).toBe(404);
        expect((await call("get", who, `/admin/users/${ids.moderator}`)).status).toBe(404);
      }
      expect((await call("post", ids.support, `/admin/users/${ids.root}/reset-access`)).status).toBe(404);
    });

    it("dois super admins a retirarem-se um ao outro em simultâneo deixam sempre um (bloqueio)", async () => {
      const second = randomUUID();
      await insertUser(second, "root2@vita.ao", { role: "SUPER_ADMIN" });
      const results = await Promise.all([call("delete", ids.root, `/admin/admins/${second}`), call("delete", second, `/admin/admins/${ids.root}`)]);
      expect(results.filter((r) => r.status === 204)).toHaveLength(1);
      const left = await pool.query("SELECT id FROM users WHERE admin_role = 'SUPER_ADMIN' AND status = 'ACTIVE'");
      expect(left.rows).toHaveLength(1);
      // Repõe o cenário para os testes seguintes.
      await pool.query("UPDATE users SET admin_role='SUPER_ADMIN' WHERE id=$1", [ids.root]);
      await pool.query("UPDATE users SET admin_role=NULL WHERE id=$1", [second]);
    });
  });

  describe("serviços e IA (BR-ADM-14..17)", () => {
    it("a configuração é pública e, por omissão, tudo ligado", async () => {
      const res = await request(app).get(`${API}/platform/config`).expect(200);
      const config = res.body as { services: { enabled: boolean }[]; ai: { providers: unknown[] } };
      expect(config.services).toHaveLength(9);
      expect(config.services.every((s) => s.enabled)).toBe(true);
      expect(config.ai.providers).toHaveLength(3);
    });

    it("desligar o apoio recusa pedidos novos com a mensagem, mantém a leitura e religa", async () => {
      expect((await call("put", ids.root, "/admin/settings/services/support_chat", { enabled: false, message: "Voltamos amanhã." })).status).toBe(200);
      const refused = await call("post", ids.ana, "/users/me/support-threads", { subject: "Ajuda", body: "Olá", clientMessageId: randomUUID() });
      expect(refused.status).toBe(503);
      expect(refused.body).toMatchObject({ code: "SERVICE_DISABLED", detail: "Voltamos amanhã." });
      expect((await call("get", ids.ana, "/users/me/support-threads")).status).toBe(200);
      expect((await call("put", ids.root, "/admin/settings/services/support_chat", { enabled: true })).body).toMatchObject({ enabled: true, message: null });
      expect(await auditActions("ADMIN_SERVICE_TOGGLE")).toHaveLength(2);
    });

    it("troca o modelo de IA; recusa identificadores que escapariam do URL", async () => {
      const providers = [
        { provider: "GEMINI", enabled: true, model: "gemini-pro-latest", fallbackModel: null },
        { provider: "CLAUDE", enabled: false, model: "claude-sonnet-5-5", fallbackModel: "claude-haiku-5-5" },
        { provider: "OPENAI", enabled: true, model: "gpt-4o-mini", fallbackModel: null },
      ];
      expect((await call("put", ids.root, "/admin/settings/ai", { providers })).status).toBe(200);
      const config = (await request(app).get(`${API}/platform/config`)).body as { ai: { providers: object[] } };
      expect(config.ai.providers).toEqual(providers);
      for (const model of ["../files", "a/b", "x?key=1", ""]) {
        const bad = [{ ...providers[0], model }, providers[1], providers[2]];
        expect([400, 422], model).toContain((await call("put", ids.root, "/admin/settings/ai", { providers: bad })).status);
      }
      expect((await call("put", ids.root, "/admin/settings/ai", { providers: [providers[0], providers[0], providers[2]] })).status).toBe(422);
    });
  });

  describe("suporte (BR-SUP-01..08)", () => {
    let threadId = "";

    it("o utilizador abre, a equipa responde, o utilizador recebe aviso GENÉRICO e contador", async () => {
      const clientMessageId = randomUUID();
      const input = { subject: "Não consigo entrar", body: "Texto com dado sensível: diabetes", clientMessageId };
      const created = await call("post", ids.ana, "/users/me/support-threads", input);
      expect(created.status).toBe(201);
      threadId = (created.body as { id: string }).id;
      expect(((await call("post", ids.ana, "/users/me/support-threads", input)).body as { id: string }).id).toBe(threadId);

      const queue = await call("get", ids.support, "/admin/support-threads?unread=true");
      expect(itemsOf(queue)).toMatchObject([{ id: threadId, unreadCount: 1, user: { email: "ana@x.ao" } }]);
      expect(itemsOf(await call("get", ids.support, `/admin/support-threads/${threadId}/messages`))).toHaveLength(1);
      expect(await auditActions("ADMIN_SUPPORT_THREAD_VIEW")).toHaveLength(1);

      const reply = await call("post", ids.support, `/admin/support-threads/${threadId}/messages`, { body: "Vamos ver isso.", clientMessageId: randomUUID() });
      expect(reply.status).toBe(201);
      expect(reply.body).toMatchObject({ seq: 2, side: "ADMIN" });
      expect((await call("get", ids.ana, "/users/me/inbox")).body).toEqual({ unreadSupport: 1, unreadAnnouncements: 0 });

      mails.length = 0;
      await worker.deliverNotices();
      expect(mails).toHaveLength(1);
      expect(mails[0]?.to).toBe("ana@x.ao");
      expect(`${mails[0]?.subject ?? ""} ${mails[0]?.body ?? ""}`).not.toMatch(/diabetes|Vamos ver/);

      await call("post", ids.ana, `/users/me/support-threads/${threadId}/read`, { seq: 99 });
      expect((await call("get", ids.ana, "/users/me/inbox")).body).toEqual({ unreadSupport: 0, unreadAnnouncements: 0 });
    });

    it("a conversa de outra pessoa não existe", async () => {
      expect((await call("get", ids.bruno, `/users/me/support-threads/${threadId}`)).status).toBe(404);
      expect((await call("get", ids.bruno, `/users/me/support-threads/${threadId}/messages`)).status).toBe(404);
      expect((await call("post", ids.bruno, `/users/me/support-threads/${threadId}/messages`, { body: "x", clientMessageId: randomUUID() })).status).toBe(404);
    });

    it("fechada recusa mensagens; reaberta aceita", async () => {
      expect((await call("post", ids.support, `/admin/support-threads/${threadId}/close`)).body).toMatchObject({ status: "CLOSED" });
      const refused = await call("post", ids.ana, `/users/me/support-threads/${threadId}/messages`, { body: "mais", clientMessageId: randomUUID() });
      expect(refused.body).toMatchObject({ code: "CONVERSATION_CLOSED" });
      await call("post", ids.support, `/admin/support-threads/${threadId}/reopen`);
      expect((await call("post", ids.ana, `/users/me/support-threads/${threadId}/messages`, { body: "mais", clientMessageId: randomUUID() })).status).toBe(201);
    });

    it("máximo de 3 pedidos abertos pelo utilizador, mesmo em simultâneo (BR-SUP-03)", async () => {
      const results = await Promise.all(
        [1, 2, 3, 4].map((n) => call("post", ids.bruno, "/users/me/support-threads", { subject: `Pedido ${String(n)}`, body: "olá", clientMessageId: randomUUID() })),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(results.find((r) => r.status !== 201)?.body).toMatchObject({ code: "LIMIT_EXCEEDED" });
    });

    it("a equipa abre conversa com um utilizador, nunca com outro administrador", async () => {
      const body = { subject: "Sobre a sua conta", body: "Olá!", clientMessageId: randomUUID() };
      expect((await call("post", ids.support, "/admin/support-threads", { ...body, userId: ids.moderator })).status).toBe(404);
      const created = await call("post", ids.support, "/admin/support-threads", { ...body, userId: ids.ana });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ openedBy: "ADMIN", user: { id: ids.ana } });
    });
  });

  describe("avisos (BR-SUP-10..12)", () => {
    const announcement = (extra: object) => ({ title: "Manutenção", body: "No domingo a app pára 1 hora.", push: true, email: true, clientRequestId: randomUUID(), ...extra });

    it("o Suporte envia a escolhidos mas não difunde", async () => {
      expect((await call("post", ids.support, "/admin/announcements", announcement({ audience: "ALL" }))).status).toBe(403);
      const res = await call("post", ids.support, "/admin/announcements", announcement({ audience: "SELECTED", userIds: [ids.bruno, ids.moderator, ids.pending] }));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ recipientCount: 1 });
    });

    it.each([
      ["ALL", ["ana", "bruno", "candidate"]],
      ["FAMILY_ADMINS", ["ana"]],
      ["WITHOUT_FAMILY", ["bruno", "candidate"]],
    ] as const)("%s chega exatamente a %j (só contas ativas não administradoras)", async (audience, expected) => {
      const res = await call("post", ids.root, "/admin/announcements", announcement({ audience, push: false, email: false }));
      expect(res.status).toBe(201);
      const rows = await pool.query("SELECT user_id FROM announcement_recipients WHERE announcement_id = $1", [(res.body as { id: string }).id]);
      const got = rows.rows.map((r: { user_id: string }) => r.user_id);
      for (const name of expected) expect(got).toContain(ids[name]);
      for (const excluded of [ids.root, ids.support, ids.pending]) expect(got).not.toContain(excluded);
      if (audience === "FAMILY_ADMINS") expect(got).toEqual([ids.ana]);
      if (audience === "WITHOUT_FAMILY") expect(got).not.toContain(ids.ana);
    });

    it("entrega por e-mail e push respeitando preferências; é idempotente; o utilizador lê", async () => {
      await pool.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,'https://push.example/ana','k','a')", [ids.ana]);
      await pool.query("INSERT INTO notification_preferences (user_id, email_enabled) VALUES ($1, false) ON CONFLICT (user_id) DO UPDATE SET email_enabled = false", [ids.ana]);
      clock.advance(2 * 3_600_000);
      await worker.deliverNotices();
      mails.length = 0;
      pushes.length = 0;

      const input = announcement({ audience: "SELECTED", userIds: [ids.ana] });
      const first = await call("post", ids.root, "/admin/announcements", input);
      const again = await call("post", ids.root, "/admin/announcements", input);
      expect((again.body as { id: string }).id).toBe((first.body as { id: string }).id);

      await worker.deliverNotices();
      await worker.deliverNotices();
      expect(mails).toHaveLength(0);
      expect(pushes).toHaveLength(1);
      expect(JSON.parse(pushes[0] ?? "{}")).toMatchObject({ title: "Manutenção", url: "/app/support" });

      const inbox = await call("get", ids.ana, "/users/me/announcements");
      const mine = itemsOf<{ id: string; readAt: string | null }>(inbox).find((a) => a.id === (first.body as { id: string }).id);
      expect(mine?.readAt).toBeNull();
      expect((await call("post", ids.ana, `/users/me/announcements/${mine?.id ?? ""}/read`)).status).toBe(204);
      expect((await call("post", ids.support, `/users/me/announcements/${mine?.id ?? ""}/read`)).status).toBe(404);
      const sent = await call("get", ids.root, "/admin/announcements?limit=1");
      expect(itemsOf(sent)[0]).toMatchObject({ readCount: 1, pushSent: 1, emailSent: 0 });
    });

    it("o expurgo apaga o que passou dos 12 meses", async () => {
      clock.advance(400 * 86_400_000);
      const removed = await worker.purge();
      expect(removed.announcements).toBeGreaterThan(0);
      expect((await pool.query("SELECT count(*)::int AS n FROM announcement_recipients")).rows[0]).toEqual({ n: 0 });
    });
  });

  describe("backups (BR-ADM-30..34)", () => {
    it("pede um de cada vez, mostra o atraso e valida a retenção", async () => {
      const before = await call("get", ids.root, "/admin/backups");
      expect(before.body).toMatchObject({ overdue: true, agent: { online: false, configured: false }, schedule: { enabled: true, hourUtc: 2, retentionDays: 30 } });

      const results = await Promise.all([call("post", ids.root, "/admin/backups/runs"), call("post", ids.root, "/admin/backups/runs")]);
      expect(results.map((r) => r.status).sort()).toEqual([202, 409]);

      expect((await call("put", ids.root, "/admin/backups/schedule", { enabled: true, hourUtc: 3, retentionDays: 31 })).status).toBe(422);
      expect((await call("put", ids.root, "/admin/backups/schedule", { enabled: false, hourUtc: 3, retentionDays: 14 })).body).toEqual({ enabled: false, hourUtc: 3, retentionDays: 14 });
      expect((await call("get", ids.root, "/admin/backups")).body).toMatchObject({ overdue: false, runs: [expect.objectContaining({ status: "REQUESTED", trigger: "MANUAL" })] });
    });
  });
});
