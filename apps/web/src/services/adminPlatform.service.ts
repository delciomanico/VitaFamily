import { apiFetch, hasApiBackend } from '@/lib/apiClient'
import * as mock from '@/mocks/handlers/platform'
import type {
  AdminAccount,
  AdminAiSettings,
  AdminAnnouncement,
  AdminMe,
  AdminRole,
  AdminServiceState,
  AdminSupportThread,
  AiProviderConfig,
  AnnouncementInput,
  BackupOverview,
  BackupRun,
  BackupSchedule,
  Page,
  ServiceKey,
  SupportMessage,
  SupportMessagePage,
} from '@/types/platform'

/** Administração da plataforma (ADR-040, `/admin/*`). `actorId` só serve o mock (a API real usa o token). */
const id = encodeURIComponent
const threads = '/admin/support-threads'

const mockImpl = {
  me: mock.adminMe,
  listAdmins: mock.listAdmins,
  createAdmin: mock.createAdmin,
  changeAdminRole: mock.changeAdminRole,
  removeAdmin: mock.removeAdmin,
  listServices: mock.listServices,
  setService: mock.setService,
  getAiSettings: mock.getAiSettings,
  putAiSettings: mock.putAiSettings,
  backupOverview: mock.backupOverview,
  requestBackup: mock.requestBackup,
  putBackupSchedule: mock.putBackupSchedule,
  listThreads: mock.adminSupport.listThreads,
  createThread: mock.adminSupport.createThread,
  getThread: mock.adminSupport.getThread,
  messages: mock.adminSupport.messages,
  send: mock.adminSupport.send,
  markRead: mock.adminSupport.markRead,
  setThreadStatus: mock.adminSupport.setStatus,
  listAnnouncements: mock.adminSupport.listAnnouncements,
  createAnnouncement: mock.adminSupport.createAnnouncement,
}

const apiImpl: typeof mockImpl = {
  me: () => apiFetch<AdminMe>('/admin/me'),
  listAdmins: () => apiFetch<AdminAccount[]>('/admin/admins'),
  createAdmin: (email: string, role: AdminRole) => apiFetch<AdminAccount>('/admin/admins', { method: 'POST', body: { email: email.trim(), role } }),
  changeAdminRole: (_a, userId, role) => apiFetch<AdminAccount>(`/admin/admins/${id(userId)}`, { method: 'PUT', body: { role } }),
  removeAdmin: (_a, userId) => apiFetch<void>(`/admin/admins/${id(userId)}`, { method: 'DELETE' }),
  listServices: () => apiFetch<AdminServiceState[]>('/admin/settings/services'),
  setService: (key: ServiceKey, enabled: boolean, message: string | null) =>
    apiFetch<AdminServiceState>(`/admin/settings/services/${key}`, { method: 'PUT', body: { enabled, message } }),
  getAiSettings: () => apiFetch<AdminAiSettings>('/admin/settings/ai'),
  putAiSettings: (providers: AiProviderConfig[]) => apiFetch<AdminAiSettings>('/admin/settings/ai', { method: 'PUT', body: { providers } }),
  backupOverview: () => apiFetch<BackupOverview>('/admin/backups'),
  requestBackup: () => apiFetch<BackupRun>('/admin/backups/runs', { method: 'POST' }),
  putBackupSchedule: (schedule: BackupSchedule) => apiFetch<BackupSchedule>('/admin/backups/schedule', { method: 'PUT', body: schedule }),
  listThreads: (filter) => {
    const params = new URLSearchParams({ limit: '100' })
    if (filter.status) params.set('status', filter.status)
    if (filter.unread) params.set('unread', 'true')
    return apiFetch<Page<AdminSupportThread>>(`${threads}?${params.toString()}`)
  },
  createThread: (input) => apiFetch<AdminSupportThread>(threads, { method: 'POST', body: input }),
  getThread: (threadId) => apiFetch<AdminSupportThread>(`${threads}/${id(threadId)}`),
  messages: (threadId) => apiFetch<SupportMessagePage>(`${threads}/${id(threadId)}/messages?limit=100`),
  send: (threadId, input) => apiFetch<SupportMessage>(`${threads}/${id(threadId)}/messages`, { method: 'POST', body: input }),
  markRead: (threadId, seq) => apiFetch<void>(`${threads}/${id(threadId)}/read`, { method: 'POST', body: { seq } }),
  setThreadStatus: (threadId, status) => apiFetch<AdminSupportThread>(`${threads}/${id(threadId)}/${status === 'CLOSED' ? 'close' : 'reopen'}`, { method: 'POST' }),
  listAnnouncements: () => apiFetch<Page<AdminAnnouncement>>('/admin/announcements?limit=50'),
  createAnnouncement: (_a, input: AnnouncementInput) => apiFetch<AdminAnnouncement>('/admin/announcements', { method: 'POST', body: input }),
}

export const adminPlatformService = hasApiBackend() ? apiImpl : mockImpl
