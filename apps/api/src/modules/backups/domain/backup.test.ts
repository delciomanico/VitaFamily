import { describe, expect, it } from "vitest";
import { isAgentOnline, isOverdue, isScheduleValid } from "./backup.js";

const NOW = new Date("2026-11-28T10:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

describe("backups (BR-ADM-30..34)", () => {
  it("em atraso: horário ligado e nada concluído há mais de 26 h", () => {
    const on = { enabled: true, hourUtc: 2, retentionDays: 30 };
    expect(isOverdue(on, null, NOW)).toBe(true);
    expect(isOverdue(on, hoursAgo(27), NOW)).toBe(true);
    expect(isOverdue(on, hoursAgo(25), NOW)).toBe(false);
    expect(isOverdue({ ...on, enabled: false }, null, NOW)).toBe(false);
  });

  it("o serviço está em linha se deu sinal há 2 minutos ou menos", () => {
    expect(isAgentOnline(null, NOW)).toBe(false);
    expect(isAgentOnline(hoursAgo(2 / 60), NOW)).toBe(true);
    expect(isAgentOnline(hoursAgo(3 / 60), NOW)).toBe(false);
  });

  it.each([
    [2, 30, true],
    [0, 7, true],
    [24, 30, false],
    [2, 6, false],
    [2, 31, false],
    [1.5, 10, false],
  ])("hora %s, retenção %s dias ⇒ %s", (hourUtc, retentionDays, valid) => {
    expect(isScheduleValid({ enabled: true, hourUtc, retentionDays })).toBe(valid);
  });
});
