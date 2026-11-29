import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServiceUnavailableSheet } from './ServiceUnavailableSheet'

describe('recurso desligado pelo administrador (ADR-040)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('VITE_API_URL', '/api/v1')
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const refuse = (body: unknown, status = 503) => vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))))

  it.each([
    ['apiClient', 'apiFetch'],
    ['professionalApiClient', 'professionalApiFetch'],
  ])('%s: 503 SERVICE_DISABLED ⇒ «Recurso temporariamente indisponível» com a mensagem do administrador', async (file, fn) => {
    const { ServiceUnavailableSheet: Sheet } = await import('./ServiceUnavailableSheet')
    const client = (await import(/* @vite-ignore */ `../../lib/${file}.ts`)) as Record<string, (path: string, options?: unknown) => Promise<unknown>>
    refuse({ code: 'SERVICE_DISABLED', detail: 'Marcações em manutenção.' })
    render(<Sheet />)
    expect(screen.queryByText('Recurso temporariamente indisponível')).not.toBeInTheDocument()
    await act(async () => {
      await client[fn]!('/x', { method: 'POST', body: {} }).catch(() => undefined)
    })
    expect(screen.getByText('Recurso temporariamente indisponível')).toBeInTheDocument()
    expect(screen.getByText('Marcações em manutenção.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Entendi', hidden: true }))
    expect(screen.queryByText('Recurso temporariamente indisponível')).not.toBeInTheDocument()
  })

  it('outros erros não abrem a folha', async () => {
    const { apiFetch } = await import('@/lib/apiClient')
    refuse({ code: 'SERVICE_UNAVAILABLE' })
    render(<ServiceUnavailableSheet />)
    await act(async () => {
      await apiFetch('/x').catch(() => undefined)
    })
    expect(screen.queryByText('Recurso temporariamente indisponível')).not.toBeInTheDocument()
  })
})
