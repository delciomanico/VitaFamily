// Estado, pedido e horário dos backups (ADR-040, BR-ADM-30..34). Só `SUPER_ADMIN`. A API nunca executa `pg_dump`, nunca lê nem entrega
// ficheiros: escreve o pedido e lê o que o serviço `backup` registou.
import type { Clock } from "../../../platform/clock/index.js";
import { ConflictError, ForbiddenError, ValidationError } from "../../../platform/errors/index.js";
import { auditContextFields, type AuditEvent } from "../../audit/index.js";
import { isAgentOnline, isOverdue, isScheduleValid, type BackupSchedule, type BackupStatus, type BackupTrigger } from "../domain/backup.js";

const HISTORY_LIMIT = 30;

export interface ActorIdentity {
  userId: string;
  platformAdmin: boolean;
  adminRole?: string;
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export interface BackupRun {
  id: string;
  trigger: BackupTrigger;
  status: BackupStatus;
  requestedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  fileName: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  errorCode: string | null;
  fileRemovedAt: Date | null;
}

export interface BackupState {
  schedule: BackupSchedule;
  agentSeenAt: Date | null;
  agentConfigured: boolean;
}

export interface BackupsDeps<Trx> {
  repo: {
    state: (trx: Trx) => Promise<BackupState>;
    recentRuns: (trx: Trx, limit: number) => Promise<BackupRun[]>;
    lastSuccessAt: (trx: Trx) => Promise<Date | null>;
    /** `null` se já houver um pedido ativo (índice único parcial). */
    request: (trx: Trx, userId: string, at: Date) => Promise<BackupRun | null>;
    saveSchedule: (trx: Trx, schedule: BackupSchedule, userId: string, at: Date) => Promise<void>;
  };
  audit: { record: (trx: Trx, event: AuditEvent) => Promise<void> };
  db: Trx;
  withTransaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;
  clock: Clock;
}

function requireSuperAdmin(actor: ActorIdentity): void {
  if (!actor.platformAdmin || actor.adminRole !== "SUPER_ADMIN") throw new ForbiddenError({ detail: "Só um Super admin gere os backups." });
}

export function createBackupsUseCases<Trx>(deps: BackupsDeps<Trx>) {
  return {
    async overview(actor: ActorIdentity) {
      requireSuperAdmin(actor);
      const [state, runs, lastSuccessAt] = await Promise.all([deps.repo.state(deps.db), deps.repo.recentRuns(deps.db, HISTORY_LIMIT), deps.repo.lastSuccessAt(deps.db)]);
      const now = deps.clock.now();
      return {
        schedule: state.schedule,
        agent: { online: isAgentOnline(state.agentSeenAt, now), configured: state.agentConfigured, lastSeenAt: state.agentSeenAt },
        lastSuccessAt,
        overdue: isOverdue(state.schedule, lastSuccessAt, now),
        runs,
      };
    },

    async requestRun(actor: ActorIdentity, context: RequestContext): Promise<BackupRun> {
      requireSuperAdmin(actor);
      return deps.withTransaction(async (trx) => {
        const now = deps.clock.now();
        const run = await deps.repo.request(trx, actor.userId, now);
        if (!run) throw new ConflictError({ detail: "Já há um backup pedido ou em curso." });
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "PLATFORM_ADMIN",
          actorUserId: actor.userId,
          action: "ADMIN_BACKUP_REQUEST",
          resourceType: "BackupRun",
          resourceId: run.id,
          result: "SUCCESS",
          requestId: context.requestId,
          ...auditContextFields(context),
        });
        return run;
      });
    },

    async putSchedule(actor: ActorIdentity, schedule: BackupSchedule, context: RequestContext): Promise<BackupSchedule> {
      requireSuperAdmin(actor);
      if (!isScheduleValid(schedule)) throw new ValidationError([{ field: "retentionDays", message: "hora 0–23 e retenção 7–30 dias" }], { detail: "Horário ou retenção inválidos." });
      const saved: BackupSchedule = { enabled: schedule.enabled, hourUtc: schedule.hourUtc, retentionDays: schedule.retentionDays };
      await deps.withTransaction(async (trx) => {
        const now = deps.clock.now();
        await deps.repo.saveSchedule(trx, saved, actor.userId, now);
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "PLATFORM_ADMIN",
          actorUserId: actor.userId,
          action: "ADMIN_BACKUP_SCHEDULE_UPDATE",
          resourceType: "BackupSchedule",
          result: "SUCCESS",
          requestId: context.requestId,
          metadata: { enabled: saved.enabled, hourUtc: saved.hourUtc, retentionDays: saved.retentionDays },
          ...auditContextFields(context),
        });
      });
      return saved;
    },
  };
}

export type BackupsUseCases = ReturnType<typeof createBackupsUseCases>;
