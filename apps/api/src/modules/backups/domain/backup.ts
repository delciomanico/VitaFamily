// Regras puras dos backups geridos no painel (ADR-040, BR-ADM-30..34). A execução é do serviço `backup` (deploy/backup/agent.sh).

export const RETENTION_DAYS = { min: 7, max: 30 } as const;
/** BR-ADM-34 / monitoring.md: sem sucesso há mais de 26 h. */
export const OVERDUE_AFTER_MS = 26 * 3_600_000;
/** O serviço dá sinal a cada 30 s (também durante o `pg_dump`). */
export const AGENT_OFFLINE_AFTER_MS = 2 * 60_000;

export type BackupTrigger = "SCHEDULED" | "MANUAL";
export type BackupStatus = "REQUESTED" | "RUNNING" | "SUCCEEDED" | "FAILED";

export interface BackupSchedule {
  enabled: boolean;
  hourUtc: number;
  retentionDays: number;
}

export function isScheduleValid(schedule: BackupSchedule): boolean {
  const { hourUtc, retentionDays } = schedule;
  return Number.isInteger(hourUtc) && hourUtc >= 0 && hourUtc <= 23 && Number.isInteger(retentionDays) && retentionDays >= RETENTION_DAYS.min && retentionDays <= RETENTION_DAYS.max;
}

export function isAgentOnline(lastSeenAt: Date | null, now: Date): boolean {
  return lastSeenAt !== null && now.getTime() - lastSeenAt.getTime() <= AGENT_OFFLINE_AFTER_MS;
}

/** Em atraso: horário ligado e nenhum sucesso nas últimas 26 h (incluindo nunca ter havido nenhum). */
export function isOverdue(schedule: BackupSchedule, lastSuccessAt: Date | null, now: Date): boolean {
  if (!schedule.enabled) return false;
  return lastSuccessAt === null || now.getTime() - lastSuccessAt.getTime() > OVERDUE_AFTER_MS;
}
