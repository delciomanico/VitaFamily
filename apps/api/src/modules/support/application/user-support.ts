// Lado do utilizador (ADR-040, BR-SUP-02..08): as suas conversas de suporte, avisos recebidos e contadores. Cada recurso é sempre
// procurado pelo próprio `userId`: o de outra pessoa não existe (`404`).
import { DomainError, NotFoundError } from "../../../platform/errors/index.js";
import { SUPPORT_LIMITS } from "../domain/support.js";
import type { Message, SupportDeps, Thread, UserActor } from "./ports.js";
import { HOUR_MS, MESSAGES_PAGE, assertWithinHourlyLimit, pageParams, requireBody, requireSubject, toPage, type PageQuery } from "./shared.js";

export interface ThreadView extends Thread {
  unreadCount: number;
}

export function createUserSupportUseCases<Trx>(deps: SupportDeps<Trx>) {
  async function own(trx: Trx, actor: UserActor, threadId: string, forUpdate = false): Promise<Thread> {
    const thread = await deps.repo.findThread(trx, threadId, { forUpdate });
    if (thread?.userId !== actor.userId) throw new NotFoundError({ detail: "Conversa não encontrada." });
    return thread;
  }

  async function view(trx: Trx, thread: Thread): Promise<ThreadView> {
    const unread = await deps.repo.countUnread(trx, [thread.id], "USER");
    return { ...thread, unreadCount: unread.get(thread.id) ?? 0 };
  }

  async function assertMessageRate(trx: Trx, userId: string): Promise<void> {
    const since = new Date(deps.clock.now().getTime() - HOUR_MS);
    assertWithinHourlyLimit(await deps.repo.countUserMessagesSince(trx, userId, since), SUPPORT_LIMITS.userMessagesPerHour, "Enviou muitas mensagens. Tente mais tarde.");
  }

  return {
    async inbox(actor: UserActor) {
      return deps.withTransaction(async (trx) => ({
        unreadSupport: await deps.repo.countThreadsUnreadByUser(trx, actor.userId),
        unreadAnnouncements: await deps.repo.countUnreadAnnouncements(trx, actor.userId),
      }));
    },

    async listThreads(actor: UserActor, query: PageQuery) {
      const { limit, cursor } = pageParams(query);
      return deps.withTransaction(async (trx) => {
        const rows = await deps.repo.listThreads(trx, { userId: actor.userId, limit: limit + 1, ...(cursor ? { cursor } : {}) });
        const page = toPage(rows, limit, (t) => ({ at: t.lastMessageAt, id: t.id }));
        const unread = await deps.repo.countUnread(trx, page.items.map((t) => t.id), "USER");
        return { items: page.items.map((t): ThreadView => ({ ...t, unreadCount: unread.get(t.id) ?? 0 })), nextCursor: page.nextCursor };
      });
    },

    async createThread(actor: UserActor, input: { subject: string; body: string; clientMessageId: string }): Promise<ThreadView> {
      const subject = requireSubject(input.subject);
      const body = requireBody(input.body);
      return deps.withTransaction(async (trx) => {
        await deps.repo.lockActor(trx, actor.userId);
        const existing = await deps.repo.findThreadByClientId(trx, actor.userId, input.clientMessageId);
        if (existing) return view(trx, existing);
        if ((await deps.repo.countOpenThreadsOpenedByUser(trx, actor.userId)) >= SUPPORT_LIMITS.openThreadsPerUser) {
          throw new DomainError("LIMIT_EXCEEDED", { detail: "Já tem 3 pedidos em aberto. Continue numa dessas conversas." });
        }
        await assertMessageRate(trx, actor.userId);
        const at = deps.clock.now();
        const thread = await deps.repo.insertThread(trx, { userId: actor.userId, subject, openedBy: "USER", clientMessageId: input.clientMessageId, at });
        await deps.repo.appendMessage(trx, thread, { side: "USER", senderUserId: actor.userId, body, clientMessageId: input.clientMessageId, at });
        return view(trx, await own(trx, actor, thread.id));
      });
    },

    async getThread(actor: UserActor, threadId: string): Promise<ThreadView> {
      return deps.withTransaction(async (trx) => view(trx, await own(trx, actor, threadId)));
    },

    async listMessages(actor: UserActor, threadId: string, query: { before?: number; limit?: number }): Promise<{ items: Message[]; hasMore: boolean }> {
      return deps.withTransaction(async (trx) => {
        await own(trx, actor, threadId);
        const limit = Math.min(query.limit ?? MESSAGES_PAGE, 100);
        const rows = await deps.repo.listMessages(trx, threadId, { limit: limit + 1, ...(query.before !== undefined ? { before: query.before } : {}) });
        // Vêm das mais recentes para trás; devolvem-se por ordem crescente.
        return { items: rows.slice(0, limit).reverse(), hasMore: rows.length > limit };
      });
    },

    async sendMessage(actor: UserActor, threadId: string, input: { body: string; clientMessageId: string }): Promise<Message> {
      const body = requireBody(input.body);
      return deps.withTransaction(async (trx) => {
        await deps.repo.lockActor(trx, actor.userId);
        const thread = await own(trx, actor, threadId, true);
        const existing = await deps.repo.findMessageByClientId(trx, threadId, input.clientMessageId);
        if (existing?.side === "USER") return existing;
        if (thread.status === "CLOSED") throw new DomainError("CONVERSATION_CLOSED", { detail: "Esta conversa está fechada. Abra um novo pedido." });
        await assertMessageRate(trx, actor.userId);
        return deps.repo.appendMessage(trx, thread, { side: "USER", senderUserId: actor.userId, body, clientMessageId: input.clientMessageId, at: deps.clock.now() });
      });
    },

    async markThreadRead(actor: UserActor, threadId: string, seq: number): Promise<void> {
      await deps.withTransaction(async (trx) => {
        await own(trx, actor, threadId, true);
        await deps.repo.markThreadRead(trx, threadId, "USER", seq);
      });
    },

    async listAnnouncements(actor: UserActor, query: PageQuery) {
      const { limit, cursor } = pageParams(query);
      return deps.withTransaction(async (trx) => {
        const rows = await deps.repo.listReceived(trx, actor.userId, { limit: limit + 1, ...(cursor ? { cursor } : {}) });
        return toPage(rows, limit, (a) => ({ at: a.createdAt, id: a.id }));
      });
    },

    async markAnnouncementRead(actor: UserActor, announcementId: string): Promise<void> {
      await deps.withTransaction(async (trx) => {
        if (!(await deps.repo.findReceipt(trx, announcementId, actor.userId))) throw new NotFoundError({ detail: "Aviso não encontrado." });
        await deps.repo.markAnnouncementRead(trx, announcementId, actor.userId, deps.clock.now());
      });
    },
  };
}

export type UserSupportUseCases = ReturnType<typeof createUserSupportUseCases>;
