import * as mock from '@/mocks/handlers/admin'
import { adminApiFetch } from '@/lib/adminApiClient'
import { hasApiBackend } from '@/lib/apiClient'
import type { AdminClinicAccount, AdminUserDetail, AdminUserPage, ClinicInput, ClinicPatch } from '@/types/admin'
import type { Clinic, ClinicAccount } from '@/types/clinic'

/**
 * Área do Platform Admin (`/admin/*`, openapi.yaml tag "Admin"). Sessão própria da conta de administrador
 * (ADR-041, `adminApiClient`/`adminAuthService`), independente da de família.
 */

/** `Clinic` real (openapi.yaml): `address`/`phone`/`email` vêm `null`, não ausentes. */
interface ApiClinic {
  id: string
  name: string
  address?: string | null
  phone?: string | null
  email?: string | null
  type: Clinic['type']
  status: Clinic['status']
}

const toClinic = (clinic: ApiClinic): Clinic => ({
  id: clinic.id,
  name: clinic.name,
  address: clinic.address ?? undefined,
  phone: clinic.phone ?? undefined,
  email: clinic.email ?? undefined,
  type: clinic.type,
  status: clinic.status,
})

function apiListUsers(cursor?: string, q?: string): Promise<AdminUserPage> {
  const params = new URLSearchParams()
  if (cursor) params.set('cursor', cursor)
  if (q?.trim()) params.set('q', q.trim())
  const query = params.toString()
  return adminApiFetch<AdminUserPage>(`/admin/users${query ? `?${query}` : ''}`)
}

const apiImpl = {
  listUsers: apiListUsers,
  getUser: (userId: string) => adminApiFetch<AdminUserDetail>(`/admin/users/${userId}`),
  resetUserAccess: (userId: string, _actorUserId: string) =>
    adminApiFetch<void>(`/admin/users/${userId}/reset-access`, { method: 'POST' }),
  listClinicAccounts: (clinicId: string) => adminApiFetch<AdminClinicAccount[]>(`/admin/clinics/${clinicId}/accounts`),
  suspendClinicAccount: (clinicId: string, accountId: string, reason: string) =>
    adminApiFetch<void>(`/admin/clinics/${clinicId}/accounts/${accountId}/suspend`, {
      method: 'POST',
      body: { reason: reason.trim() },
    }),
  reactivateClinicAccount: (clinicId: string, accountId: string) =>
    adminApiFetch<void>(`/admin/clinics/${clinicId}/accounts/${accountId}/reactivate`, { method: 'POST' }),
  suspendUser: (userId: string, reason: string) =>
    adminApiFetch<void>(`/admin/users/${userId}/suspend`, { method: 'POST', body: { reason: reason.trim() } }),
  reactivateUser: (userId: string) => adminApiFetch<void>(`/admin/users/${userId}/reactivate`, { method: 'POST' }),

  async listClinics(): Promise<Clinic[]> {
    return (await adminApiFetch<ApiClinic[]>('/admin/clinics')).map(toClinic)
  },
  async createClinic(input: ClinicInput): Promise<Clinic> {
    return toClinic(
      await adminApiFetch<ApiClinic>('/admin/clinics', {
        method: 'POST',
        body: {
          name: input.name.trim(),
          address: input.address?.trim() || null,
          phone: input.phone?.trim() || null,
          email: input.email?.trim() || null,
        },
      }),
    )
  },
  async updateClinic(clinicId: string, patch: ClinicPatch): Promise<Clinic> {
    return toClinic(
      await adminApiFetch<ApiClinic>(`/admin/clinics/${clinicId}`, {
        method: 'PATCH',
        body: {
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(patch.address !== undefined ? { address: patch.address?.trim() || null } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone?.trim() || null } : {}),
          ...(patch.email !== undefined ? { email: patch.email?.trim() || null } : {}),
        },
      }),
    )
  },
  async setClinicStatus(clinicId: string, status: Clinic['status']): Promise<Clinic> {
    return toClinic(await adminApiFetch<ApiClinic>(`/admin/clinics/${clinicId}/status`, { method: 'PUT', body: { status } }))
  },
  createOrResetClinicRootAccount: (clinicId: string, email: string) =>
    adminApiFetch<ClinicAccount>(`/admin/clinics/${clinicId}/root-account`, {
      method: 'POST',
      body: { email: email.trim().toLowerCase() },
    }),
}

const mockImpl = {
  listUsers: (cursor?: string, q?: string) => mock.adminListUsers(cursor, q),
  getUser: (userId: string) => mock.adminGetUser(userId),
  resetUserAccess: (userId: string, actorUserId: string) => mock.adminResetUserAccess(actorUserId, userId),
  listClinicAccounts: (clinicId: string) => mock.adminListClinicAccounts(clinicId),
  suspendClinicAccount: (clinicId: string, accountId: string, reason: string) =>
    mock.adminSuspendClinicAccount(clinicId, accountId, reason),
  reactivateClinicAccount: (clinicId: string, accountId: string) =>
    mock.adminReactivateClinicAccount(clinicId, accountId),
  suspendUser: (userId: string, reason: string, actorUserId: string) =>
    mock.adminSuspendUser(actorUserId, userId, reason),
  reactivateUser: (userId: string) => mock.adminReactivateUser(userId),

  listClinics: () => mock.adminListClinics(),
  createClinic: (input: ClinicInput) => mock.adminCreateClinic(input),
  updateClinic: (clinicId: string, patch: ClinicPatch) => mock.adminUpdateClinic(clinicId, patch),
  setClinicStatus: (clinicId: string, status: Clinic['status']) => mock.adminSetClinicStatus(clinicId, status),
  createOrResetClinicRootAccount: (clinicId: string, email: string) =>
    mock.adminCreateOrResetClinicRootAccount(clinicId, email),

}

/**
 * `suspendUser` recebe `actorUserId` só para o mock impedir a auto-suspensão (BR-ACC-05) sem
 * depender de sessão própria do backend simulado; a API real resolve isso pelo próprio token.
 */
export const adminService = hasApiBackend()
  ? { ...apiImpl, suspendUser: (userId: string, reason: string, _actorUserId: string) => apiImpl.suspendUser(userId, reason) }
  : mockImpl
