import { describe, expect, it } from "vitest";
import { cleanBody, cleanLine, needsBroadcastPermission, nextRetryAt, retentionCutoff, withinLength } from "./support.js";

describe("suporte e avisos (BR-SUP)", () => {
  it("limpa controlos e marcas de direção, mantendo as linhas", () => {
    expect(cleanBody("  olá\r\nmundo\u0007‮  ")).toBe("olá\nmundo");
  });

  it("assunto e título ficam numa só linha (vão para o assunto do e-mail)", () => {
    expect(cleanLine("Aviso\r\nBcc: x@y.z")).toBe("Aviso Bcc: x@y.z");
  });

  it("conta pontos de código, como o PostgreSQL", () => {
    expect(withinLength("😀😀😀", { min: 3, max: 3 })).toBe(true);
  });

  it("só destinatários escolhidos dispensam a permissão de difusão", () => {
    expect(needsBroadcastPermission("SELECTED")).toBe(false);
    for (const audience of ["ALL", "FAMILY_ADMINS", "WITHOUT_FAMILY"] as const) expect(needsBroadcastPermission(audience)).toBe(true);
  });

  it("repete cinco vezes com recuo e desiste", () => {
    const now = new Date("2026-11-28T10:00:00Z");
    expect(nextRetryAt(1, now)?.toISOString()).toBe("2026-11-28T10:01:00.000Z");
    expect(nextRetryAt(5, now)?.toISOString()).toBe("2026-11-28T14:00:00.000Z");
    expect(nextRetryAt(6, now)).toBeNull();
  });

  it("retenção de 12 meses (BR-SUP-13)", () => {
    expect(retentionCutoff(new Date("2026-11-28T10:00:00Z")).toISOString()).toBe("2025-11-28T10:00:00.000Z");
  });
});
