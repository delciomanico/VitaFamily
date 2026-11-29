// Fusão de declaração das tabelas da migração 0048 próprias de `support` (schema.md §16) — só este módulo lhes acede.
import type { ColumnType, Generated } from "kysely";

type Side = "USER" | "ADMIN";
type CreatedAt = ColumnType<Date, Date | undefined, never>;

export interface SupportThreadsTable {
  id: Generated<string>;
  user_id: string;
  subject: string;
  status: ColumnType<"OPEN" | "CLOSED", "OPEN" | "CLOSED" | undefined, "OPEN" | "CLOSED">;
  opened_by: Side;
  last_seq: number;
  last_user_seq: ColumnType<number, number | undefined, number>;
  last_admin_seq: ColumnType<number, number | undefined, number>;
  user_read_seq: ColumnType<number, number | undefined, number>;
  admin_read_seq: ColumnType<number, number | undefined, number>;
  client_message_id: string;
  last_message_at: Date;
  closed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  created_at: CreatedAt;
}

export interface SupportMessagesTable {
  id: Generated<string>;
  thread_id: string;
  seq: number;
  side: Side;
  sender_user_id: string | null;
  body: string;
  client_message_id: string;
  created_at: CreatedAt;
}

export interface AnnouncementsTable {
  id: Generated<string>;
  title: string;
  body: string;
  audience: "ALL" | "FAMILY_ADMINS" | "WITHOUT_FAMILY" | "SELECTED";
  push: boolean;
  email: boolean;
  created_by: string | null;
  client_request_id: string;
  recipient_count: number;
  created_at: CreatedAt;
}

export interface AnnouncementRecipientsTable {
  announcement_id: string;
  user_id: string;
  read_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  created_at: CreatedAt;
}

export interface UserNoticesTable {
  id: Generated<string>;
  user_id: string;
  kind: "ANNOUNCEMENT" | "SUPPORT_MESSAGE";
  ref_id: string;
  channel: "PUSH" | "EMAIL";
  status: ColumnType<"PENDING" | "SENT" | "SKIPPED" | "FAILED", "PENDING" | undefined, "PENDING" | "SENT" | "SKIPPED" | "FAILED">;
  attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: Date;
  sent_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  error_code: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: CreatedAt;
}

declare module "../../../platform/db/index.js" {
  interface Database {
    support_threads: SupportThreadsTable;
    support_messages: SupportMessagesTable;
    announcements: AnnouncementsTable;
    announcement_recipients: AnnouncementRecipientsTable;
    user_notices: UserNoticesTable;
  }
}
