// Portas do módulo `support`: persistência própria (infrastructure) e o que vem de outros módulos, ligado em `main` (modules.md §2).
import type { Clock } from "../../../platform/clock/index.js";
import type { KeysetCursor } from "../../../platform/page/index.js";
import type { AuditEvent } from "../../audit/index.js";
import type { Audience, Channel, NoticeKind, Side, ThreadStatus } from "../domain/support.js";

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export interface UserActor {
  userId: string;
}

export interface AdminActor {
  userId: string;
  platformAdmin: boolean;
  adminRole?: string;
}

export interface Thread {
  id: string;
  userId: string;
  subject: string;
  status: ThreadStatus;
  openedBy: Side;
  lastSeq: number;
  lastUserSeq: number;
  lastAdminSeq: number;
  userReadSeq: number;
  adminReadSeq: number;
  lastMessageAt: Date;
  closedAt: Date | null;
  createdAt: Date;
}

export interface Message {
  id: string;
  threadId: string;
  seq: number;
  side: Side;
  body: string;
  createdAt: Date;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: Audience;
  push: boolean;
  email: boolean;
  createdBy: string | null;
  recipientCount: number;
  createdAt: Date;
}

export interface AnnouncementStats {
  readCount: number;
  pushSent: number;
  pushFailed: number;
  emailSent: number;
  emailFailed: number;
}

export interface ReceivedAnnouncement {
  id: string;
  title: string;
  body: string;
  createdAt: Date;
  readAt: Date | null;
}

export interface Notice {
  id: string;
  userId: string;
  kind: NoticeKind;
  refId: string;
  channel: Channel;
  attempts: number;
}

export interface ThreadFilter {
  userId?: string;
  status?: ThreadStatus;
  unreadByAdmin?: boolean;
  limit: number;
  cursor?: KeysetCursor;
}

export interface SupportRepository<Trx> {
  /** Serializa as escritas de um mesmo ator até ao fim da transação (limites e idempotência sem corridas). */
  lockActor(trx: Trx, actorId: string): Promise<void>;

  findThreadByClientId(trx: Trx, userId: string, clientMessageId: string): Promise<Thread | null>;
  countOpenThreadsOpenedByUser(trx: Trx, userId: string): Promise<number>;
  insertThread(trx: Trx, input: { userId: string; subject: string; openedBy: Side; clientMessageId: string; at: Date }): Promise<Thread>;
  findThread(trx: Trx, id: string, options?: { forUpdate?: boolean }): Promise<Thread | null>;
  listThreads(trx: Trx, filter: ThreadFilter): Promise<Thread[]>;
  /** Mensagens do outro lado ainda por ler, por conversa. */
  countUnread(trx: Trx, threadIds: string[], reader: Side): Promise<Map<string, number>>;
  countThreadsUnreadByUser(trx: Trx, userId: string): Promise<number>;
  setThreadStatus(trx: Trx, id: string, status: ThreadStatus, at: Date): Promise<void>;
  /** Avança (nunca recua) o marcador de leitura, limitado à última mensagem. */
  markThreadRead(trx: Trx, id: string, reader: Side, seq: number): Promise<void>;

  findMessageByClientId(trx: Trx, threadId: string, clientMessageId: string): Promise<Message | null>;
  /** Grava a mensagem e atualiza a conversa (sequências, carimbo e leitura de quem escreve). Exige a conversa bloqueada. */
  appendMessage(trx: Trx, thread: Thread, input: { side: Side; senderUserId: string; body: string; clientMessageId: string; at: Date }): Promise<Message>;
  listMessages(trx: Trx, threadId: string, options: { before?: number; limit: number }): Promise<Message[]>;
  countUserMessagesSince(trx: Trx, userId: string, since: Date): Promise<number>;

  findAnnouncementByRequestId(trx: Trx, clientRequestId: string): Promise<Announcement | null>;
  countAnnouncementsBySince(trx: Trx, adminUserId: string, since: Date): Promise<number>;
  insertAnnouncement(trx: Trx, input: Omit<Announcement, "id"> & { clientRequestId: string }, recipientIds: string[]): Promise<Announcement>;
  findAnnouncement(trx: Trx, id: string): Promise<Announcement | null>;
  listAnnouncements(trx: Trx, filter: { createdBy?: string; limit: number; cursor?: KeysetCursor }): Promise<Announcement[]>;
  announcementStats(trx: Trx, ids: string[]): Promise<Map<string, AnnouncementStats>>;
  listReceived(trx: Trx, userId: string, options: { limit: number; cursor?: KeysetCursor }): Promise<ReceivedAnnouncement[]>;
  findReceipt(trx: Trx, announcementId: string, userId: string): Promise<{ readAt: Date | null } | null>;
  markAnnouncementRead(trx: Trx, announcementId: string, userId: string, at: Date): Promise<void>;
  countUnreadAnnouncements(trx: Trx, userId: string): Promise<number>;

  /** Ignora pares que já tenham uma notificação pendente. */
  enqueueNotices(trx: Trx, notices: { userId: string; kind: NoticeKind; refId: string; channel: Channel }[], at: Date): Promise<void>;
  hasNoticeSentSince(trx: Trx, input: { userId: string; kind: NoticeKind; refId: string; channel: Channel }, since: Date): Promise<boolean>;
  /** Reserva as pendentes vencidas (`SKIP LOCKED`) adiando-as até `leaseUntil`, para que outra execução não as envie em duplicado. */
  claimDueNotices(trx: Trx, now: Date, leaseUntil: Date, limit: number): Promise<Notice[]>;
  finishNotice(trx: Trx, id: string, outcome: { status: "PENDING" | "SENT" | "SKIPPED" | "FAILED"; attempts: number; at: Date; nextAttemptAt?: Date; errorCode?: string }): Promise<void>;

  purgeBefore(trx: Trx, cutoff: Date, noticeCutoff: Date): Promise<{ threads: number; announcements: number }>;
}

export interface UsersDirectory<Trx> {
  findBriefs(trx: Trx, ids: string[]): Promise<{ id: string; email: string; name: string }[]>;
  /** Contas `ACTIVE` que não são administradores (BR-SUP-11); `onlyIds` filtra uma escolha. */
  listActiveNonAdminIds(trx: Trx, onlyIds?: string[]): Promise<string[]>;
}

export interface FamilyAudience<Trx> {
  listUserIdsByMembership(trx: Trx, role?: "FAMILY_ADMIN" | "FAMILY_MEMBER"): Promise<string[]>;
}

export interface NoticeContent {
  title: string;
  body: string;
  /** Caminho relativo da app a abrir. */
  url: string;
}

export type DeliveryOutcome = { status: "SENT" } | { status: "SKIPPED"; reason: string } | { status: "FAILED"; errorCode: string };

/** Envio por canal respeitando as preferências do utilizador (implementado por `notifications`). */
export interface NoticeSender {
  deliver(userId: string, channel: Channel, content: NoticeContent): Promise<DeliveryOutcome>;
}

export interface SupportDeps<Trx> {
  repo: SupportRepository<Trx>;
  users: UsersDirectory<Trx>;
  families: FamilyAudience<Trx>;
  audit: { record: (trx: Trx, event: AuditEvent) => Promise<void> };
  withTransaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T>;
  clock: Clock;
}
