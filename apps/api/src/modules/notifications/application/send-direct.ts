// Envio de um aviso ou mensagem da equipa (ADR-040, módulo `support`, ligado em `main`): um canal, um utilizador, respeitando o estado da
// conta, as preferências e as subscrições. Ao contrário dos alertas de agenda, o texto vem de quem chama. Envia fora de transação.
import type { Channel } from "../domain/preference.js";
import type { NotificationsWorkerDeps } from "./ports.js";

export interface DirectContent {
  title: string;
  body: string;
  /** Caminho relativo da app. */
  url: string;
}

export type DirectOutcome = { status: "SENT" } | { status: "SKIPPED"; reason: string } | { status: "FAILED"; errorCode: string };

export function createSendDirectUseCase<Trx>(deps: NotificationsWorkerDeps<Trx> & { appBaseUrl: string }) {
  return async function sendDirect(userId: string, channel: Channel, content: DirectContent): Promise<DirectOutcome> {
    const target = await deps.withTransaction(async (trx) => ({
      user: await deps.users.byId(trx, userId),
      preference: await deps.preferencesRepo.findByUserId(trx, userId),
      subscriptions: channel === "PUSH" ? await deps.pushSubscriptionsRepo.listByUserId(trx, userId) : [],
    }));
    if (target.user?.status !== "ACTIVE") return { status: "SKIPPED", reason: "ACCOUNT_NOT_ACTIVE" };
    const enabled = channel === "PUSH" ? (target.preference?.pushEnabled ?? true) : (target.preference?.emailEnabled ?? true);
    if (!enabled) return { status: "SKIPPED", reason: "CHANNEL_DISABLED" };

    if (channel === "EMAIL") {
      try {
        const link = `${deps.appBaseUrl.replace(/\/+$/, "")}${content.url}`;
        await deps.mailer.send(target.user.email, content.title, `${content.body}\n\n${link}`);
        return { status: "SENT" };
      } catch {
        return { status: "FAILED", errorCode: "EMAIL_SEND_FAILED" };
      }
    }

    if (target.subscriptions.length === 0) return { status: "SKIPPED", reason: "NO_PUSH_SUBSCRIPTION" };
    const payload = JSON.stringify(content);
    let delivered = false;
    for (const subscription of target.subscriptions) {
      const result = await deps.pushSender.send(subscription, payload);
      if (result.delivered) {
        delivered = true;
        await deps.withTransaction((trx) => deps.pushSubscriptionsRepo.markSuccess(trx, subscription.id, deps.clock.now()));
      } else if (result.invalidSubscription) {
        await deps.withTransaction((trx) => deps.pushSubscriptionsRepo.deleteByEndpoint(trx, subscription.endpoint));
      }
    }
    return delivered ? { status: "SENT" } : { status: "FAILED", errorCode: "PUSH_SEND_FAILED" };
  };
}
