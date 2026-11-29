import { sql, type Kysely, type Selectable } from "kysely";
import type { Database } from "../../../platform/db/index.js";
import type { Announcement, AnnouncementStats, Message, Notice, SupportRepository, Thread } from "../application/ports.js";
import type { AnnouncementsTable, SupportMessagesTable, SupportThreadsTable } from "./schema.js";

type Db = Kysely<Database>;
const INSERT_CHUNK = 1000;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += INSERT_CHUNK) out.push(items.slice(i, i + INSERT_CHUNK));
  return out;
}

const toThread = (r: Selectable<SupportThreadsTable>): Thread => ({
  id: r.id,
  userId: r.user_id,
  subject: r.subject,
  status: r.status,
  openedBy: r.opened_by,
  lastSeq: r.last_seq,
  lastUserSeq: r.last_user_seq,
  lastAdminSeq: r.last_admin_seq,
  userReadSeq: r.user_read_seq,
  adminReadSeq: r.admin_read_seq,
  lastMessageAt: r.last_message_at,
  closedAt: r.closed_at,
  createdAt: r.created_at,
});

const toMessage = (r: Selectable<SupportMessagesTable>): Message => ({ id: r.id, threadId: r.thread_id, seq: r.seq, side: r.side, body: r.body, createdAt: r.created_at });

const toAnnouncement = (r: Selectable<AnnouncementsTable>): Announcement => ({
  id: r.id,
  title: r.title,
  body: r.body,
  audience: r.audience,
  push: r.push,
  email: r.email,
  createdBy: r.created_by,
  recipientCount: r.recipient_count,
  createdAt: r.created_at,
});

