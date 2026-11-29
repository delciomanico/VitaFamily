import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  Banknote,
  Building2,
  DatabaseBackup,
  Flag,
  Megaphone,
  MessageCircle,
  Power,
  ShieldCheck,
  Sparkles,
  Star,
  Tags,
  Users,
} from 'lucide-react'
import { ErrorState, FullScreenLoader } from '@/components/ui/states'
import { useAuth } from '@/contexts/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { roleLabel } from '@/lib/platform'
import { paths } from '@/routes/paths'
import { adminPlatformService } from '@/services/adminPlatform.service'
import type { AdminPermission } from '@/types/platform'
import { AdminAccessContext } from './AdminAccess'
import { PortalMobileHeader } from './PortalMobileHeader'
import { PortalSidebar, portalMainClass, type PortalNavItem } from './PortalSidebar'

type NavItem = PortalNavItem & { needs: AdminPermission }

const sections: { title: string; items: NavItem[] }[] = [
  {
    title: 'Pessoas',
    items: [
      { to: paths.admin, label: 'Contas', icon: Users, end: true, needs: 'users' },
      { to: paths.adminSupport, label: 'Apoio', icon: MessageCircle, end: false, needs: 'support' },
      { to: paths.adminAnnouncements, label: 'Avisos', icon: Megaphone, end: false, needs: 'support' },
    ],
  },
  {
    title: 'Mercado',
    items: [
      { to: paths.adminClinics, label: 'Clínicas', icon: Building2, end: false, needs: 'clinics' },
      { to: paths.adminProfessionals, label: 'Profissionais', icon: BadgeCheck, end: false, needs: 'professionals' },
      { to: paths.adminSpecialties, label: 'Especialidades', icon: Tags, end: false, needs: 'professionals' },
      { to: paths.adminMessageReports, label: 'Denúncias', icon: Flag, end: false, needs: 'moderation' },
      { to: paths.adminPaymentDisputes, label: 'Disputas de pagamento', icon: Banknote, end: false, needs: 'moderation' },
      { to: paths.adminReviewReports, label: 'Denúncias de avaliações', icon: Star, end: false, needs: 'moderation' },
    ],
  },
  {
    title: 'Plataforma',
    items: [
      { to: paths.adminAdmins, label: 'Administradores', icon: ShieldCheck, end: false, needs: 'admins' },
      { to: paths.adminServices, label: 'Serviços', icon: Power, end: false, needs: 'settings' },
      { to: paths.adminAi, label: 'Modelos de IA', icon: Sparkles, end: false, needs: 'settings' },
      { to: paths.adminBackups, label: 'Backups', icon: DatabaseBackup, end: false, needs: 'backups' },
    ],
  },
]

/**
 * Área de administração (`/admin/*`): navegação conforme o papel (ADR-040). Mesma sessão de `User` da app de família (ver
 * `admin.service.ts`), mas nunca mostra nada de família — a conta de administrador não tem uma.
 */
export function AdminShell() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { state, reload } = useAsync(() => adminPlatformService.me(user?.id ?? ''), [user?.id])

  if (state.status === 'loading') return <FullScreenLoader />
  if (state.status === 'error') {
    return (
      <main className="mx-auto max-w-md p-6">
        <ErrorState onRetry={reload} />
      </main>
    )
  }

  const me = state.data
  const groups = sections.map((section) => ({ title: section.title, items: section.items.filter((item) => me.permissions.includes(item.needs)) }))
  const allowed = groups.flatMap((g) => g.items)
  const matches = (item: NavItem) => (item.end ? pathname.replace(/\/$/, '') === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))
  // Endereço de uma área sem permissão (ou a entrada de quem não gere contas): leva à primeira área permitida.
  const redirect = allowed.some(matches) ? null : allowed[0]?.to

  function signOut() {
    logout()
    navigate(paths.login, { replace: true })
  }

  return (
    <AdminAccessContext.Provider value={me}>
      <div className="min-h-dvh">
        <PortalSidebar
          ariaLabel="Administração"
          title="Administração"
          subtitle={roleLabel[me.role]}
          email={user?.email}
          groups={groups}
          onSignOut={signOut}
        />
        <PortalMobileHeader ariaLabel="Administração" title="Administração" subtitle={user?.email} groups={groups} onSignOut={signOut} />
        <main id="conteudo" className={portalMainClass}>
          {redirect ? <Navigate to={redirect} replace /> : <Outlet />}
        </main>
      </div>
    </AdminAccessContext.Provider>
  )
}
