import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  Banknote,
  Building2,
  DatabaseBackup,
  Flag,
  KeyRound,
  Megaphone,
  MessageCircle,
  Power,
  ShieldCheck,
  Sparkles,
  Star,
  Tags,
  Users,
} from 'lucide-react'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { roleLabel } from '@/lib/platform'
import { paths } from '@/routes/paths'
import type { AdminPermission } from '@/types/platform'
import { AdminAccessContext } from './AdminAccess'
import { PortalMobileHeader } from './PortalMobileHeader'
import { PortalSidebar, portalMainClass, type PortalNavItem } from './PortalSidebar'

/** Sem `needs`: qualquer papel. */
type NavItem = PortalNavItem & { needs?: AdminPermission }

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
      { to: paths.adminAccount, label: 'A minha conta', icon: KeyRound, end: false },
    ],
  },
]

/**
 * Área de administração (`/admin/*`): navegação conforme o papel (ADR-040). Sessão própria da conta de administrador (ADR-041);
 * nunca mostra nada de família.
 */
export function AdminShell() {
  const { admin, logout } = useAdminAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // `RequireAdmin` garante a sessão; ao sair, este ecrã desaparece com ela.
  if (!admin) return null

  const groups = sections.map((section) => ({ title: section.title, items: section.items.filter((item) => !item.needs || admin.permissions.includes(item.needs)) }))
  const allowed = groups.flatMap((g) => g.items)
  const matches = (item: NavItem) => (item.end ? pathname.replace(/\/$/, '') === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))
  // Endereço de uma área sem permissão (ou a entrada de quem não gere contas): leva à primeira área permitida.
  const redirect = allowed.some(matches) ? null : allowed[0]?.to

  function signOut() {
    void logout().then(() => navigate(paths.backofficeLogin, { replace: true }))
  }

  return (
    <AdminAccessContext.Provider value={admin}>
      <div className="min-h-dvh">
        <PortalSidebar
          ariaLabel="Administração"
          title="Administração"
          subtitle={roleLabel[admin.role]}
          email={admin.email}
          groups={groups}
          onSignOut={signOut}
        />
        <PortalMobileHeader ariaLabel="Administração" title="Administração" subtitle={admin.email} groups={groups} onSignOut={signOut} />
        <main id="conteudo" className={portalMainClass}>
          {redirect ? <Navigate to={redirect} replace /> : <Outlet />}
        </main>
      </div>
    </AdminAccessContext.Provider>
  )
}
