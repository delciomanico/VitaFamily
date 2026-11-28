import type { Kysely, Selectable } from "kysely";
import type { Database } from "../../../platform/db/index.js";
import type { BackupRun, BackupState } from "../application/backups.js";
import type { BackupSchedule } from "../domain/backup.js";
import type { BackupRunsTable } from "./schema.js";

type Db = Kysely<Database>;

const toRun = (r: Selectable<BackupRunsTable>): BackupRun => ({
  id: r.id,
  trigger: r.trigger,
  status: r.status,
  requestedAt: r.requested_at,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  fileName: r.file_name,
  sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
  sha256: r.sha256,
  errorCode: r.error_code,
  fileRemovedAt: r.file_removed_at,
});

export const backupsRepository = {
  async state(trx: Db): Promise<BackupState> {
    const row = await trx.selectFrom("backup_settings").selectAll().executeTakeFirstOrThrow();
    return { schedule: { enabled: row.enabled, hourUtc: row.hour_utc, retentionDays: row.retention_days }, agentSeenAt: row.agent_seen_at, agentConfigured: row.agent_configured };
  },

  async recentRuns(trx: Db, limit: number): Promise<BackupRun[]> {
    return (await trx.selectFrom("backup_runs").selectAll().orderBy("requested_at", "desc").orderBy("id", "desc").limit(limit).execute()).map(toRun);
  },

  async lastSuccessAt(trx: Db): Promise<Date | null> {
    const row = await trx.selectFrom("backup_runs").select("finished_at").where("status", "=", "SUCCEEDED").orderBy("finished_at", "desc").limit(1).executeTakeFirst();
    return row?.finished_at ?? null;
  },

  async request(trx: Db, userId: string, at: Date): Promise<BackupRun | null> {
    const row = await trx
      .insertInto("backup_runs")
      .values({ trigger: "MANUAL", requested_by: userId, requested_at: at })
      .onConflict((oc) => oc.doNothing())
      .returningAll()
      .executeTakeFirst();
    return row ? toRun(row) : null;
  },

  async saveSchedule(trx: Db, schedule: BackupSchedule, userId: string, at: Date): Promise<void> {
    await trx
      .updateTable("backup_settings")
      .set({ enabled: schedule.enabled, hour_utc: schedule.hourUtc, retention_days: schedule.retentionDays, updated_by: userId, updated_at: at })
      .execute();
  },
};
