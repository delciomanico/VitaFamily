import { AppError } from '@/lib/errors'
import type {
  AdminAccount,
  AdminAiSettings,
  AdminAnnouncement,
  AdminMe,
  AdminPermission,
  AdminRole,
  AdminServiceState,
  AdminSupportThread,
  AiProviderConfig,
  AnnouncementInput,
  BackupOverview,
  BackupRun,
  BackupSchedule,
  Page,
  PlatformConfig,
  ServiceKey,
  SupportMessage,
  SupportMessagePage,
  SupportSide,
  SupportThread,
  UserAnnouncement,
  UserInbox,
} from '@/types/platform'
import { PASSWORD_MIN_LENGTH } from '@/lib/policy'
import { DEMO_VERIFICATION_CODE } from '../data/users'
import { db, newId } from '../db'
import { respond } from '../respond'

/** Mock de ADR-040. O estado vive preso à «base de dados» de demonstração: `resetDb` também o limpa. */
interface Thread {
  id: string
  userId: string
  subject: string
  status: 'OPEN' | 'CLOSED'
  openedBy: SupportSide
  createdAt: string
  messages: SupportMessage[]
  userReadSeq: number
  adminReadSeq: number
  clientId: string
}

interface Announcement {
  data: AdminAnnouncement
  clientRequestId: string
  recipients: Map<string, string | null>
}

interface State {
  admins: Map<string, AdminRole>
  adminCreatedAt: Map<string, string>
  services: Map<ServiceKey, { enabled: boolean; message: string | null; updatedAt: string }>
  providers: AiProviderConfig[]
  schedule: BackupSchedule
  runs: BackupRun[]
  threads: Thread[]
  announcements: Announcement[]
}

const SERVICE_KEYS: ServiceKey[] = [
  'family_signup',
  'professional_signup',
  'marketplace_search',
  'marketplace_booking',
  'professional_messaging',
  'record_sharing',
  'document_upload',
  'ai_assistant',
  'support_chat',
]

const states = new WeakMap<object, State>()

function state(): State {
  let current = states.get(db)
  if (!current) {
    current = {
      admins: new Map(db.users.filter((u) => u.platformRole === 'PLATFORM_ADMIN').map((u) => [u.id, 'SUPER_ADMIN' as AdminRole])),
      adminCreatedAt: new Map(),
      services: new Map(),
      providers: [
        { provider: 'GEMINI', enabled: true, model: 'gemini-flash-lite-latest', fallbackModel: 'gemini-flash-latest' },
        { provider: 'CLAUDE', enabled: true, model: 'claude-haiku-5-5', fallbackModel: null },
        { provider: 'OPENAI', enabled: true, model: 'gpt-4o-mini', fallbackModel: null },
      ],
      schedule: { enabled: true, hourUtc: 2, retentionDays: 30 },
      runs: [],
      threads: [],
      announcements: [],
    }
    states.set(db, current)
  }
  return current
}

const now = () => new Date().toISOString()

const PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  SUPER_ADMIN: ['users', 'support', 'broadcast', 'clinics', 'professionals', 'moderation', 'admins', 'settings', 'backups'],
  SUPPORT: ['users', 'support'],
  MODERATOR: ['clinics', 'professionals', 'moderation'],
}

function roleOf(userId: string): AdminRole {
  const role = state().admins.get(userId)
  if (!role) throw new AppError('FORBIDDEN')
  return role
}

function adminRecord(userId: string) {
  const user = db.users.find((u) => u.id === userId && u.platformRole === 'PLATFORM_ADMIN')
  if (!user) throw new AppError('NOT_FOUND')
  return user
}

/** ADR-041: contas de administrador são registos próprios; o e-mail pode repetir o de uma conta de família. */
function adminByEmail(email: string) {
  return db.users.find((u) => u.platformRole === 'PLATFORM_ADMIN' && u.email === email.trim().toLowerCase())
}

function me(userId: string): AdminMe {
  const role = roleOf(userId)
  const user = adminRecord(userId)
  if (user.status !== 'ACTIVE') throw new AppError('FORBIDDEN')
  return { userId, email: user.email, name: user.name, role, permissions: PERMISSIONS[role] }
}

