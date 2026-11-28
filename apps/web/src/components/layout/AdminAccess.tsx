import { createContext, useContext } from 'react'
import type { AdminMe, AdminPermission } from '@/types/platform'

export const AdminAccessContext = createContext<AdminMe | null>(null)

/** Papel e permissões do administrador em sessão (BR-ADM-10). Só organiza o ecrã: quem decide é o servidor. */
export function useAdminAccess() {
  const me = useContext(AdminAccessContext)
  return { role: me?.role, can: (permission: AdminPermission) => me?.permissions.includes(permission) ?? false }
}
