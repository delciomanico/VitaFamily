-- ADR-040 (schema.md §16): administração da plataforma — papéis de administrador, definições (serviços e modelos de IA), suporte e avisos,
-- e backups geridos no painel. Só estrutura nova e um backfill (administradores existentes passam a SUPER_ADMIN). Retrocompatível.

-- 1) Papéis de administrador.
CREATE TYPE admin_role AS ENUM ('SUPER_ADMIN', 'SUPPORT', 'MODERATOR');
ALTER TABLE users ADD COLUMN admin_role admin_role;
UPDATE users SET admin_role = 'SUPER_ADMIN' WHERE platform_role = 'PLATFORM_ADMIN';
ALTER TABLE users ADD CONSTRAINT users_admin_role_check CHECK (admin_role IS NULL OR platform_role = 'PLATFORM_ADMIN');
CREATE INDEX users_admin_idx ON users (id) WHERE platform_role = 'PLATFORM_ADMIN';

-- 2) Definições da plataforma (sem linha = valor por omissão).
CREATE TABLE platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_settings_key_check CHECK (char_length(key) BETWEEN 1 AND 80)
);

-- 3) Suporte e avisos (módulo `support`). Texto livre entre o utilizador e a equipa.
CREATE TYPE support_thread_status AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE support_side AS ENUM ('USER', 'ADMIN');
CREATE TYPE announcement_audience AS ENUM ('ALL', 'FAMILY_ADMINS', 'WITHOUT_FAMILY', 'SELECTED');
CREATE TYPE notice_kind AS ENUM ('ANNOUNCEMENT', 'SUPPORT_MESSAGE');
CREATE TYPE notice_status AS ENUM ('PENDING', 'SENT', 'SKIPPED', 'FAILED');

CREATE TABLE support_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  subject text NOT NULL,
  status support_thread_status NOT NULL DEFAULT 'OPEN',
  opened_by support_side NOT NULL,
  last_seq int NOT NULL,
  last_user_seq int NOT NULL DEFAULT 0,
  last_admin_seq int NOT NULL DEFAULT 0,
  user_read_seq int NOT NULL DEFAULT 0,
  admin_read_seq int NOT NULL DEFAULT 0,
  client_message_id uuid NOT NULL,
  last_message_at timestamptz NOT NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_threads_subject_check CHECK (char_length(subject) BETWEEN 3 AND 120),
  CONSTRAINT support_threads_closed_check CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL)),
  CONSTRAINT support_threads_seq_check CHECK (last_seq >= 1 AND last_user_seq BETWEEN 0 AND last_seq AND last_admin_seq BETWEEN 0 AND last_seq),
  CONSTRAINT support_threads_read_check CHECK (user_read_seq BETWEEN 0 AND last_seq AND admin_read_seq BETWEEN 0 AND last_seq),
  CONSTRAINT support_threads_client_uq UNIQUE (user_id, client_message_id)
);
CREATE INDEX support_threads_user_idx ON support_threads (user_id, last_message_at DESC, id DESC);
CREATE INDEX support_threads_queue_idx ON support_threads (last_message_at DESC, id DESC);

CREATE TABLE support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES support_threads (id) ON DELETE CASCADE,
  seq int NOT NULL,
  side support_side NOT NULL,
  sender_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  body text NOT NULL,
  client_message_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_messages_body_check CHECK (char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT support_messages_seq_uq UNIQUE (thread_id, seq),
  CONSTRAINT support_messages_client_uq UNIQUE (thread_id, client_message_id)
);
CREATE INDEX support_messages_sender_idx ON support_messages (sender_user_id, created_at);

CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  audience announcement_audience NOT NULL,
  push boolean NOT NULL,
  email boolean NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  client_request_id uuid NOT NULL UNIQUE,
  recipient_count int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcements_title_check CHECK (char_length(title) BETWEEN 3 AND 120),
  CONSTRAINT announcements_body_check CHECK (char_length(body) BETWEEN 1 AND 1000)
);
CREATE INDEX announcements_created_idx ON announcements (created_at DESC, id DESC);

CREATE TABLE announcement_recipients (
  announcement_id uuid NOT NULL REFERENCES announcements (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, user_id)
);
CREATE INDEX announcement_recipients_user_idx ON announcement_recipients (user_id, created_at DESC, announcement_id DESC);

-- Outbox de push/e-mail (job `support.deliver-notices`). `ref_id` = aviso ou conversa (sem FK: duas origens).
CREATE TABLE user_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind notice_kind NOT NULL,
  ref_id uuid NOT NULL,
  channel channel NOT NULL,
  status notice_status NOT NULL DEFAULT 'PENDING',
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL,
  sent_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_notices_pending_uq ON user_notices (kind, ref_id, user_id, channel) WHERE status = 'PENDING';
CREATE INDEX user_notices_due_idx ON user_notices (next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX user_notices_ref_idx ON user_notices (kind, ref_id, user_id);

-- 4) Backups (módulo `backups`). Quem executa é o serviço `backup` (deploy/backup/agent.sh), por SQL.
CREATE TYPE backup_trigger AS ENUM ('SCHEDULED', 'MANUAL');
CREATE TYPE backup_status AS ENUM ('REQUESTED', 'RUNNING', 'SUCCEEDED', 'FAILED');

CREATE TABLE backup_settings (
  id boolean PRIMARY KEY DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  hour_utc int NOT NULL DEFAULT 2,
  retention_days int NOT NULL DEFAULT 30,
  agent_seen_at timestamptz,
  agent_configured boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT backup_settings_single_check CHECK (id),
  CONSTRAINT backup_settings_hour_check CHECK (hour_utc BETWEEN 0 AND 23),
  CONSTRAINT backup_settings_retention_check CHECK (retention_days BETWEEN 7 AND 30)
);
INSERT INTO backup_settings (id) VALUES (true);

CREATE TABLE backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger backup_trigger NOT NULL,
  status backup_status NOT NULL DEFAULT 'REQUESTED',
  requested_by uuid REFERENCES users (id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  file_name text,
  size_bytes bigint,
  sha256 text,
  error_code text,
  file_removed_at timestamptz,
  CONSTRAINT backup_runs_success_check CHECK (status <> 'SUCCEEDED' OR (file_name IS NOT NULL AND size_bytes IS NOT NULL AND finished_at IS NOT NULL))
);
-- Um backup ativo de cada vez (BR-ADM-31).
CREATE UNIQUE INDEX backup_runs_active_uq ON backup_runs ((true)) WHERE status IN ('REQUESTED', 'RUNNING');
CREATE INDEX backup_runs_requested_idx ON backup_runs (requested_at DESC, id DESC);