export function adminMe(actorId: string): Promise<AdminMe> {
  return respond(() => me(actorId))
}

export function adminLogin(email: string, password: string): Promise<AdminMe> {
  return respond(() => {
    const user = adminByEmail(email)
    if (!user || !state().admins.has(user.id) || user.password !== password) throw new AppError('INVALID_CREDENTIALS')
    if (user.status === 'PENDING_VERIFICATION') throw new AppError('EMAIL_NOT_VERIFIED')
    if (user.status === 'SUSPENDED') throw new AppError('ACCOUNT_SUSPENDED')
    return me(user.id)
  })
}

export function adminForgotPassword(_email: string): Promise<void> {
  return respond(() => undefined)
}

/** Na demonstração o código do convite é o mesmo código fixo das verificações. */
export function adminSetPassword(email: string, code: string, newPassword: string): Promise<void> {
  return respond(() => {
    const user = adminByEmail(email)
    if (!user || !state().admins.has(user.id) || code !== DEMO_VERIFICATION_CODE) throw new AppError('NOT_FOUND')
    if (newPassword.length < PASSWORD_MIN_LENGTH) throw new AppError('PASSWORD_WEAK')
    user.password = newPassword
    if (user.status === 'PENDING_VERIFICATION') user.status = 'ACTIVE'
    return undefined
  })
}

export function adminChangePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  return respond(() => {
    const user = adminRecord(userId)
    if (user.password !== currentPassword) throw new AppError('INVALID_CREDENTIALS')
    if (newPassword.length < PASSWORD_MIN_LENGTH) throw new AppError('PASSWORD_WEAK')
    user.password = newPassword
    return undefined
  })
}

function adminAccount(userId: string, role: AdminRole): AdminAccount {
  const user = adminRecord(userId)
  return { userId, email: user.email, name: user.name, role, status: user.status, createdAt: state().adminCreatedAt.get(userId) ?? now() }
}

export function listAdmins(): Promise<AdminAccount[]> {
  return respond(() => [...state().admins].map(([id, role]) => adminAccount(id, role)))
}

export function createAdmin(email: string, name: string, role: AdminRole): Promise<AdminAccount> {
  return respond(() => {
    if (name.trim().length < 2) throw new AppError('VALIDATION_ERROR')
    let user = adminByEmail(email)
    if (user && state().admins.has(user.id) && user.status !== 'PENDING_VERIFICATION') throw new AppError('CONFLICT')
    if (!user) {
      user = {
        id: newId('adm'),
        email: email.trim().toLowerCase(),
        password: '',
        name: name.trim(),
        birthDate: '1900-01-01',
        timezone: 'Africa/Luanda',
        status: 'PENDING_VERIFICATION',
        platformRole: 'PLATFORM_ADMIN',
      }
      db.users.push(user)
      state().adminCreatedAt.set(user.id, now())
    }
    user.name = name.trim()
    user.password = ''
    user.status = 'PENDING_VERIFICATION'
    state().admins.set(user.id, role)
    return adminAccount(user.id, role)
  })
}

export function changeAdminRole(actorId: string, userId: string, role: AdminRole): Promise<AdminAccount> {
  return respond(() => {
    if (actorId === userId) throw new AppError('FORBIDDEN')
    if (!state().admins.has(userId)) throw new AppError('NOT_FOUND')
    state().admins.set(userId, role)
    return adminAccount(userId, role)
  })
}

export function removeAdmin(actorId: string, userId: string): Promise<void> {
  return respond(() => {
    if (actorId === userId) throw new AppError('FORBIDDEN')
    // A conta fica inerte; nunca passa a conta de família.
    if (!state().admins.delete(userId)) throw new AppError('NOT_FOUND')
    return undefined
  })
}

function serviceState(key: ServiceKey): AdminServiceState {
  const saved = state().services.get(key)
  return { key, enabled: saved?.enabled ?? true, message: saved?.message ?? null, serverBlocked: false, updatedAt: saved?.updatedAt ?? null }
}

