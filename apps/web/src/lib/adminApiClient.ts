import { AppError } from './errors'
import { parseJsonBody } from './safe'
import { expiryFrom, isExpiring, singleFlight } from './session'
import { apiBaseUrl, toErrorCode, type Problem, type TokenResponse } from './apiClient'

/**
 * Cliente HTTP do **backoffice** (ADR-041). A conta de administrador é separada da de família: access token próprio (só em memória) e
 * cookie `admin_refresh_token` (HttpOnly, caminho `/api/v1/admin-portal/auth`). Os caminhos são os da API (`/admin/...`).
 */
let adminAccessToken: string | null = null
let adminExpiresAt: number | null = null

export function setAdminAccessToken(token: string | null, expiresIn?: number) {
  adminAccessToken = token
  adminExpiresAt = token ? expiryFrom(expiresIn) : null
}

async function renewIfExpiring(): Promise<void> {
  if (adminAccessToken && isExpiring(adminExpiresAt)) await refreshAdminAccessToken()
}

function problemError(data: unknown, res: Response): AppError {
  const problem = data as Problem | undefined
  const retryAfter = Number(res.headers.get('Retry-After'))
  const code = toErrorCode(problem?.code ?? 'UNKNOWN')
  return new AppError(code, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined, code === 'SERVICE_DISABLED' ? problem?.detail : undefined)
}

export async function adminApiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean; headers?: Record<string, string> } = {},
): Promise<T> {
  const baseUrl = apiBaseUrl()
  if (!baseUrl) throw new Error('VITE_API_URL não está configurado.')

  const headers: Record<string, string> = { ...options.headers }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const useAuth = options.auth !== false
  if (useAuth) await renewIfExpiring()
  let sentWith: string | null = null
  const send = () => {
    sentWith = useAuth ? adminAccessToken : null
    if (sentWith) headers.Authorization = `Bearer ${sentWith}`
    return fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  }

  let res = await send()
  // Access token recusado: repete com o que outro pedido já renovou ou tenta um refresh (cookie).
  if (res.status === 401 && useAuth && !path.startsWith('/admin-portal/auth/')) {
    const renewed = (adminAccessToken !== null && adminAccessToken !== sentWith) || (await refreshAdminAccessToken()) !== null
    if (renewed) res = await send()
  }

  if (res.status === 204) return undefined as T

  const data = parseJsonBody(await res.text())
  if (!res.ok) throw problemError(data, res)
  return data as T
}

/** Descarrega um ficheiro (comprovativos e credenciais em moderação). */
export async function adminApiFetchBlob(path: string): Promise<Blob> {
  const baseUrl = apiBaseUrl()
  if (!baseUrl) throw new Error('VITE_API_URL não está configurado.')
  await renewIfExpiring()
  const res = await fetch(`${baseUrl}${path}`, {
    credentials: 'include',
    headers: adminAccessToken ? { Authorization: `Bearer ${adminAccessToken}` } : {},
  })
  if (!res.ok) throw problemError(await res.json().catch(() => undefined), res)
  return res.blob()
}

/** `POST /admin-portal/auth/refresh` (cookie + `X-Requested-With`); `null` se não houver sessão. Um só pedido de cada vez. */
export const refreshAdminAccessToken: () => Promise<string | null> = singleFlight('vita-admin-refresh', async () => {
  try {
    const tokens = await adminApiFetch<TokenResponse>('/admin-portal/auth/refresh', {
      method: 'POST',
      auth: false,
      headers: { 'X-Requested-With': 'vita' },
    })
    setAdminAccessToken(tokens.accessToken, tokens.expiresIn)
    return tokens.accessToken
  } catch {
    return null
  }
})
