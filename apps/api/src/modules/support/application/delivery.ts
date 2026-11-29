// Jobs do módulo (ADR-040): entrega da outbox `user_notices` e expurgo por retenção (BR-SUP-06/13). A entrega é «pelo menos uma vez»:
// reserva-se (transação curta), envia-se FORA da transação e grava-se o resultado.
import type { Clock } from "../../../platform/clock/index.js";
import { newId } from "../../../platform/ids/index.js";
import { nextRetryAt, retentionCutoff } from "../domain/support.js";
import type { DeliveryOutcome, Notice, NoticeContent, NoticeSender, SupportDeps } from "./ports.js";

const BATCH_SIZE = 50;
const MAX_BATCHES_PER_RUN = 20;
const LEASE_MS = 10 * 60_000;
const NOTICE_HISTORY_MS = 30 * 86_400_000;
const INBOX_URL = "/app/support";
const PUSH_BODY_MAX = 160;

/** N8/BR-SUP-06: a conversa pode ter dados pessoais — a notificação nunca leva conteúdo. */
export const SUPPORT_NOTICE: NoticeContent = {
  title: "Vita Family — Apoio",
  body: "Tem uma nova mensagem da equipa Vita Family. Abra a aplicação para a ler.",
  url: INBOX_URL,
};

export type DeliveryDeps<Trx> = Pick<SupportDeps<Trx>, "repo" | "withTransaction"> & { sender: NoticeSender; clock: Clock };

export function createDeliverNoticesUseCase<Trx>(deps: DeliveryDeps<Trx>) {
  /** Conteúdo a enviar, ou o motivo para não enviar (já lido, entretanto apagado). */
  async function contentFor(notice: Notice): Promise<NoticeContent | string> {
    return deps.withTransaction(async (trx) => {
      if (notice.kind === "SUPPORT_MESSAGE") {
        const thread = await deps.repo.findThread(trx, notice.refId);
        if (!thread) return "GONE";
        return thread.userReadSeq >= thread.lastAdminSeq ? "ALREADY_READ" : SUPPORT_NOTICE;
      }
      const announcement = await deps.repo.findAnnouncement(trx, notice.refId);
      const receipt = announcement ? await deps.repo.findReceipt(trx, notice.refId, notice.userId) : null;
      if (!announcement || !receipt) return "GONE";
      if (receipt.readAt) return "ALREADY_READ";
      const body = notice.channel === "PUSH" && announcement.body.length > PUSH_BODY_MAX ? `${announcement.body.slice(0, PUSH_BODY_MAX - 1)}…` : announcement.body;
      return { title: announcement.title, body, url: INBOX_URL };
    });
  }

  async function deliver(notice: Notice): Promise<DeliveryOutcome> {
    try {
      const content = await contentFor(notice);
      if (typeof content === "string") return { status: "SKIPPED", reason: content };
      return await deps.sender.deliver(notice.userId, notice.channel, content);
    } catch {
      return { status: "FAILED", errorCode: "DELIVERY_ERROR" };
    }
  }

  return async function deliverNotices(): Promise<{ sent: number; skipped: number; retried: number; failed: number }> {
    const totals = { sent: 0, skipped: 0, retried: 0, failed: 0 };
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const now = deps.clock.now();
      const notices = await deps.withTransaction((trx) => deps.repo.claimDueNotices(trx, now, new Date(now.getTime() + LEASE_MS), BATCH_SIZE));
      for (const notice of notices) {
        const outcome = await deliver(notice);
        const at = deps.clock.now();
        const attempts = notice.attempts + 1;
        const retryAt = outcome.status === "FAILED" ? nextRetryAt(attempts, at) : null;
        await deps.withTransaction((trx) =>
          deps.repo.finishNotice(trx, notice.id, {
            status: retryAt ? "PENDING" : outcome.status,
            attempts,
            at,
            ...(retryAt ? { nextAttemptAt: retryAt } : {}),
            ...(outcome.status === "FAILED" ? { errorCode: outcome.errorCode } : {}),
            ...(outcome.status === "SKIPPED" ? { errorCode: outcome.reason } : {}),
          }),
        );
        if (outcome.status === "SENT") totals.sent += 1;
        else if (outcome.status === "SKIPPED") totals.skipped += 1;
        else if (retryAt) totals.retried += 1;
        else totals.failed += 1;
      }
      if (notices.length < BATCH_SIZE) break;
    }
    return totals;
  };
}

export function createPurgeSupportUseCase<Trx>(deps: Pick<SupportDeps<Trx>, "repo" | "audit" | "withTransaction" | "clock">) {
  return async function purgeSupport(): Promise<{ threads: number; announcements: number }> {
    const now = deps.clock.now();
    return deps.withTransaction(async (trx) => {
      const removed = await deps.repo.purgeBefore(trx, retentionCutoff(now), new Date(now.getTime() - NOTICE_HISTORY_MS));
      if (removed.threads + removed.announcements > 0) {
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "SYSTEM",
          action: "SUPPORT_DATA_PURGED",
          resourceType: "Support",
          result: "SUCCESS",
          requestId: newId(),
          metadata: { threads: removed.threads, announcements: removed.announcements },
        });
      }
      return removed;
    });
  };
}