export function listServices(): Promise<AdminServiceState[]> {
  return respond(() => SERVICE_KEYS.map(serviceState))
}

export function setService(key: ServiceKey, enabled: boolean, message: string | null): Promise<AdminServiceState> {
  return respond(() => {
    state().services.set(key, { enabled, message: message?.trim() || null, updatedAt: now() })
    return serviceState(key)
  })
}

export function platformConfig(): Promise<PlatformConfig> {
  return respond(() => {
    const services = SERVICE_KEYS.map(serviceState).map((s) => ({ key: s.key, enabled: s.enabled, message: s.enabled ? null : s.message }))
    const providers = state().providers
    return { services, ai: { available: serviceState('ai_assistant').enabled && providers.some((p) => p.enabled), providers } }
  })
}

export function getAiSettings(): Promise<AdminAiSettings> {
  return respond(() => ({ serverEnabled: true, providers: state().providers }))
}

export function putAiSettings(providers: AiProviderConfig[]): Promise<AdminAiSettings> {
  return respond(() => {
    const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
    if (providers.some((p) => !valid.test(p.model) || (p.fallbackModel !== null && !valid.test(p.fallbackModel)))) throw new AppError('VALIDATION_ERROR')
    state().providers = structuredClone(providers)
    return { serverEnabled: true, providers: state().providers }
  })
}

export function backupOverview(): Promise<BackupOverview> {
  return respond(() => {
    const lastSuccessAt = state().runs.find((r) => r.status === 'SUCCEEDED')?.finishedAt ?? null
    return {
      schedule: state().schedule,
      agent: { online: true, configured: true, lastSeenAt: now() },
      lastSuccessAt,
      overdue: state().schedule.enabled && lastSuccessAt === null,
      runs: state().runs,
    }
  })
}

/** Na demonstração o backup termina logo (não há base de dados real). */
export function requestBackup(): Promise<BackupRun> {
  return respond(() => {
    const at = now()
    const run: BackupRun = {
      id: newId('bkp'),
      trigger: 'MANUAL',
      status: 'SUCCEEDED',
      requestedAt: at,
      startedAt: at,
      finishedAt: at,
      fileName: `vitafamily-postgres-${at.replace(/[-:]|\.\d+/g, '')}.dump.enc`,
      sizeBytes: 348_160,
      sha256: null,
      errorCode: null,
      fileRemovedAt: null,
    }
    state().runs.unshift(run)
    return run
  })
}

export function putBackupSchedule(schedule: BackupSchedule): Promise<BackupSchedule> {
  return respond(() => {
    if (schedule.retentionDays < 7 || schedule.retentionDays > 30 || schedule.hourUtc < 0 || schedule.hourUtc > 23) throw new AppError('VALIDATION_ERROR')
    state().schedule = { ...schedule }
    return state().schedule
  })
}

function view(thread: Thread, reader: SupportSide): SupportThread {
  const readSeq = reader === 'USER' ? thread.userReadSeq : thread.adminReadSeq
  return {
    id: thread.id,
    subject: thread.subject,
    status: thread.status,
    openedBy: thread.openedBy,
    unreadCount: thread.messages.filter((m) => m.side !== reader && m.seq > readSeq).length,
    lastMessageAt: thread.messages.at(-1)?.createdAt ?? thread.createdAt,
    createdAt: thread.createdAt,
  }
}

function adminView(thread: Thread): AdminSupportThread {
  const user = db.users.find((u) => u.id === thread.userId)
  return { ...view(thread, 'ADMIN'), user: { id: thread.userId, email: user?.email ?? '', name: user?.name ?? '' } }
}

/** `userId` limita à conversa do próprio (a de outra pessoa não existe). */
function find(threadId: string, userId?: string): Thread {
  const thread = state().threads.find((t) => t.id === threadId)
  if (!thread || (userId !== undefined && thread.userId !== userId)) throw new AppError('NOT_FOUND')
  return thread
}

