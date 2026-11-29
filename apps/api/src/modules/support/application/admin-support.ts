// Lado da equipa (ADR-040, BR-SUP-01..12): fila de conversas, respostas, fecho e avisos. O guarda de `/admin/*` já exigiu a permissão
// `support`; aqui repete-se `platformAdmin` (segunda barreira) e verifica-se a difusão (`broadcast`, só `SUPER_ADMIN`).
// A auditoria nunca leva texto de mensagens nem de avisos.
import { DomainError, ForbiddenError, NotFoundError, ValidationError } from "../../../platform/errors/index.js";
import { auditContextFields, type AuditAction } from "../../audit/index.js";
import {
  ANNOUNCEMENT_BODY,
  ANNOUNCEMENT_TITLE,
  MAX_SELECTED_RECIPIENTS,
  SUPPORT_LIMITS,
  cleanBody,
  cleanLine,
  needsBroadcastPermission,
  withinLength,
  type Audience,
  type Channel,
  type ThreadStatus,
} from "../domain/support.js";
import type { AdminActor, Announcement, AnnouncementStats, Message, RequestContext, SupportDeps, Thread } from "./ports.js";
import { HOUR_MS, MESSAGES_PAGE, assertWithinHourlyLimit, pageParams, requireBody, requireSubject, toPage, type PageQuery } from "./shared.js";

export interface AdminThreadView extends Thread {
  unreadCount: number;
  user: { id: string; email: string; name: string };
}

export type AnnouncementView = Announcement & AnnouncementStats;

export interface AnnouncementInput {
  title: string;
  body: string;
  audience: Audience;
  userIds?: string[];
  push: boolean;
  email: boolean;
  clientRequestId: string;
}

const NO_STATS: AnnouncementStats = { readCount: 0, pushSent: 0, pushFailed: 0, emailSent: 0, emailFailed: 0 };

function requireAdmin(actor: AdminActor): void {
  if (!actor.platformAdmin) throw new ForbiddenError({ detail: "Sem permissão de administração." });
}

