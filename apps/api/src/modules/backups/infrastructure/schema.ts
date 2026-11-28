// Fusão de declaração de `backup_settings`/`backup_runs` (migração 0048) — só este módulo (e o serviço `backup`, por SQL) lhes acede.
import type { ColumnType, Generated } from "kysely";

export interface BackupSettingsTable {
  id: Generated<boolean>;
  enabled: Generated<boolean>;
  hour_utc: Generated<number>;
  retention_days: Generated<number>;
  agent_seen_at: Date | null;
  agent_configured: Generated<boolean>;
  updated_by: string | null;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

export interface BackupRunsTable {
  id: Generated<string>;
  trigger: "SCHEDULED" | "MANUAL";
  status: ColumnType<"REQUESTED" | "RUNNING" | "SUCCEEDED" | "FAILED", "REQUESTED" | undefined, "REQUESTED" | "RUNNING" | "SUCCEEDED" | "FAILED">;
  requested_by: string | null;
  requested_at: ColumnType<Date, Date | undefined, never>;
  started_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  finished_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  file_name: ColumnType<string | null, string | null | undefined, string | null>;
  /** `bigint`: o driver devolve texto. */
  size_bytes: ColumnType<string | null, number | null | undefined, number | null>;
  sha256: ColumnType<string | null, string | null | undefined, string | null>;
  error_code: ColumnType<string | null, string | null | undefined, string | null>;
  file_removed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

declare module "../../../platform/db/index.js" {
  interface Database {
    backup_settings: BackupSettingsTable;
    backup_runs: BackupRunsTable;
  }
}
