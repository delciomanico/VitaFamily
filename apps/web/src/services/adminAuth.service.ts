import { adminApiFetch, refreshAdminAccessToken, setAdminAccessToken } from '@/lib/adminApiClient'
import { hasApiBackend, type TokenResponse } from '@/lib/apiClient'
import { adminSessionStore } from '@/lib/storage'
import * as mock from '@/mocks/handlers/platform'
import type { AdminMe } from '@/types/platform'

/** Sessão e palavra-passe da conta de administrador (ADR-041, `/admin-portal/auth/*`). */
const auth = '/admin-portal/auth'

const mockImpl = {
  async login(email: string, password: string): Promise<AdminMe> {
    const me = await mock.adminLogin(email, password)
    adminSessionStore.setUserId(me.userId)
    return me
  },
  async restore(): Promise<AdminMe | null> {
    const userId = adminSessionStore.getUserId()
    return userId ? mock.adminMe(userId).catch(() => null) : null
  },
  logout(): Promise<void> {
    adminSessionStore.setUserId(null)
    return Promise.resolve()
  },
  forgotPassword: mock.adminForgotPassword,
  setPassword: mock.adminSetPassword,
  changePassword: (currentPassword: string, newPassword: string) =>
    mock.adminChangePassword(adminSessionStore.getUserId() ?? '', currentPassword, newPassword),
}

const apiImpl: typeof mockImpl = {
  async login(email, password) {
    const tokens = await adminApiFetch<TokenResponse>(`${auth}/login`, { method: 'POST', body: { email, password }, auth: false })
    setAdminAccessToken(tokens.accessToken, tokens.expiresIn)
    return adminApiFetch<AdminMe>('/admin/me')
  },
  async restore() {
    if (!(await refreshAdminAccessToken())) return null
    return adminApiFetch<AdminMe>('/admin/me').catch(() => null)
  },
  async logout() {
    try {
      await adminApiFetch<void>(`${auth}/logout`, { method: 'POST' })
    } finally {
      setAdminAccessToken(null)
    }
  },
  forgotPassword: (email) => adminApiFetch<void>(`${auth}/password/forgot`, { method: 'POST', body: { email }, auth: false }),
  setPassword: (email, code, newPassword) =>
    adminApiFetch<void>(`${auth}/password/reset`, { method: 'POST', body: { email, token: code, newPassword }, auth: false }),
  changePassword: (currentPassword, newPassword) =>
    adminApiFetch<void>(`${auth}/password/change`, { method: 'POST', body: { currentPassword, newPassword } }),
}

export const adminAuthService = hasApiBackend() ? apiImpl : mockImpl
