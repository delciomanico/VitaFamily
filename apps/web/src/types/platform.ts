/** Administração da plataforma (ADR-040; openapi.yaml, tags Admin e Support). */
export type AdminRole = 'SUPER_ADMIN' | 'SUPPORT' | 'MODERATOR'
export type AdminPermission = 'users' | 'support' | 'broadcast' | 'clinics' | 'professionals' | 'moderation' | 'admins' | 'settings' | 'backups'

export interface AdminMe {
  userId: string
  email: string
  name: string
  role: AdminRole
  permissions: AdminPermission[]
}

export interface AdminAccount {
  userId: string
  email: string
  name: string
  role: AdminRole
  status: string
  createdAt: string
}

export type ServiceKey =
  | 'family_signup'
  | 'professional_signup'
  | 'marketplace_search'
  | 'marketplace_booking'
  | 'professional_messaging'
  | 'record_sharing'
  | 'document_upload'
  | 'ai_assistant'
  | 'support_chat'

export interface ServiceState {
  key: ServiceKey
  enabled: boolean
  message: string | null
}

export interface AdminServiceState extends ServiceState {
  /** Desligado por configuração do servidor: o painel não o liga. */
  serverBlocked: boolean
  updatedAt: string | null
}

export type AiProviderKey = 'GEMINI' | 'CLAUDE' | 'OPENAI'

export interface AiProviderConfig {
  provider: AiProviderKey
  enabled: boolean
  model: string
  fallbackModel: string | null
}

export interface AdminAiSettings {
  serverEnabled: boolean
  providers: AiProviderConfig[]
}

export interface PlatformConfig {
  services: ServiceState[]
  ai: { available: boolean; providers: AiProviderConfig[] }
}

export interface BackupSchedule {
  enabled: boolean
  hourUtc: number
  retentionDays: number
}

export interface BackupRun {
  id: string
  trigger: 'SCHEDULED' | 'MANUAL'
  status: 'REQUESTED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'
  requestedAt: string
  startedAt: string | null
  finishedAt: string | null
  fileName: string | null
  sizeBytes: number | null
  sha256: string | null
  errorCode: string | null
  fileRemovedAt: string | null
}

export interface BackupOverview {
  schedule: BackupSchedule
  agent: { online: boolean; configured: boolean; lastSeenAt: string | null }
  lastSuccessAt: string | null
  overdue: boolean
  runs: BackupRun[]
}

export type SupportSide = 'USER' | 'ADMIN'

export interface SupportThread {
  id: string
  subject: string
  status: 'OPEN' | 'CLOSED'
  openedBy: SupportSide
  unreadCount: number
  lastMessageAt: string
  createdAt: string
}

export interface AdminSupportThread extends SupportThread {
  user: { id: string; email: string; name: string }
}

export interface SupportMessage {
  id: string
  seq: number
  side: SupportSide
  body: string
  createdAt: string
}

export interface SupportMessagePage {
  items: SupportMessage[]
  hasMore: boolean
}

export interface UserInbox {
  unreadSupport: number
  unreadAnnouncements: number
}

export interface UserAnnouncement {
  id: string
  title: string
  body: string
  createdAt: string
  readAt: string | null
}

export type AnnouncementAudience = 'ALL' | 'FAMILY_ADMINS' | 'WITHOUT_FAMILY' | 'SELECTED'

export interface AnnouncementInput {
  title: string
  body: string
  audience: AnnouncementAudience
  userIds?: string[]
  push: boolean
  email: boolean
  clientRequestId: string
}

export interface AdminAnnouncement {
  id: string
  title: string
  body: string
  audience: AnnouncementAudience
  push: boolean
  email: boolean
  createdAt: string
  recipientCount: number
  readCount: number
  pushSent: number
  pushFailed: number
  emailSent: number
  emailFailed: number
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export const SUPPORT_LIMITS = { subjectMin: 3, subjectMax: 120, bodyMax: 2000, titleMax: 120, announcementMax: 1000, openThreads: 3 } as const
