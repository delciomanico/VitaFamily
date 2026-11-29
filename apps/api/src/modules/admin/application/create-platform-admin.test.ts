import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../../audit/index.js";
import { createCreatePlatformAdminUseCase, type CreatePlatformAdminDeps } from "./create-platform-admin.js";

type Status = "PENDING_VERIFICATION" | "ACTIVE" | "SUSPENDED";
type Role = "SUPER_ADMIN" | "SUPPORT" | "MODERATOR";
interface Account { id: string; email: string; status: Status; adminRole?: Role; name?: string }

function setup(existing?: { status: Status; adminRole?: Role }) {
  const account: Account | null = existing ? { id: "a1", email: "a@x.pt", ...existing } : null;
  const state: { account: Account | null; sent: string[] } = { account, sent: [] };
  const events: AuditEvent[] = [];
  const deps: CreatePlatformAdminDeps<null> = {
    clock: { now: () => new Date("2026-11-29T10:00:00.000Z") },
    currentTermsVersion: "1.0.0",
    withTransaction: (fn) => fn(null),
    audit: { record: (_t, e) => { events.push(e); return Promise.resolve(); } },
    access: {
      invite: () => { state.sent.push("invite"); return Promise.resolve({ link: "L-convite" }); },
      reset: () => { state.sent.push("reset"); return Promise.resolve({ link: "L-recuperacao" }); },
    },
    users: {
      adminByEmail: () => Promise.resolve(state.account),
      createAdminAccount: (_t, a) => {
        state.account = { id: a.id, email: a.email, name: a.name, adminRole: a.adminRole, status: "PENDING_VERIFICATION" };
        return Promise.resolve(state.account);
      },
      setAdminAccess: (_t, _id, changes) => {
        const current = state.account;
        if (!current) return Promise.reject(new Error("sem conta"));
        state.account = { ...current, ...(changes.pending ? { status: "PENDING_VERIFICATION" as const } : {}), ...(changes.role ? { adminRole: changes.role } : {}) };
        return Promise.resolve(state.account);
      },
    },
  };
  return { run: createCreatePlatformAdminUseCase(deps), state, events };
}

describe("create-platform-admin (ADR-041)", () => {
  it("sem conta de administrador: cria um Super admin por convite e audita como SYSTEM", async () => {
    const { run, state, events } = setup();
    await expect(run("a@x.pt", "  Ana  ")).resolves.toEqual({ status: "INVITED", link: "L-convite" });
    expect(state.account).toMatchObject({ adminRole: "SUPER_ADMIN", status: "PENDING_VERIFICATION", name: "Ana" });
    expect(events).toMatchObject([{ action: "ADMIN_PLATFORM_ADMIN_CREATE", actorType: "SYSTEM" }]);
  });

  it("nome vazio usa «Administrador»", async () => {
    const { run, state } = setup();
    await run("a@x.pt", "   ");
    expect(state.account?.name).toBe("Administrador");
  });

  it("Super admin ativo: só emite uma ligação de recuperação", async () => {
    const { run, state } = setup({ status: "ACTIVE", adminRole: "SUPER_ADMIN" });
    await expect(run("a@x.pt")).resolves.toEqual({ status: "RECOVERY", link: "L-recuperacao" });
    expect(state.sent).toEqual(["reset"]);
    expect(state.account?.status).toBe("ACTIVE");
  });

  it("administrador ativo de outro papel passa a Super admin sem perder a palavra-passe", async () => {
    const { run, state } = setup({ status: "ACTIVE", adminRole: "SUPPORT" });
    await expect(run("a@x.pt")).resolves.toMatchObject({ status: "RECOVERY" });
    expect(state.account).toMatchObject({ status: "ACTIVE", adminRole: "SUPER_ADMIN" });
  });

  it.each([
    ["retirado", { status: "ACTIVE" as const }],
    ["suspenso", { status: "SUSPENDED" as const, adminRole: "SUPER_ADMIN" as const }],
    ["com convite pendente", { status: "PENDING_VERIFICATION" as const, adminRole: "MODERATOR" as const }],
  ])("recupera um administrador %s com novo convite (BR-ADM-11)", async (_label, existing) => {
    const { run, state } = setup(existing);
    await expect(run("a@x.pt")).resolves.toMatchObject({ status: "INVITED" });
    expect(state.account).toMatchObject({ status: "PENDING_VERIFICATION", adminRole: "SUPER_ADMIN" });
  });
});