export class KyselySupportRepository implements SupportRepository<Db> {
  async lockActor(trx: Db, actorId: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`support:${actorId}`}, 0))`.execute(trx);
  }

  async findThreadByClientId(trx: Db, userId: string, clientMessageId: string) {
    const row = await trx.selectFrom("support_threads").selectAll().where("user_id", "=", userId).where("client_message_id", "=", clientMessageId).executeTakeFirst();
    return row ? toThread(row) : null;
  }

  async countOpenThreadsOpenedByUser(trx: Db, userId: string) {
    const row = await trx
      .selectFrom("support_threads")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", userId)
      .where("opened_by", "=", "USER")
      .where("status", "=", "OPEN")
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async insertThread(trx: Db, input: { userId: string; subject: string; openedBy: "USER" | "ADMIN"; clientMessageId: string; at: Date }) {
    // `last_seq = 1` já conta com a primeira mensagem, gravada na mesma transação por `appendMessage`.
    const row = await trx
      .insertInto("support_threads")
      .values({ user_id: input.userId, subject: input.subject, opened_by: input.openedBy, client_message_id: input.clientMessageId, last_seq: 1, last_message_at: input.at, created_at: input.at })
      .returningAll()
      .executeTakeFirstOrThrow();
    return toThread(row);
  }

  async findThread(trx: Db, id: string, options: { forUpdate?: boolean } = {}) {
    let query = trx.selectFrom("support_threads").selectAll().where("id", "=", id);
    if (options.forUpdate) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    return row ? toThread(row) : null;
  }

  async listThreads(trx: Db, filter: Parameters<SupportRepository<Db>["listThreads"]>[1]) {
    let query = trx.selectFrom("support_threads").selectAll();
    if (filter.userId) query = query.where("user_id", "=", filter.userId);
    if (filter.status) query = query.where("status", "=", filter.status);
    if (filter.unreadByAdmin) query = query.whereRef("last_user_seq", ">", "admin_read_seq");
    if (filter.cursor) {
      const at = new Date(filter.cursor.createdAt);
      const id = filter.cursor.id;
      query = query.where((eb) => eb.or([eb("last_message_at", "<", at), eb.and([eb("last_message_at", "=", at), eb("id", "<", id)])]));
    }
    return (await query.orderBy("last_message_at", "desc").orderBy("id", "desc").limit(filter.limit).execute()).map(toThread);
  }

  async countUnread(trx: Db, threadIds: string[], reader: "USER" | "ADMIN") {
    if (threadIds.length === 0) return new Map<string, number>();
    const readColumn = reader === "USER" ? "t.user_read_seq" : "t.admin_read_seq";
    const rows = await trx
      .selectFrom("support_messages as m")
      .innerJoin("support_threads as t", "t.id", "m.thread_id")
      .select(["m.thread_id", (eb) => eb.fn.countAll<string>().as("n")])
      .where("m.thread_id", "in", threadIds)
      .where("m.side", "=", reader === "USER" ? "ADMIN" : "USER")
      .whereRef("m.seq", ">", readColumn)
      .groupBy("m.thread_id")
      .execute();
    return new Map(rows.map((r) => [r.thread_id, Number(r.n)]));
  }

  async countThreadsUnreadByUser(trx: Db, userId: string) {
    const row = await trx
      .selectFrom("support_threads")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", userId)
      .whereRef("last_admin_seq", ">", "user_read_seq")
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async setThreadStatus(trx: Db, id: string, status: "OPEN" | "CLOSED", at: Date) {
    await trx.updateTable("support_threads").set({ status, closed_at: status === "CLOSED" ? at : null }).where("id", "=", id).execute();
  }

  async markThreadRead(trx: Db, id: string, reader: "USER" | "ADMIN", seq: number) {
    const column = reader === "USER" ? "user_read_seq" : "admin_read_seq";
    await trx
      .updateTable("support_threads")
      .set({ [column]: sql<number>`greatest(${sql.ref(column)}, least(${seq}::int, last_seq))` })
      .where("id", "=", id)
      .execute();
  }

  async findMessageByClientId(trx: Db, threadId: string, clientMessageId: string) {
    const row = await trx.selectFrom("support_messages").selectAll().where("thread_id", "=", threadId).where("client_message_id", "=", clientMessageId).executeTakeFirst();
    return row ? toMessage(row) : null;
  }

  async appendMessage(trx: Db, thread: Thread, input: { side: "USER" | "ADMIN"; senderUserId: string; body: string; clientMessageId: string; at: Date }) {
    // Conversa acabada de criar: `lastSeq = 1` ainda sem mensagens.
    const isFirst = thread.lastUserSeq === 0 && thread.lastAdminSeq === 0;
    const seq = isFirst ? 1 : thread.lastSeq + 1;
    const row = await trx
      .insertInto("support_messages")
      .values({ thread_id: thread.id, seq, side: input.side, sender_user_id: input.senderUserId, body: input.body, client_message_id: input.clientMessageId, created_at: input.at })
      .returningAll()
      .executeTakeFirstOrThrow();
    await trx
      .updateTable("support_threads")
      .set({
        last_seq: seq,
        last_message_at: input.at,
        ...(input.side === "USER" ? { last_user_seq: seq, user_read_seq: seq } : { last_admin_seq: seq, admin_read_seq: seq }),
      })
      .where("id", "=", thread.id)
      .execute();
    return toMessage(row);
  }

  async listMessages(trx: Db, threadId: string, options: { before?: number; limit: number }) {
    let query = trx.selectFrom("support_messages").selectAll().where("thread_id", "=", threadId);
    if (options.before !== undefined) query = query.where("seq", "<", options.before);
    return (await query.orderBy("seq", "desc").limit(options.limit).execute()).map(toMessage);
  }

  async countUserMessagesSince(trx: Db, userId: string, since: Date) {
    const row = await trx
      .selectFrom("support_messages")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("sender_user_id", "=", userId)
      .where("side", "=", "USER")
      .where("created_at", ">", since)
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async findAnnouncementByRequestId(trx: Db, clientRequestId: string) {
    const row = await trx.selectFrom("announcements").selectAll().where("client_request_id", "=", clientRequestId).executeTakeFirst();
    return row ? toAnnouncement(row) : null;
  }

  async countAnnouncementsBySince(trx: Db, adminUserId: string, since: Date) {
    const row = await trx
      .selectFrom("announcements")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("created_by", "=", adminUserId)
      .where("created_at", ">", since)
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async insertAnnouncement(trx: Db, input: Omit<Announcement, "id"> & { clientRequestId: string }, recipientIds: string[]) {
    const row = await trx
      .insertInto("announcements")
      .values({
        title: input.title,
        body: input.body,
        audience: input.audience,
        push: input.push,
        email: input.email,
        created_by: input.createdBy,
        client_request_id: input.clientRequestId,
        recipient_count: input.recipientCount,
        created_at: input.createdAt,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    for (const part of chunks(recipientIds)) {
      await trx
        .insertInto("announcement_recipients")
        .values(part.map((userId) => ({ announcement_id: row.id, user_id: userId, created_at: input.createdAt })))
        .execute();
    }
    return toAnnouncement(row);
  }

  async findAnnouncement(trx: Db, id: string) {
    const row = await trx.selectFrom("announcements").selectAll().where("id", "=", id).executeTakeFirst();
    return row ? toAnnouncement(row) : null;
  }

  async listAnnouncements(trx: Db, filter: Parameters<SupportRepository<Db>["listAnnouncements"]>[1]) {
    let query = trx.selectFrom("announcements").selectAll();
    if (filter.createdBy) query = query.where("created_by", "=", filter.createdBy);
    if (filter.cursor) {
      const at = new Date(filter.cursor.createdAt);
      const id = filter.cursor.id;
      query = query.where((eb) => eb.or([eb("created_at", "<", at), eb.and([eb("created_at", "=", at), eb("id", "<", id)])]));
    }
    return (await query.orderBy("created_at", "desc").orderBy("id", "desc").limit(filter.limit).execute()).map(toAnnouncement);
  }

  async announcementStats(trx: Db, ids: string[]) {
    const stats = new Map<string, AnnouncementStats>(ids.map((id) => [id, { readCount: 0, pushSent: 0, pushFailed: 0, emailSent: 0, emailFailed: 0 }]));
    if (ids.length === 0) return stats;
    const reads = await trx
      .selectFrom("announcement_recipients")
      .select(["announcement_id", (eb) => eb.fn.count<string>("read_at").as("n")])
      .where("announcement_id", "in", ids)
      .groupBy("announcement_id")
      .execute();
    for (const r of reads) {
      const entry = stats.get(r.announcement_id);
      if (entry) entry.readCount = Number(r.n);
    }
    const notices = await trx
      .selectFrom("user_notices")
      .select(["ref_id", "channel", "status", (eb) => eb.fn.countAll<string>().as("n")])
      .where("kind", "=", "ANNOUNCEMENT")
      .where("ref_id", "in", ids)
      .where("status", "in", ["SENT", "FAILED"])
      .groupBy(["ref_id", "channel", "status"])
      .execute();
    for (const r of notices) {
      const entry = stats.get(r.ref_id);
      if (!entry) continue;
      const key = `${r.channel === "PUSH" ? "push" : "email"}${r.status === "SENT" ? "Sent" : "Failed"}` as const;
      entry[key] = Number(r.n);
    }
    return stats;
  }

  async listReceived(trx: Db, userId: string, options: Parameters<SupportRepository<Db>["listReceived"]>[2]) {
    let query = trx
      .selectFrom("announcement_recipients as r")
      .innerJoin("announcements as a", "a.id", "r.announcement_id")
      .select(["a.id", "a.title", "a.body", "r.created_at", "r.read_at"])
      .where("r.user_id", "=", userId);
    if (options.cursor) {
      const at = new Date(options.cursor.createdAt);
      const id = options.cursor.id;
      query = query.where((eb) => eb.or([eb("r.created_at", "<", at), eb.and([eb("r.created_at", "=", at), eb("a.id", "<", id)])]));
    }
    const rows = await query.orderBy("r.created_at", "desc").orderBy("a.id", "desc").limit(options.limit).execute();
    return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, createdAt: r.created_at, readAt: r.read_at }));
  }

  async findReceipt(trx: Db, announcementId: string, userId: string) {
    const row = await trx.selectFrom("announcement_recipients").select("read_at").where("announcement_id", "=", announcementId).where("user_id", "=", userId).executeTakeFirst();
    return row ? { readAt: row.read_at } : null;
  }

  async markAnnouncementRead(trx: Db, announcementId: string, userId: string, at: Date) {
    await trx.updateTable("announcement_recipients").set({ read_at: at }).where("announcement_id", "=", announcementId).where("user_id", "=", userId).where("read_at", "is", null).execute();
  }

  async countUnreadAnnouncements(trx: Db, userId: string) {
    const row = await trx
      .selectFrom("announcement_recipients")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", userId)
      .where("read_at", "is", null)
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  async enqueueNotices(trx: Db, notices: Parameters<SupportRepository<Db>["enqueueNotices"]>[1], at: Date) {
    for (const part of chunks(notices)) {
      await trx
        .insertInto("user_notices")
        .values(part.map((n) => ({ user_id: n.userId, kind: n.kind, ref_id: n.refId, channel: n.channel, next_attempt_at: at, created_at: at })))
        // Índice único parcial das pendentes: uma segunda notificação igual é ignorada.
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }

  async hasNoticeSentSince(trx: Db, input: Parameters<SupportRepository<Db>["hasNoticeSentSince"]>[1], since: Date) {
    const row = await trx
      .selectFrom("user_notices")
      .select("id")
      .where("user_id", "=", input.userId)
      .where("kind", "=", input.kind)
      .where("ref_id", "=", input.refId)
      .where("channel", "=", input.channel)
      .where("status", "=", "SENT")
      .where("sent_at", ">", since)
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async claimDueNotices(trx: Db, now: Date, leaseUntil: Date, limit: number): Promise<Notice[]> {
    const rows = await trx
      .updateTable("user_notices")
      .set({ next_attempt_at: leaseUntil })
      .where("id", "in", (eb) =>
        eb.selectFrom("user_notices").select("id").where("status", "=", "PENDING").where("next_attempt_at", "<=", now).orderBy("next_attempt_at").limit(limit).forUpdate().skipLocked(),
      )
      .returning(["id", "user_id", "kind", "ref_id", "channel", "attempts"])
      .execute();
    return rows.map((r) => ({ id: r.id, userId: r.user_id, kind: r.kind, refId: r.ref_id, channel: r.channel, attempts: r.attempts }));
  }

  async finishNotice(trx: Db, id: string, outcome: Parameters<SupportRepository<Db>["finishNotice"]>[2]) {
    await trx
      .updateTable("user_notices")
      .set({
        status: outcome.status,
        attempts: outcome.attempts,
        error_code: outcome.errorCode ?? null,
        ...(outcome.nextAttemptAt ? { next_attempt_at: outcome.nextAttemptAt } : {}),
        ...(outcome.status === "SENT" ? { sent_at: outcome.at } : {}),
      })
      .where("id", "=", id)
      .execute();
  }

  async purgeBefore(trx: Db, cutoff: Date, noticeCutoff: Date) {
    const threads = await trx.deleteFrom("support_threads").where("status", "=", "CLOSED").where("closed_at", "<", cutoff).executeTakeFirst();
    const announcements = await trx.deleteFrom("announcements").where("created_at", "<", cutoff).executeTakeFirst();
    // Histórico de entregas: só o necessário para o intervalo entre avisos e as contagens recentes.
    await trx.deleteFrom("user_notices").where("status", "!=", "PENDING").where("kind", "=", "SUPPORT_MESSAGE").where("created_at", "<", noticeCutoff).execute();
    await trx.deleteFrom("user_notices").where("kind", "=", "ANNOUNCEMENT").where("created_at", "<", cutoff).execute();
    return { threads: Number(threads.numDeletedRows), announcements: Number(announcements.numDeletedRows) };
  }
}
