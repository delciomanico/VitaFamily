import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aiService } from '@/services/ai.service'
import type { AiUsage } from '@/types/ai'
import { AiUsageNote } from './AiUsageNote'

const usage = (hourly: number, daily: number, retry = 0): AiUsage => ({
  hourly: { limit: 20, remaining: hourly, retryAfterSeconds: hourly ? 0 : retry },
  daily: { limit: 100, remaining: daily, retryAfterSeconds: daily ? 0 : retry },
})
const show = (value: AiUsage) => {
  vi.spyOn(aiService, 'getUsage').mockResolvedValue(value)
  render(<AiUsageNote />)
  return screen.findByRole('status')
}

describe('limite diário da IA (BR-AI-13)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('mostra o que resta hoje e avisa que o fornecedor tem limites próprios', async () => {
    const note = await show(usage(20, 97))
    expect(note).toHaveTextContent('Limite diário na Vita: restam 97 de 100 análises.')
    expect(note).toHaveTextContent('o seu próprio limite')
    expect(note).not.toHaveTextContent('Nesta hora')
  })

  it('quase no limite da hora', async () => {
    expect(await show(usage(3, 60))).toHaveTextContent('Nesta hora restam 3.')
  })

  it('limite da hora esgotado ⇒ diz quando voltar', async () => {
    expect(await show(usage(0, 60, 600))).toHaveTextContent('volte a tentar daqui a 10 minutos')
  })

  it('limite diário esgotado', async () => {
    expect(await show(usage(5, 0, 7200))).toHaveTextContent('Limite diário esgotado (100 análises). Volte a tentar daqui a 2 horas.')
  })

  it('sem resposta do servidor não mostra nada', async () => {
    const call = vi.spyOn(aiService, 'getUsage').mockRejectedValue(new Error('x'))
    const { container } = render(<AiUsageNote />)
    await vi.waitFor(() => expect(call).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
