import { Outlet } from 'react-router-dom'
import { AdminAuthProvider } from '@/contexts/AdminAuthContext'

/** Monta a sessão de administrador só nas rotas do backoffice (ADR-041). */
export function AdminPortalRoot() {
  return (
    <AdminAuthProvider>
      <Outlet />
    </AdminAuthProvider>
  )
}
