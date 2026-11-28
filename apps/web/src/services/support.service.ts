import { apiFetch, hasApiBackend } from '@/lib/apiClient'
import { userSupport as mock } from '@/mocks/handlers/platform'
import type { Page, SupportMessage, SupportMessagePage, SupportThread, UserAnnouncement, UserInbox } from '@/types/platform'

/** Apoio e avisos do lado do utilizador (ADR-040). `userId` só serve o mock; a API real usa o token. */
const base = '/users/me/support-threads'
const id = encodeURIComponent

const apiImpl: typeof mock = {
  inbox: () => apiFetch<UserInbox>('/users/me/inbox'),
  listThreads: () => apiFetch<Page<SupportThread>>(`${base}?limit=50`),
  createThread: (_u, input) => apiFetch<SupportThread>(base, { method: 'POST', body: input }),
  getThread: (_u, threadId) => apiFetch<SupportThread>(`${base}/${id(threadId)}`),
  messages: (_u, threadId) => apiFetch<SupportMessagePage>(`${base}/${id(threadId)}/messages?limit=100`),
  send: (_u, threadId, input) => apiFetch<SupportMessage>(`${base}/${id(threadId)}/messages`, { method: 'POST', body: input }),
  markRead: (_u, threadId, seq) => apiFetch<void>(`${base}/${id(threadId)}/read`, { method: 'POST', body: { seq } }),
  announcements: () => apiFetch<Page<UserAnnouncement>>('/users/me/announcements?limit=50'),
  readAnnouncement: (_u, announcementId) => apiFetch<void>(`/users/me/announcements/${id(announcementId)}/read`, { method: 'POST' }),
}

export const supportService = hasApiBackend() ? apiImpl : mock
