// Fusão de declaração de `platform_settings` (migração 0048; schema.md §16) — só este módulo acede à tabela.
import type { ColumnType } from "kysely";

export interface PlatformSettingsTable {
  key: string;
  value: ColumnType<unknown, string, string>;
  updated_by: string | null;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

declare module "../../../platform/db/index.js" {
  interface Database {
    platform_settings: PlatformSettingsTable;
  }
}
