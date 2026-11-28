import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('sessão: renovação do access token (ADR-007)', () => {
  let client: typeof import('./apiClient')
  let fetchMock: ReturnType<typeof vi.fn>
  let refreshes: number

  const calls = () => fetchMock.mock.calls as [string, RequestInit][]
  const authOf = (init: RequestInit) => (init.headers as Record<string, string>).Authorization

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('VITE_API_URL', '/api/v1')
    refreshes = 0
    // Só o token «novo» é aceite; cada refresh conta, porque em paralelo revogaria a sessão.
    fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        refreshes += 1
        return json({ accessToken: 'novo', expiresIn: 900 })
      }
      return authOf(init) === 'Bearer novo' ? json({ ok: true }) : json({ code: 'UNAUTHENTICATED' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)
    client = await import('./apiClient')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('vários 401 ao mesmo tempo ⇒ um único refresh e todos os pedidos repetidos', async () => {
    client.setAccessToken('velho', 900)
    const results = await Promise.all([client.apiFetch('/a'), client.apiFetch('/b'), client.apiFetch('/c')])
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }])
    expect(refreshes).toBe(1)
  })

  it('token quase a expirar ⇒ renova antes de pedir, sem nenhum 401', async () => {
    client.setAccessToken('velho', 10)
    await Promise.all([client.apiFetch('/a'), client.apiFetch('/b')])
    expect(refreshes).toBe(1)
    expect(calls().filter(([url]) => !url.endsWith('/auth/refresh')).map(([, init]) => authOf(init))).toEqual(['Bearer novo', 'Bearer novo'])
  })

  it('pedidos sem autenticação (login) não renovam a sessão', async () => {
    client.setAccessToken('velho', 10)
    await client.apiFetch('/auth/login', { method: 'POST', body: {}, auth: false }).catch(() => undefined)
    expect(refreshes).toBe(0)
  })
})