export function createAdminSupportUseCases<Trx>(deps: SupportDeps<Trx>) {
  const record = (trx: Trx, actor: AdminActor, action: AuditAction, resourceType: string, resourceId: string, context: RequestContext, metadata?: Record<string, string | number | boolean>) =>
    deps.audit.record(trx, {
      occurredAt: deps.clock.now(),
      actorType: "PLATFORM_ADMIN",
      actorUserId: actor.userId,
      action,
      resourceType,
      resourceId,
      result: "SUCCESS",
      requestId: context.requestId,
      ...(metadata ? { metadata } : {}),
      ...auditContextFields(context),
    });

  async function find(trx: Trx, threadId: string, forUpdate = false): Promise<Thread> {
    const thread = await deps.repo.findThread(trx, threadId, { forUpdate });
    if (!thread) throw new NotFoundError({ detail: "Conversa não encontrada." });
    return thread;
  }

  async function views(trx: Trx, threads: Thread[]): Promise<AdminThreadView[]> {
    const unread = await deps.repo.countUnread(trx, threads.map((t) => t.id), "ADMIN");
    const briefs = new Map((await deps.users.findBriefs(trx, [...new Set(threads.map((t) => t.userId))])).map((u) => [u.id, u]));
    return threads.map((t) => ({ ...t, unreadCount: unread.get(t.id) ?? 0, user: briefs.get(t.userId) ?? { id: t.userId, email: "", name: "" } }));
  }

  async function view(trx: Trx, thread: Thread): Promise<AdminThreadView> {
    const [result] = await views(trx, [thread]);
    if (!result) throw new NotFoundError({ detail: "Conversa não encontrada." });
    return result;
  }

  /** BR-SUP-06: aviso genérico por push e e-mail, no máximo um por conversa e canal em 15 minutos. */
  async function notifyUser(trx: Trx, userId: string, threadId: string): Promise<void> {
    const at = deps.clock.now();
    const since = new Date(at.getTime() - SUPPORT_LIMITS.noticeCooldownMs);
    const channels: Channel[] = [];
    for (const channel of ["PUSH", "EMAIL"] as const) {
      if (!(await deps.repo.hasNoticeSentSince(trx, { userId, kind: "SUPPORT_MESSAGE", refId: threadId, channel }, since))) channels.push(channel);
    }
    await deps.repo.enqueueNotices(trx, channels.map((channel) => ({ userId, kind: "SUPPORT_MESSAGE" as const, refId: threadId, channel })), at);
  }

  async function setStatus(actor: AdminActor, threadId: string, status: ThreadStatus, context: RequestContext): Promise<AdminThreadView> {
    requireAdmin(actor);
    return deps.withTransaction(async (trx) => {
      const thread = await find(trx, threadId, true);
      if (thread.status !== status) {
        await deps.repo.setThreadStatus(trx, threadId, status, deps.clock.now());
        await record(trx, actor, status === "CLOSED" ? "ADMIN_SUPPORT_THREAD_CLOSE" : "ADMIN_SUPPORT_THREAD_REOPEN", "SupportThread", threadId, context);
      }
      return view(trx, await find(trx, threadId));
    });
  }

  return {
    async listThreads(actor: AdminActor, query: PageQuery & { status?: ThreadStatus; unread?: boolean; userId?: string }) {
      requireAdmin(actor);
      const { limit, cursor } = pageParams(query);
      return deps.withTransaction(async (trx) => {
        const rows = await deps.repo.listThreads(trx, {
          limit: limit + 1,
          ...(cursor ? { cursor } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.unread ? { unreadByAdmin: true } : {}),
          ...(query.userId ? { userId: query.userId } : {}),
        });
        const page = toPage(rows, limit, (t) => ({ at: t.lastMessageAt, id: t.id }));
        return { items: await views(trx, page.items), nextCursor: page.nextCursor };
      });
    },

    async createThread(actor: AdminActor, input: { userId: string; subject: string; body: string; clientMessageId: string }, context: RequestContext): Promise<AdminThreadView> {
      requireAdmin(actor);
      const subject = requireSubject(input.subject);
      const body = requireBody(input.body);
      return deps.withTransaction(async (trx) => {
        await deps.repo.lockActor(trx, input.userId);
        if ((await deps.users.listActiveNonAdminIds(trx, [input.userId])).length === 0) throw new NotFoundError({ detail: "Utilizador não encontrado ou sem conta ativa." });
        const existing = await deps.repo.findThreadByClientId(trx, input.userId, input.clientMessageId);
        if (existing) return view(trx, existing);
        const at = deps.clock.now();
        const thread = await deps.repo.insertThread(trx, { userId: input.userId, subject, openedBy: "ADMIN", clientMessageId: input.clientMessageId, at });
        await deps.repo.appendMessage(trx, thread, { side: "ADMIN", senderUserId: actor.userId, body, clientMessageId: input.clientMessageId, at });
        await notifyUser(trx, input.userId, thread.id);
        await record(trx, actor, "ADMIN_SUPPORT_THREAD_CREATE", "SupportThread", thread.id, context, { userId: input.userId });
        return view(trx, await find(trx, thread.id));
      });
    },

    async getThread(actor: AdminActor, threadId: string): Promise<AdminThreadView> {
      requireAdmin(actor);
      return deps.withTransaction(async (trx) => view(trx, await find(trx, threadId)));
    },

    /** Ler o conteúdo é auditado (só a primeira página: paginar para trás é a mesma leitura). */
    async listMessages(actor: AdminActor, threadId: string, query: { before?: number; limit?: number }, context: RequestContext): Promise<{ items: Message[]; hasMore: boolean }> {
      requireAdmin(actor);
      return deps.withTransaction(async (trx) => {
        await find(trx, threadId);
        if (query.before === undefined) await record(trx, actor, "ADMIN_SUPPORT_THREAD_VIEW", "SupportThread", threadId, context);
        const limit = Math.min(query.limit ?? MESSAGES_PAGE, 100);
        const rows = await deps.repo.listMessages(trx, threadId, { limit: limit + 1, ...(query.before !== undefined ? { before: query.before } : {}) });
        return { items: rows.slice(0, limit).reverse(), hasMore: rows.length > limit };
      });
    },

    async sendMessage(actor: AdminActor, threadId: string, input: { body: string; clientMessageId: string }, context: RequestContext): Promise<Message> {
      requireAdmin(actor);
      const body = requireBody(input.body);
      return deps.withTransaction(async (trx) => {
        const thread = await find(trx, threadId, true);
        const existing = await deps.repo.findMessageByClientId(trx, threadId, input.clientMessageId);
        if (existing?.side === "ADMIN") return existing;
        if (thread.status === "CLOSED") throw new DomainError("CONVERSATION_CLOSED", { detail: "A conversa está fechada. Reabra-a para responder." });
        const message = await deps.repo.appendMessage(trx, thread, { side: "ADMIN", senderUserId: actor.userId, body, clientMessageId: input.clientMessageId, at: deps.clock.now() });
        await notifyUser(trx, thread.userId, threadId);
        await record(trx, actor, "ADMIN_SUPPORT_MESSAGE_SEND", "SupportThread", threadId, context, { seq: message.seq });
        return message;
      });
    },

    async markThreadRead(actor: AdminActor, threadId: string, seq: number): Promise<void> {
      requireAdmin(actor);
      await deps.withTransaction(async (trx) => {
        await find(trx, threadId, true);
        await deps.repo.markThreadRead(trx, threadId, "ADMIN", seq);
      });
    },

    close: (actor: AdminActor, threadId: string, context: RequestContext) => setStatus(actor, threadId, "CLOSED", context),
    reopen: (actor: AdminActor, threadId: string, context: RequestContext) => setStatus(actor, threadId, "OPEN", context),

    async listAnnouncements(actor: AdminActor, query: PageQuery): Promise<{ items: AnnouncementView[]; nextCursor: string | null }> {
      requireAdmin(actor);
      const { limit, cursor } = pageParams(query);
      return deps.withTransaction(async (trx) => {
        // Quem não difunde só vê o que enviou.
        const rows = await deps.repo.listAnnouncements(trx, { limit: limit + 1, ...(cursor ? { cursor } : {}), ...(actor.adminRole === "SUPER_ADMIN" ? {} : { createdBy: actor.userId }) });
        const page = toPage(rows, limit, (a) => ({ at: a.createdAt, id: a.id }));
        const stats = await deps.repo.announcementStats(trx, page.items.map((a) => a.id));
        return { items: page.items.map((a) => ({ ...a, ...(stats.get(a.id) ?? NO_STATS) })), nextCursor: page.nextCursor };
      });
    },

    async createAnnouncement(actor: AdminActor, input: AnnouncementInput, context: RequestContext): Promise<AnnouncementView> {
      requireAdmin(actor);
      if (needsBroadcastPermission(input.audience) && actor.adminRole !== "SUPER_ADMIN") {
        throw new ForbiddenError({ detail: "Só um Super admin envia avisos para grupos ou para todos." });
      }
      const title = cleanLine(input.title);
      const body = cleanBody(input.body);
      if (!withinLength(title, ANNOUNCEMENT_TITLE)) throw new ValidationError([{ field: "title", message: "entre 3 e 120 caracteres" }]);
      if (!withinLength(body, ANNOUNCEMENT_BODY)) throw new ValidationError([{ field: "body", message: "entre 1 e 1000 caracteres" }]);
      const selected = input.audience === "SELECTED" ? [...new Set(input.userIds ?? [])] : undefined;
      if (selected && (selected.length === 0 || selected.length > MAX_SELECTED_RECIPIENTS)) {
        throw new ValidationError([{ field: "userIds", message: "escolha entre 1 e 100 destinatários" }], { detail: "Escolha os destinatários." });
      }
      return deps.withTransaction(async (trx) => {
        await deps.repo.lockActor(trx, actor.userId);
        const existing = await deps.repo.findAnnouncementByRequestId(trx, input.clientRequestId);
        if (existing) {
          if (existing.createdBy !== actor.userId) throw new ValidationError([{ field: "clientRequestId", message: "já utilizado" }]);
          return { ...existing, ...((await deps.repo.announcementStats(trx, [existing.id])).get(existing.id) ?? NO_STATS) };
        }
        const now = deps.clock.now();
        const since = new Date(now.getTime() - HOUR_MS);
        assertWithinHourlyLimit(await deps.repo.countAnnouncementsBySince(trx, actor.userId, since), SUPPORT_LIMITS.announcementsPerAdminPerHour, "Enviou muitos avisos na última hora.");
        const recipients = await resolveAudience(trx, input.audience, selected);
        if (recipients.length === 0) throw new ValidationError([{ field: "audience", message: "sem destinatários" }], { detail: "Não há destinatários com conta ativa." });
        const created = await deps.repo.insertAnnouncement(
          trx,
          { title, body, audience: input.audience, push: input.push, email: input.email, createdBy: actor.userId, recipientCount: recipients.length, createdAt: now, clientRequestId: input.clientRequestId },
          recipients,
        );
        const channels: Channel[] = [...(input.push ? (["PUSH"] as const) : []), ...(input.email ? (["EMAIL"] as const) : [])];
        await deps.repo.enqueueNotices(trx, recipients.flatMap((userId) => channels.map((channel) => ({ userId, kind: "ANNOUNCEMENT" as const, refId: created.id, channel }))), now);
        await record(trx, actor, "ADMIN_ANNOUNCEMENT_SEND", "Announcement", created.id, context, { audience: input.audience, recipients: recipients.length, push: input.push, email: input.email });
        return { ...created, ...NO_STATS };
      });
    },
  };

  async function resolveAudience(trx: Trx, audience: Audience, selected: string[] | undefined): Promise<string[]> {
    if (audience === "SELECTED") return deps.users.listActiveNonAdminIds(trx, selected);
    const active = await deps.users.listActiveNonAdminIds(trx);
    if (audience === "ALL") return active;
    const withFamily = new Set(await deps.families.listUserIdsByMembership(trx, audience === "FAMILY_ADMINS" ? "FAMILY_ADMIN" : undefined));
    return active.filter((id) => (audience === "FAMILY_ADMINS" ? withFamily.has(id) : !withFamily.has(id)));
  }
}

export type AdminSupportUseCases = ReturnType<typeof createAdminSupportUseCases>;
