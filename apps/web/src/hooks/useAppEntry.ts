import { useAuth } from '@/contexts/AuthContext'
import { paths } from '@/routes/paths'

/** Para onde leva «Abrir a app» quando há sessão de família; `null` sem sessão. */
export function useAppEntry(): string | null {
  const { user, family } = useAuth()
  if (!user) return null
  return family ? paths.home : paths.setupFamily
}
