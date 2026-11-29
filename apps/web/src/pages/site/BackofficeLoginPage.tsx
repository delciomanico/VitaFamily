import { Navigate, useLocation } from 'react-router-dom'
import { LockKeyhole } from 'lucide-react'
import { PortalLoginScreen } from '@/components/layout/PortalLoginScreen'
import { FullScreenLoader } from '@/components/ui/states'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { paths } from '@/routes/paths'

/**
 * Entrada do backoffice (ADR-041): conta, sessão e palavra-passe próprias. Ter a app de família ou o portal do profissional abertos
 * não interfere, e entrar aqui não os fecha.
 */
export function BackofficeLoginPage() {
  usePageTitle('Backoffice')
  const { status, admin, login } = useAdminAuth()
  const from = (useLocation().state as { from?: string } | null)?.from

  if (status === 'loading') return <FullScreenLoader />
  if (admin) return <Navigate to={from?.startsWith(paths.admin) ? from : paths.admin} replace />

  return (
    <PortalLoginScreen
      badge="Acesso interno"
      badgeIcon={LockKeyhole}
      title="Backoffice"
      submitLabel="Entrar no backoffice"
      forgotLink={{ label: 'Esqueci-me da palavra-passe', to: paths.backofficeForgot }}
      login={login}
    />
  )
}