const sorted = () => [...state().threads].sort((a, b) => (b.messages.at(-1)?.createdAt ?? '').localeCompare(a.messages.at(-1)?.createdAt ?? ''))

function append(thread: Thread, side: SupportSide, body: string, id: string): SupportMessage {
  const existing = thread.messages.find((m) => m.id === id)
  if (existing) return existing
  if (thread.status === 'CLOSED') throw new AppError('CONVERSATION_CLOSED')
  const text = body.trim()
  if (!text || text.length > 2000) throw new AppError('VALIDATION_ERROR')
  const message: SupportMessage = { id, seq: thread.messages.length + 1, side, body: text, createdAt: now() }
  thread.messages.push(message)
  if (side === 'USER') thread.userReadSeq = message.seq
  else thread.adminReadSeq = message.seq
  return message
}

function newThread(userId: string, openedBy: SupportSide, input: { subject: string; body: string; clientMessageId: string }): Thread {
  const existing = state().threads.find((t) => t.userId === userId && t.clientId === input.clientMessageId)
  if (existing) return existing
  if (input.subject.trim().length < 3) throw new AppError('VALIDATION_ERROR')
  const thread: Thread = {
    id: newId('sup'),
    userId,
    subject: input.subject.trim(),
    status: 'OPEN',
    openedBy,
    createdAt: now(),
    messages: [],
    userReadSeq: 0,
    adminReadSeq: 0,
    clientId: input.clientMessageId,
  }
  append(thread, openedBy, input.body, input.clientMessageId)
  state().threads.push(thread)
  return thread
}

const messagePage = (thread: Thread): SupportMessagePage => ({ items: thread.messages, hasMore: false })

const markRead = (thread: Thread, side: SupportSide, seq: number) => {
  const next = Math.min(seq, thread.messages.length)
  if (side === 'USER') thread.userReadSeq = Math.max(thread.userReadSeq, next)
  else thread.adminReadSeq = Math.max(thread.adminReadSeq, next)
  return undefined
}

export const userSupport = {
  inbox: (userId: string): Promise<UserInbox> =>
    respond(() => ({
      unreadSupport: state().threads.filter((t) => t.userId === userId && view(t, 'USER').unreadCount > 0).length,
      unreadAnnouncements: state().announcements.filter((a) => a.recipients.get(userId) === null).length,
    })),
  listThreads: (userId: string): Promise<Page<SupportThread>> =>
    respond(() => ({ items: sorted().filter((t) => t.userId === userId).map((t) => view(t, 'USER')), nextCursor: null })),
  createThread: (userId: string, input: { subject: string; body: string; clientMessageId: string }): Promise<SupportThread> =>
    respond(() => {
      if (!serviceState('support_chat').enabled) throw new AppError('SERVICE_DISABLED', undefined, serviceState('support_chat').message ?? undefined)
      const open = state().threads.filter((t) => t.userId === userId && t.openedBy === 'USER' && t.status === 'OPEN')
      if (open.length >= 3 && !open.some((t) => t.clientId === input.clientMessageId)) throw new AppError('LIMIT_EXCEEDED')
      return view(newThread(userId, 'USER', input), 'USER')
    }),
  getThread: (userId: string, threadId: string): Promise<SupportThread> => respond(() => view(find(threadId, userId), 'USER')),
  messages: (userId: string, threadId: string): Promise<SupportMessagePage> => respond(() => messagePage(find(threadId, userId))),
  send: (userId: string, threadId: string, input: { body: string; clientMessageId: string }): Promise<SupportMessage> =>
    respond(() => {
      const thread = find(threadId, userId)
      if (!serviceState('support_chat').enabled) throw new AppError('SERVICE_DISABLED', undefined, serviceState('support_chat').message ?? undefined)
      return append(thread, 'USER', input.body, input.clientMessageId)
    }),
  markRead: (userId: string, threadId: string, seq: number): Promise<void> => respond(() => markRead(find(threadId, userId), 'USER', seq)),
  announcements: (userId: string): Promise<Page<UserAnnouncement>> =>
    respond(() => ({
      items: state()
        .announcements.filter((a) => a.recipients.has(userId))
        .map((a) => ({ id: a.data.id, title: a.data.title, body: a.data.body, createdAt: a.data.createdAt, readAt: a.recipients.get(userId) ?? null })),
      nextCursor: null,
    })),
  readAnnouncement: (userId: string, id: string): Promise<void> =>
    respond(() => {
      const found = state().announcements.find((a) => a.data.id === id && a.recipients.has(userId))
      if (!found) throw new AppError('NOT_FOUND')
      if (found.recipients.get(userId) === null) {
        found.recipients.set(userId, now())
        found.data.readCount += 1
      }
      return undefined
    }),
}

