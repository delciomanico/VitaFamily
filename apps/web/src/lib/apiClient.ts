import { AppError, type ErrorCode } from './errors'
import { parseJsonBody } from './safe'
import { notifyServiceDisabled } from './serviceDisabled'
import { expiryFrom, isExpiring, singleFlight } from './session'

/** Backend real (docs/05-api/openapi.yaml). Sem backend configurado, cai nos mocks (ver services/*). */
const API_BASE_URL = import.meta.env.VITE_API_URL as string | undefined

/** `application/problem+json` (docs/05-api/errors.md). */
export interface Problem {
  code: string
  detail?: string
  errors?: Array<{ field: string; message: string }>
}

/** URL base da API real, ou `undefined` em modo demo (mocks). */
export function apiBaseUrl(): string | undefined {
  return API_BASE_URL
}

/** Mapeia `code` do backend (errors.md) para o `ErrorCode` da UI quando os nomes diferem. */
const CODE_MAP: Record<string, ErrorCode> = {
  AUTH_INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  UNAUTHENTICATED: 'INVALID_CREDENTIALS',
  // M14 Q: transição inválida (ex.: "Chegou" fora do dia) — mesma mensagem que um conflito.
  INVALID_STATE_TRANSITION: 'CONFLICT',
}

export function toErrorCode(code: string): ErrorCode {
  const mapped = CODE_MAP[code]
  if (mapped) return mapped
  const known: ErrorCode[] = [
    'INVALID_CREDENTIALS',
    'EMAIL_NOT_VERIFIED',
    'ACCOUNT_SUSPENDED',
    'AGE_REQUIREMENT_NOT_MET',
    'PASSWORD_WEAK',
    'INVALID_CODE',
    'INVITATION_INVALID',
    'INVITATION_EXPIRED',
    'INVITATION_EMAIL_MISMATCH',
    'BIRTHDATE_MISMATCH',
    'LIMIT_EXCEEDED',
    'FORBIDDEN',
    'NOT_FOUND',
    'VALIDATION_ERROR',
    'CONFLICT',
    'ACCOUNT_DELETION_BLOCKED',
    'RATE_LIMITED',
    'MEMBER_BLOCKED',
    'FILE_TOO_LARGE',
    'FILE_TYPE_NOT_ALLOWED',
    'INVALID_STATE_TRANSITION',
    'DOCUMENT_LIMIT_EXCEEDED',
    'SERVICE_UNAVAILABLE',
    'SERVICE_DISABLED',
    'PROFESSIONAL_LOCKED',
    'DOCUMENT_NOT_AVAILABLE',
    'CONVERSATION_CLOSED',
    'SLOT_UNAVAILABLE',
    'SELF_BOOKING_NOT_ALLOWED',
    'REVIEW_NOT_ALLOWED',
    'SHARE_NOT_AVAILABLE',
    'SHARE_ALREADY_VIEWED',
  ]
  return (known as string[]).includes(code) ? (code as ErrorCode) : 'UNKNOWN'
}

/** Access token em memória (nunca em localStorage — authentication.md §1). */
let accessToken: string | null = null
let accessExpiresAt: number | null = null

export function setAccessToken(token: string | null, expiresIn?: number) {
  accessToken = token
  accessExpiresAt = token ? expiryFrom(expiresIn) : null
}

/** Token quase a expirar: renova antes de pedir (evita o 401 na consola e a repetição). */
async function renewIfExpiring(): Promise<void> {
  if (accessToken && isExpiring(accessExpiresAt)) await refreshAccessToken()
}

export function hasApiBackend(): boolean {
  return Boolean(API_BASE_URL)
}

export interface TokenResponse {
  accessToken: string
  expiresIn: number
}

/**
 * Chama a API real. Lança `AppError` a partir de `application/problem+json` (errors.md).
 * `credentials: 'include'` envia/recebe o cookie `refresh_token` (HttpOnly, mesma origem/CORS).
 */
export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  if (!API_BASE_URL) throw new Error('VITE_API_URL não está configurado.')

  const headers: Record<string, string> = {}
  const isForm = options.body instanceof FormData
  if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  const useAuth = options.auth !== false
  if (useAuth) await renewIfExpiring()
  let sentWith: string | null = null
  const send = () => {
    sentWith = useAuth ? accessToken : null
    if (sentWith) headers.Authorization = `Bearer ${sentWith}`
    return fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
    })
  }

  let res = await send()
  if (res.status === 401 && useAuth && !path.startsWith('/auth/')) {
    // Outro pedido pode já ter renovado entretanto: nesse caso basta repetir com o token novo.
    const renewed = (accessToken !== null && accessToken !== sentWith) || (await refreshAccessToken()) !== null
    if (renewed) res = await send()
  }

  if (res.status === 204) return undefined as T

  const text = await res.text()
  const data = parseJsonBody(text)

  if (!res.ok) {
    const problem = data as Problem
    const retryAfter = Number(res.headers.get('Retry-After'))
    const code = toErrorCode(problem?.code ?? 'UNKNOWN')
    if (code === 'SERVICE_DISABLED') notifyServiceDisabled(problem?.detail)
    throw new AppError(code, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined, code === 'SERVICE_DISABLED' ? problem?.detail : undefined)
  }

  return data as T
}

/** Descarrega um ficheiro binário (ex.: pacote de exportação .zip) da API real. */
export async function apiFetchBlob(path: string): Promise<Blob> {
  if (!API_BASE_URL) throw new Error('VITE_API_URL não está configurado.')
  await renewIfExpiring()
  const res = await fetch(`${API_BASE_URL}${path}`, {
    credentials: 'include',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  })
  if (!res.ok) {
    const problem = (await res.json().catch(() => undefined)) as Problem | undefined
    throw new AppError(toErrorCode(problem?.code ?? 'UNKNOWN'))
  }
  return res.blob()
}

/** `POST /auth/refresh` (cookie `refresh_token`); falha silenciosamente se não houver sessão. Um só pedido de cada vez (ver session.ts). */
export const refreshAccessToken: () => Promise<string | null> = singleFlight('vita-refresh', async () => {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'vita' },
    })
    if (!res.ok) return null
    const data = (await res.json()) as TokenResponse
    setAccessToken(data.accessToken, data.expiresIn)
    return data.accessToken
  } catch {
    return null
  }
})
