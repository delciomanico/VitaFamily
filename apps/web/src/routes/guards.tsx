import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { FullScreenLoader } from '@/components/ui/states'
import { useAuth } from '@/contexts/AuthContext'
import { useClinicAuth } from '@/contexts/ClinicAuthContext'
import { useProfessionalAuth } from '@/contexts/ProfessionalAuthContext'
import { paths } from './paths'

interface FromState {
  from?: string
}

/** Destino depois de entrar: a página pedida, a Home ou a configuração da família. */
export function useSignedInTarget(requested?: string | null): string {
  const { user, family } = useAuth()
  const from = (useLocation().state as FromState | null)?.from ?? requested ?? undefined
  // Login a meio de "Entrar numa família" por convite: volta para lá para concluir o accept,
  // mesmo sem família ainda (é precisamente o que esta tela vai estabelecer).
  if (from?.startsWith(paths.inviteAccept)) return from
  // Platform Admin (CLI create-platform-admin) nunca tem família — vai direto para a sua área.
  if (user?.platformRole === 'PLATFORM_ADMIN') return from ?? paths.admin
  // ADR-040: a ligação de um aviso ou de uma mensagem da equipa abre também a quem não tem família.
  if (from?.startsWith(paths.support)) return from
  if (!family) return paths.setupFamily
  return from ?? paths.home
}

/** Área autenticada: sem sessão → login (lembrando a página pedida). */
export function RequireAuth() {
  const { status, user } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (!user) return <Navigate to={paths.enter} replace state={{ from: location.pathname } satisfies FromState} />
  return <Outlet />
}

/** Área da app: exige pertencer a uma família (os dados são sempre por família). */
export function RequireFamily() {
  const { family } = useAuth()
  if (!family) return <Navigate to={paths.setupFamily} replace />
  return <Outlet />
}

/**
 * Portal da clínica (D17/D18): exige uma sessão de `ClinicAccount` — nunca a de `User`
 * (ADR-020). Sem sessão de clínica vai para o login do portal, não para o login da app.
 */
export function RequireClinicAccount() {
  const { status, session } = useClinicAuth()
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (!session) {
    return <Navigate to={paths.clinicLogin} replace state={{ from: location.pathname } satisfies FromState} />
  }
  return <Outlet />
}

/** Gestão de contas da clínica: só o Admin da clínica (BR-CLN-05). */
export function RequireClinicAdmin() {
  const { isAdmin } = useClinicAuth()
  if (!isAdmin) return <Navigate to={paths.clinic} replace />
  return <Outlet />
}

/**
 * Áreas de gestão (Financeiro, Relatórios, Pedidos, Horários, Serviços, Definições): Admin e
 * Gestor. O Médico não as vê (BR-CLN-39, authorization.md §6.2b) — a navegação esconde-as e a
 * rota redireciona para "Hoje"; a decisão real é do servidor.
 */
export function RequireClinicStaff() {
  const { isStaff } = useClinicAuth()
  if (!isStaff) return <Navigate to={paths.clinic} replace />
  return <Outlet />
}

/** Login do portal: com sessão de clínica já iniciada, segue para os pedidos. */
export function ClinicGuestOnly() {
  const { status, session } = useClinicAuth()
  const from = (useLocation().state as FromState | null)?.from
  if (status === 'loading') return <FullScreenLoader />
  if (session) return <Navigate to={from?.startsWith(paths.clinic) ? from : paths.clinic} replace />
  return <Outlet />
}

/** Portal do profissional (MK1, ADR-037): exige sessão de `ProfessionalAccount`, nunca a de `User` nem a de clínica. */
export function RequireProfessional() {
  const { status, session } = useProfessionalAuth()
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (!session) {
    return <Navigate to={paths.professionalLogin} replace state={{ from: location.pathname } satisfies FromState} />
  }
  return <Outlet />
}

/** Login, registo e recuperação do portal do profissional: com sessão, segue para o estado da validação. */
export function ProfessionalGuestOnly() {
  const { status, session } = useProfessionalAuth()
  const from = (useLocation().state as FromState | null)?.from
  if (status === 'loading') return <FullScreenLoader />
  if (session) return <Navigate to={from?.startsWith(paths.professional) ? from : paths.professional} replace />
  return <Outlet />
}

/** Área do Platform Admin: exige `User.platformRole === 'PLATFORM_ADMIN'` (CLI create-platform-admin). */
export function RequirePlatformAdmin() {
  const { status, user } = useAuth()
  if (status === 'loading') return <FullScreenLoader />
  if (user?.platformRole !== 'PLATFORM_ADMIN') return <Navigate to={paths.home} replace />
  return <Outlet />
}

/** Login, registo e recuperação: quem já tem sessão segue para a app. */
export function GuestOnly() {
  const { status, user } = useAuth()
  const target = useSignedInTarget()
  if (status === 'loading') return <FullScreenLoader />
  if (user) return <Navigate to={target} replace />
  return <Outlet />
}

/** Verificação: só existe com um e-mail à espera de código. */
export function RequirePendingVerification() {
  const { status, user, pendingEmail } = useAuth()
  const target = useSignedInTarget()
  if (status === 'loading') return <FullScreenLoader />
  if (user) return <Navigate to={target} replace />
  if (!pendingEmail) return <Navigate to={paths.register} replace />
  return <Outlet />
}

/**
 * Endereços antigos de login (família e portal do profissional): seguem para o ecrã único,
 * preservando o destino pós-login (`state.from`, `next` ou `returnTo`).
 */
export function LegacyLoginRedirect({ kind }: { kind: 'familia' | 'profissional' }) {
  const location = useLocation()
  const incoming = new URLSearchParams(location.search)
  const search = new URLSearchParams({ tipo: kind })
  const next = incoming.get('next') ?? incoming.get('returnTo')
  if (next) search.set('next', next)
  return <Navigate to={`${paths.enter}?${search}`} replace state={location.state} />
}