export const adminSupport = {
  listThreads: (filter: { status?: 'OPEN' | 'CLOSED'; unread?: boolean }): Promise<Page<AdminSupportThread>> =>
    respond(() => ({
      items: sorted()
        .map(adminView)
        .filter((t) => (!filter.status || t.status === filter.status) && (!filter.unread || t.unreadCount > 0)),
      nextCursor: null,
    })),
  createThread: (input: { userId: string; subject: string; body: string; clientMessageId: string }): Promise<AdminSupportThread> =>
    respond(() => {
      const user = db.users.find((u) => u.id === input.userId)
      if (!user || user.status !== 'ACTIVE' || user.platformRole === 'PLATFORM_ADMIN') throw new AppError('NOT_FOUND')
      return adminView(newThread(user.id, 'ADMIN', input))
    }),
  getThread: (threadId: string): Promise<AdminSupportThread> => respond(() => adminView(find(threadId))),
  messages: (threadId: string): Promise<SupportMessagePage> => respond(() => messagePage(find(threadId))),
  send: (threadId: string, input: { body: string; clientMessageId: string }): Promise<SupportMessage> =>
    respond(() => append(find(threadId), 'ADMIN', input.body, input.clientMessageId)),
  markRead: (threadId: string, seq: number): Promise<void> => respond(() => markRead(find(threadId), 'ADMIN', seq)),
  setStatus: (threadId: string, status: 'OPEN' | 'CLOSED'): Promise<AdminSupportThread> =>
    respond(() => {
      const thread = find(threadId)
      thread.status = status
      return adminView(thread)
    }),
  listAnnouncements: (): Promise<Page<AdminAnnouncement>> => respond(() => ({ items: state().announcements.map((a) => a.data), nextCursor: null })),
  createAnnouncement: (actorId: string, input: AnnouncementInput): Promise<AdminAnnouncement> =>
    respond(() => {
      if (input.audience !== 'SELECTED' && roleOf(actorId) !== 'SUPER_ADMIN') throw new AppError('FORBIDDEN')
      const existing = state().announcements.find((a) => a.clientRequestId === input.clientRequestId)
      if (existing) return existing.data
      const active = db.users.filter((u) => u.status === 'ACTIVE' && u.platformRole !== 'PLATFORM_ADMIN')
      const recipients = active.filter((u) => {
        if (input.audience === 'SELECTED') return input.userIds?.includes(u.id)
        if (input.audience === 'FAMILY_ADMINS') return db.members.some((m) => m.userId === u.id && m.role === 'FAMILY_ADMIN')
        if (input.audience === 'WITHOUT_FAMILY') return !db.members.some((m) => m.userId === u.id)
        return true
      })
      if (recipients.length === 0 || input.title.trim().length < 3 || !input.body.trim()) throw new AppError('VALIDATION_ERROR')
      const data: AdminAnnouncement = {
        id: newId('ann'),
        title: input.title.trim(),
        body: input.body.trim(),
        audience: input.audience,
        push: input.push,
        email: input.email,
        createdAt: now(),
        recipientCount: recipients.length,
        readCount: 0,
        pushSent: 0,
        pushFailed: 0,
        emailSent: 0,
        emailFailed: 0,
      }
      state().announcements.unshift({ data, clientRequestId: input.clientRequestId, recipients: new Map(recipients.map((u) => [u.id, null])) })
      return data
    }),
}
