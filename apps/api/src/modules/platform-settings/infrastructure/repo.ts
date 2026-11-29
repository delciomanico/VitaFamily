import type { Kysely } from "kysely";
import type { Database } from "../../../platform/db/index.js";
import type { SettingRow } from "../application/settings.js";
import "./schema.js";

export const settingsRepository = {
  async all(trx: Kysely<Database>): Promise<SettingRow[]> {
    const rows = await trx.selectFrom("platform_settings").select(["key", "value", "updated_at"]).execute();
    return rows.map((r) => ({ key: r.key, value: r.value, updatedAt: r.updated_at }));
  },

  async put(trx: Kysely<Database>, key: string, value: unknown, userId: string, at: Date): Promise<void> {
    const json = JSON.stringify(value);
    await trx
      .insertInto("platform_settings")
      .values({ key, value: json, updated_by: userId, updated_at: at })
      .onConflict((oc) => oc.column("key").doUpdateSet({ value: json, updated_by: userId, updated_at: at }))
      .execute();
  },
};
