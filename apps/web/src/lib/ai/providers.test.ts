import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const REQUEST = { system: 'sistema', user: 'pedido' }

describe('adaptadores dos fornecedores (chamada direta do dispositivo, BR-AI-01)', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let callProvider: typeof import('./providers').callProvider
  let ProviderError: typeof import('./providers').ProviderError

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('VITE_API_URL', '/api/v1') // com backend real os adaptadores são usados (sem backend devolvem a demonstração)
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    ;({ callProvider, ProviderError } = await import('./providers'))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
  const sent = () => {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    return { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) as Record<string, unknown>, init }
  }

  it('Claude: cabeçalho de acesso direto do navegador, chave só no cabeçalho, sem cookies nem referrer', async () => {
    reply({ content: [{ text: '{"ok":1}' }] })
    expect(await callProvider('CLAUDE', { kind: 'apiKey', key: 'sk-ant-1234' }, REQUEST)).toBe('{"ok":1}')
    const { url, headers, body, init } = sent()
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(headers['x-api-key']).toBe('sk-ant-1234')
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true')
    expect(body).toMatchObject({ system: 'sistema', messages: [{ role: 'user', content: 'pedido' }] })
    expect(JSON.stringify(body)).not.toContain('sk-ant-1234')
    expect(init.credentials).toBe('omit')
    expect(init.referrerPolicy).toBe('no-referrer')
  })

  it('usa o modelo escolhido pelo administrador e o de reserva se estiver sobrecarregado (ADR-040)', async () => {
    const { applyModelConfig } = await import('./providers')
    applyModelConfig([{ provider: 'CLAUDE', model: 'claude-sonnet-5-5', fallbackModel: 'claude-haiku-5-5' }])
    reply({}, 529)
    reply({ content: [{ text: 'ok' }] })
    expect(await callProvider('CLAUDE', { kind: 'apiKey', key: 'sk-ant-1234' }, REQUEST)).toBe('ok')
    const used = fetchMock.mock.calls.map((call) => (JSON.parse((call as [string, RequestInit])[1].body as string) as { model: string }).model)
    expect(used).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5'])
  })

  it('ignora um nome de modelo que escaparia do URL', async () => {
    const { applyModelConfig } = await import('./providers')
    applyModelConfig([{ provider: 'GEMINI', model: '../files?x=', fallbackModel: null }])
    reply({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })
    await callProvider('GEMINI', { kind: 'apiKey', key: 't' }, REQUEST)
    expect(sent().url).toContain('/models/gemini-flash-lite-latest:generateContent')
  })

  it('OpenAI: Bearer e resposta em JSON', async () => {
    reply({ choices: [{ message: { content: '{"a":2}' } }] })
    expect(await callProvider('OPENAI', { kind: 'apiKey', key: 'sk-abc' }, REQUEST)).toBe('{"a":2}')
    const { url, headers, body } = sent()
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect(headers.Authorization).toBe('Bearer sk-abc')
    expect(body.response_format).toEqual({ type: 'json_object' })
  })

  it('Gemini: chave do utilizador só no cabeçalho (nunca na URL) e JSON pedido', async () => {
    reply({ candidates: [{ content: { parts: [{ text: '{"g":3}' }] } }] })
    expect(await callProvider('GEMINI', { kind: 'apiKey', key: 'chave-g-123' }, REQUEST)).toBe('{"g":3}')
    const { url, headers, body } = sent()
    expect(url).toContain('generativelanguage.googleapis.com')
    expect(url).not.toContain('chave-g-123')
    expect(headers['x-goog-api-key']).toBe('chave-g-123')
    expect(headers.Authorization).toBeUndefined()
    expect(JSON.stringify(body)).toContain('responseMimeType')
  })

  it('Gemini: chave inválida (400 API_KEY_INVALID) ⇒ AUTH, sem repetir', async () => {
    reply({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, 400)
    await expect(callProvider('GEMINI', { kind: 'apiKey', key: 'errada' }, REQUEST)).rejects.toMatchObject({ failure: 'AUTH', status: 400 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [401, 'AUTH'],
    [403, 'AUTH'],
    [429, 'QUOTA'],
    [400, 'FAILED'],
  ])('HTTP %i ⇒ %s, sem propagar o corpo do erro', async (status, failure) => {
    reply({ error: { message: 'dados sensíveis do pedido' } }, status)
    const error = await callProvider('CLAUDE', { kind: 'apiKey', key: 'k' }, REQUEST).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as InstanceType<typeof ProviderError>).failure).toBe(failure)
    expect(String((error as Error).message)).not.toContain('sensíveis')
  })

  it('Claude com 503 ⇒ uma nova tentativa e, se persistir, QUOTA («ocupado»)', async () => {
    vi.useFakeTimers()
    reply({ error: {} }, 503)
    reply({ error: {} }, 503)
    const pending = callProvider('CLAUDE', { kind: 'apiKey', key: 'k' }, REQUEST).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await pending).toMatchObject({ failure: 'QUOTA', status: 503 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  const urlOf = (call: number) => String(fetchMock.mock.calls[call]?.[0])
  const bodyOf = (call: number) => String((fetchMock.mock.calls[call]?.[1] as RequestInit).body)
  const gemini = () => callProvider('GEMINI', { kind: 'apiKey', key: 't' }, REQUEST)
  const answer = { candidates: [{ content: { parts: [{ text: '{"r":1}' }] } }] }

  it('Gemini: usa primeiro o modelo leve, com «raciocínio» baixo', async () => {
    reply(answer)
    await gemini()
    expect(urlOf(0)).toContain('gemini-flash-lite-latest')
    expect(bodyOf(0)).toContain('"thinkingLevel":"low"')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([429, 503])('Gemini com %i ⇒ passa logo ao outro modelo, sem repetir o mesmo', async (status) => {
    reply({ error: {} }, status)
    reply(answer)
    expect(await gemini()).toBe('{"r":1}')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(urlOf(1)).toContain('/gemini-flash-latest:')
  })

  it.each([
    [429, 503, 429],
    [503, 429, 429],
    [503, 500, 500],
    [429, 404, 429],
  ])('Gemini: os dois modelos falham (%i, %i) ⇒ só 2 pedidos e prevalece %i', async (first, second, expected) => {
    reply({ error: {} }, first)
    reply({ error: {} }, second)
    await expect(gemini()).rejects.toMatchObject({ failure: 'QUOTA', status: expected })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('Gemini: modelo que recusa o nível de «raciocínio» (400) ⇒ repete sem o parâmetro', async () => {
    reply({ error: {} }, 400)
    reply(answer)
    expect(await gemini()).toBe('{"r":1}')
    expect(bodyOf(1)).not.toContain('thinkingConfig')
    expect(urlOf(1)).toContain('gemini-flash-lite-latest')
  })

  it('fornecedor que nunca responde ⇒ desiste ao fim do tempo limite (QUOTA, «ocupado»)', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
    const pending = callProvider('GEMINI', { kind: 'apiKey', key: 't' }, REQUEST).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(46_000)
    expect(await pending).toMatchObject({ failure: 'QUOTA' })
    vi.useRealTimers()
  })

  it('falha de rede ⇒ NETWORK; resposta que não é JSON ⇒ FAILED', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(callProvider('OPENAI', { kind: 'apiKey', key: 'k' }, REQUEST)).rejects.toMatchObject({ failure: 'NETWORK' })
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }))
    await expect(callProvider('OPENAI', { kind: 'apiKey', key: 'k' }, REQUEST)).rejects.toMatchObject({ failure: 'FAILED' })
  })

  it('sem backend (demonstração) nada sai do aparelho: devolve uma resposta de exemplo', async () => {
    vi.unstubAllEnvs()
    vi.stubEnv('VITE_API_URL', '')
    vi.resetModules()
    const demo = await import('./providers')
    const text = await demo.callProvider('CLAUDE', { kind: 'apiKey', key: 'demo' }, REQUEST)
    expect(JSON.parse(text)).toMatchObject({ urgency: 'ROUTINE' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
