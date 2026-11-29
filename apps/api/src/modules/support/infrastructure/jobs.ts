import type PgBoss from "pg-boss";

export const DELIVER_NOTICES_QUEUE = "support.deliver-notices";
export const PURGE_SUPPORT_QUEUE = "support.purge-expired";
/** Diário, 04:10 UTC (fora das janelas dos outros expurgos). */
const PURGE_CRON = "10 4 * * *";

export async function registerSupportWorkers(boss: PgBoss, handlers: { deliver: () => Promise<unknown>; purge: () => Promise<unknown> }): Promise<string[]> {
  const ids: string[] = [];
  for (const [queue, cron, handler] of [
    [DELIVER_NOTICES_QUEUE, "* * * * *", handlers.deliver],
    [PURGE_SUPPORT_QUEUE, PURGE_CRON, handlers.purge],
  ] as const) {
    await boss.createQueue(queue);
    await boss.schedule(queue, cron, {});
    ids.push(
      await boss.work(queue, async () => {
        await handler();
      }),
    );
  }
  return ids;
}
