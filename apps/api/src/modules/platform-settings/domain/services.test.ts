import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_AI_PROVIDERS, checkAiProviders } from "./ai.js";
import { SERVICE_KEYS, serviceForRequest } from "./services.js";

const SPEC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../../../docs/05-api/openapi.yaml"), "utf8");
const MEMBER = "/families/f1/members/m1";

describe("portão de serviços (BR-ADM-14/15)", () => {
  it("cada operação do contrato com «SERVICE_DISABLED» é recusável, e só essas", () => {
    const gated: string[] = [];
    const open: string[] = [];
    let path = "";
    let operation = "";
    let disabled = false;
    const flush = () => {
      if (operation) (disabled ? gated : open).push(operation);
      operation = "";
      disabled = false;
    };
    const paths = SPEC.slice(SPEC.indexOf("\npaths:"), SPEC.indexOf("\ncomponents:"));
    for (const line of paths.split("\n")) {
      const isPath = /^ {2}(\/[^:]+):\s*$/.exec(line);
      const isMethod = /^ {4}(get|post|put|patch|delete):\s*$/.exec(line);
      if (isPath || isMethod) flush();
      if (isPath) path = (isPath[1] ?? "").replace(/\{[^}]+\}/g, "x1");
      if (isMethod) operation = `${(isMethod[1] ?? "").toUpperCase()} ${path}`;
      if (line.includes("SERVICE_DISABLED")) disabled = true;
    }
    flush();
    expect(gated.length).toBeGreaterThan(15);
    for (const entry of gated) {
      const [method, url] = entry.split(" ") as [string, string];
      expect(serviceForRequest(method, url), entry).not.toBeNull();
    }
    for (const entry of open) {
      const [method, url] = entry.split(" ") as [string, string];
      expect(serviceForRequest(method, url), entry).toBeNull();
    }
  });

  it.each([
    ["POST", "/auth/login"],
    ["POST", "/auth/refresh"],
    ["GET", `${MEMBER}/documents`],
    ["GET", `${MEMBER}/medications`],
    ["POST", `${MEMBER}/doses/d1/confirm`],
    ["DELETE", `${MEMBER}/ai/consents/GEMINI`],
    ["POST", `${MEMBER}/record-shares/s1/revoke`],
    ["POST", `${MEMBER}/conversations/c1/close`],
    ["POST", "/users/me/support-threads/t1/read"],
    ["POST", "/admin/support-threads/t1/messages"],
  ])("nunca recusa %s %s", (method, path) => {
    expect(serviceForRequest(method, path)).toBeNull();
  });

  it("não se contorna com maiúsculas nem barras finais", () => {
    expect(serviceForRequest("post", "/AUTH/Register//")).toBe("family_signup");
    expect(serviceForRequest("HEAD", "/Marketplace/professionals/")).toBe("marketplace_search");
  });

  it("todas as chaves do contrato existem no domínio", () => {
    const declared = /ServiceKey:\n {6}type: string\n {6}enum: \[([^\]]+)\]/.exec(SPEC)?.[1]?.split(", ");
    expect(declared).toEqual([...SERVICE_KEYS]);
  });
});

describe("modelos de IA (BR-ADM-16/17)", () => {
  it("os valores por omissão são válidos", () => {
    expect(checkAiProviders(DEFAULT_AI_PROVIDERS)).toMatchObject({ ok: true });
  });

  it.each(["../files", "a/b", "m?k=1", "m#x", "m com espaço", ".oculto", "", "x".repeat(81)])("recusa o modelo %j", (model) => {
    const providers = DEFAULT_AI_PROVIDERS.map((p) => (p.provider === "GEMINI" ? { ...p, model } : p));
    expect(checkAiProviders(providers)).toMatchObject({ ok: false });
  });

  it("exige os três fornecedores, uma vez cada", () => {
    expect(checkAiProviders(DEFAULT_AI_PROVIDERS.slice(0, 2))).toMatchObject({ ok: false });
    expect(checkAiProviders([...DEFAULT_AI_PROVIDERS, DEFAULT_AI_PROVIDERS[0]])).toMatchObject({ ok: false });
  });
});
