import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { adminAuthService } from '@/services/adminAuth.service'
import type { AdminMe } from '@/types/platform'

/**
 * Sessão do **backoffice** (ADR-041), independente da de família, da de profissional e da de clínica: conta, token, cookie e chave de
 * armazenamento próprios. Só envolve `/backoffice*` e `/admin*`. O papel aqui só organiza o ecrã: quem decide é o servidor.
 */
interface AdminAuthContextValue {
  status: 'loading' | 'ready'
  admin: AdminMe | null
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null)

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AdminAuthContextValue['status']>('loading')
  const [admin, setAdmin] = useState<AdminMe | null>(null)

  useEffect(() => {
    let active = true
    adminAuthService
      .restore()
      .catch(() => null)
      .then((restored) => {
        if (!active) return
        setAdmin(restored)
        setStatus('ready')
      })
    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    setAdmin(await adminAuthService.login(email, password))
    setStatus('ready')
  }, [])

  const logout = useCallback(async () => {
    await adminAuthService.logout().catch(() => undefined)
    setAdmin(null)
  }, [])

  const value = useMemo(() => ({ status, admin, login, logout }), [status, admin, login, logout])
  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}

export function useAdminAuth(): AdminAuthContextValue {
  const context = useContext(AdminAuthContext)
  if (!context) throw new Error('useAdminAuth tem de ser usado dentro de <AdminAuthProvider>')
  return context
}
