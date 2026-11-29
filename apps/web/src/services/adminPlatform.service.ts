import { adminApiFetch } from '@/lib/adminApiClient'
import { hasApiBackend } from '@/lib/apiClient'
import * as mock from '@/mocks/handlers/platform'
import type {
  AdminAccount,
  AdminAiSettings,
  AdminAnnouncement,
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
  listAdmins: () => adminApiFetch<AdminAccount[]>('/admin/admins'),
  createAdmin: (email: string, name: string, role: AdminRole) =>
    adminApiFetch<AdminAccount>('/admin/admins', { method: 'POST', body: { email: email.trim(), name: name.trim(), role } }),
  changeAdminRole: (_a, userId, role) => adminApiFetch<AdminAccount>(`/admin/admins/${id(userId)}`, { method: 'PUT', body: { role } }),
  removeAdmin: (_a, userId) => adminApiFetch<void>(`/admin/admins/${id(userId)}`, { method: 'DELETE' }),
  listServices: () => adminApiFetch<AdminServiceState[]>('/admin/settings/services'),
  setService: (key: ServiceKey, enabled: boolean, message: string | null) =>
    adminApiFetch<AdminServiceState>(`/admin/settings/services/${key}`, { method: 'PUT', body: { enabled, message } }),
  getAiSettings: () => adminApiFetch<AdminAiSettings>('/admin/settings/ai'),
  putAiSettings: (providers: AiProviderConfig[]) => adminApiFetch<AdminAiSettings>('/admin/settings/ai', { method: 'PUT', body: { providers } }),
  backupOverview: () => adminApiFetch<BackupOverview>('/admin/backups'),
  requestBackup: () => adminApiFetch<BackupRun>('/admin/backups/runs', { method: 'POST' }),
  putBackupSchedule: (schedule: BackupSchedule) => adminApiFetch<BackupSchedule>('/admin/backups/schedule', { method: 'PUT', body: schedule }),
  listThreads: (filter) => {
    const params = new URLSearchParams({ limit: '100' })
    if (filter.status) params.set('status', filter.status)
    if (filter.unread) params.set('unread', 'true')
    return adminApiFetch<Page<AdminSupportThread>>(`${threads}?${params.toString()}`)
  },
  createThread: (input) => adminApiFetch<AdminSupportThread>(threads, { method: 'POST', body: input }),
  getThread: (threadId) => adminApiFetch<AdminSupportThread>(`${threads}/${id(threadId)}`),
  messages: (threadId) => adminApiFetch<SupportMessagePage>(`${threads}/${id(threadId)}/messages?limit=100`),
  send: (threadId, input) => adminApiFetch<SupportMessage>(`${threads}/${id(threadId)}/messages`, { method: 'POST', body: input }),
  markRead: (threadId, seq) => adminApiFetch<void>(`${threads}/${id(threadId)}/read`, { method: 'POST', body: { seq } }),
  setThreadStatus: (threadId, status) => adminApiFetch<AdminSupportThread>(`${threads}/${id(threadId)}/${status === 'CLOSED' ? 'close' : 'reopen'}`, { method: 'POST' }),
  listAnnouncements: () => adminApiFetch<Page<AdminAnnouncement>>('/admin/announcements?limit=50'),
  createAnnouncement: (_a, input: AnnouncementInput) => adminApiFetch<AdminAnnouncement>('/admin/announcements', { method: 'POST', body: input }),
}

export const adminPlatformService = hasApiBackend() ? apiImpl : mockImpl
