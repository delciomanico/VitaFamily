import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ADMIN_ROLES, canAccessAdminPath, keepsActiveSuperAdmin, permissionsOf } from "./permissions.js";

const SPEC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../../../docs/05-api/openapi.yaml"), "utf8");

describe("papéis de administrador (BR-ADM-10)", () => {
  it.each([
    ["SUPPORT", "/users/abc", true],
    ["SUPPORT", "/support-threads/abc/messages", true],
    ["SUPPORT", "/announcements", true],
    ["SUPPORT", "/clinics", false],
    ["SUPPORT", "/backups", false],
    ["SUPPORT", "/admins", false],
    ["MODERATOR", "/professionals/abc/decisions", true],
    ["MODERATOR", "/review-reports", true],
    ["MODERATOR", "/users", false],
    ["MODERATOR", "/settings/ai", false],
    ["MODERATOR", "/me", true],
    ["SUPPORT", "/USERS", true],
    ["SUPPORT", "/BACKUPS/runs", false],
  ] as const)("%s em %s ⇒ %s", (role, path, allowed) => {
    expect(canAccessAdminPath(role, path)).toBe(allowed);
  });

  it("nega por omissão: prefixo não listado (e nomes herdados de Object) só para SUPER_ADMIN", () => {
    for (const path of ["/novidade", "/", "/constructor", "/__proto__", "/me/outra"]) {
      expect(canAccessAdminPath("SUPPORT", path), path).toBe(false);
      expect(canAccessAdminPath("MODERATOR", path), path).toBe(false);
      expect(canAccessAdminPath("SUPER_ADMIN", path), path).toBe(true);
    }
  });

  it("todas as rotas /admin do contrato estão classificadas (nenhuma fica só para SUPER_ADMIN por esquecimento)", () => {
    const paths = [...SPEC.matchAll(/^ {2}\/admin(\/[^:]+):\s*$/gm)].flatMap((m) => (m[1] ? [m[1]] : []));
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) {
      expect(canAccessAdminPath("SUPER_ADMIN", path), path).toBe(true);
      const someOther = ADMIN_ROLES.some((role) => role !== "SUPER_ADMIN" && canAccessAdminPath(role, path));
      const superOnly = /^\/(admins|settings|backups)/.test(path);
      expect(someOther, path).toBe(!superOnly);
    }
  });

  it("só o Super admin difunde", () => {
    expect(ADMIN_ROLES.filter((r) => permissionsOf(r).includes("broadcast"))).toEqual(["SUPER_ADMIN"]);
  });

  it("o último Super admin ativo conta-se sem a conta afetada (BR-ADM-13)", () => {
    const a = { id: "a", status: "ACTIVE", adminRole: "SUPER_ADMIN" as const };
    expect(keepsActiveSuperAdmin([a], "a")).toBe(false);
    expect(keepsActiveSuperAdmin([a, { ...a, id: "b", status: "SUSPENDED" }], "a")).toBe(false);
    expect(keepsActiveSuperAdmin([a, { ...a, id: "b" }], "a")).toBe(true);
  });
});
