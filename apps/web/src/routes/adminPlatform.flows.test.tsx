import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '@/components/ui/Toast'
import { AuthProvider } from '@/contexts/AuthContext'
import { db, resetDb } from '@/mocks/db'
import * as platform from '@/mocks/handlers/platform'
import { platformService } from '@/services/platform.service'
import { routes } from './router'

const ADMIN = 'usr_platform_admin'
const USER = 'usr_monarca'

function renderAt(path: string, userId: string) {
  window.sessionStorage.setItem('vf.session.userId', userId)
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const view = render(
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>,
  )
  return { router, ...view }
}

const type = (label: string | RegExp, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  resetDb()
  platformService.invalidate()
  window.sessionStorage.clear()
})

describe('administração por papéis (ADR-040)', () => {
  it('o Super admin vê todas as áreas', async () => {
    renderAt('/admin', ADMIN)
    expect(await screen.findByRole('heading', { name: 'Contas' })).toBeInTheDocument()
    for (const name of ['Apoio', 'Avisos', 'Administradores', 'Serviços', 'Modelos de IA', 'Backups']) {
      expect(screen.getAllByRole('link', { name }).length).toBeGreaterThan(0)
    }
  })

  it('o Moderador só vê o mercado e é levado à primeira área permitida', async () => {
    const admin = db.users.find((u) => u.id === 'usr_ana')!
    db.members = db.members.filter((m) => m.userId !== admin.id)
    await platform.createAdmin(admin.email, 'MODERATOR')
    const { router } = renderAt('/admin/backups', admin.id)
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/clinics'))
    expect(screen.queryByRole('link', { name: 'Backups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Apoio' })).not.toBeInTheDocument()
  })

  it('não promove uma conta que pertence a uma família', async () => {
    renderAt('/admin/admins', ADMIN)
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.input(within(dialog).getByLabelText('E-mail'), { target: { value: 'ana@vitafamily.app' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('pertence a uma família')
  })

  it('desligar um serviço com mensagem chega à configuração pública e recusa pedidos novos', async () => {
    renderAt('/admin/services', ADMIN)
    fireEvent.click(await screen.findByRole('switch', { name: 'Pedidos de ajuda' }))
    type('Mensagem para os utilizadores (opcional)', 'Voltamos amanhã.')
    click('Desligar')
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Pedidos de ajuda' })).toHaveAttribute('aria-checked', 'false'))
    const config = await platform.platformConfig()
    expect(config.services.find((s) => s.key === 'support_chat')).toMatchObject({ enabled: false, message: 'Voltamos amanhã.' })
    await expect(
      platform.userSupport.createThread(USER, { subject: 'Ajuda', body: 'Olá', clientMessageId: crypto.randomUUID() }),
    ).rejects.toMatchObject({ code: 'SERVICE_DISABLED', detail: 'Voltamos amanhã.' })
  })

  it('troca o modelo de IA e recusa um nome inválido', async () => {
    renderAt('/admin/ai', ADMIN)
    const field = await screen.findByLabelText('Modelo principal (Claude (Anthropic))')
    fireEvent.input(field, { target: { value: '../outro' } })
    click('Guardar')
    expect(await screen.findByRole('alert')).toHaveTextContent('só pode ter letras')
    fireEvent.input(field, { target: { value: 'claude-sonnet-5-5' } })
    click('Guardar')
    expect(await screen.findByText('Modelos guardados.')).toBeInTheDocument()
    expect((await platform.getAiSettings()).providers.find((p) => p.provider === 'CLAUDE')?.model).toBe('claude-sonnet-5-5')
  })

  it('pede um backup e mostra-o no histórico', async () => {
    renderAt('/admin/backups', ADMIN)
    expect(await screen.findByRole('alert')).toHaveTextContent('26 horas')
    click('Fazer backup agora')
    expect(await screen.findByText('Concluído')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('mensagens da equipa (ADR-040)', () => {
  it('o admin escreve a partir de uma conta; a pessoa vê, abre e responde', async () => {
    const admin = renderAt('/admin', ADMIN)
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhe da conta demo@vitafamily.app' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar mensagem' }))
    type('Assunto', 'Sobre a sua conta')
    type('Mensagem', 'Olá, precisa de ajuda?')
    click('Enviar')
    await waitFor(() => expect(admin.router.state.location.pathname).toMatch(/^\/admin\/support\/.+/))
    expect(await screen.findByText('Olá, precisa de ajuda?')).toBeInTheDocument()
    expect((await platform.userSupport.inbox(USER)).unreadSupport).toBe(1)
    admin.unmount()

    renderAt('/app/support', USER)
    fireEvent.click(await screen.findByRole('button', { name: /Sobre a sua conta/ }))
    expect(await screen.findByText('Olá, precisa de ajuda?')).toBeInTheDocument()
    await waitFor(async () => expect((await platform.userSupport.inbox(USER)).unreadSupport).toBe(0))
    type('Mensagem', 'Sim, obrigado.')
    click('Enviar')
    expect(await screen.findByText('Sim, obrigado.')).toBeInTheDocument()
    expect((await platform.adminSupport.listThreads({ unread: true })).items).toHaveLength(1)
  })

  it('uma conta sem família também chega às mensagens da equipa', async () => {
    db.members = db.members.filter((m) => m.userId !== 'usr_ana')
    await platform.adminSupport.createThread({ userId: 'usr_ana', subject: 'Boas-vindas', body: 'Olá!', clientMessageId: crypto.randomUUID() })
    const { router } = renderAt('/app', 'usr_ana')
    fireEvent.click(await screen.findByRole('link', { name: 'Ajuda e mensagens (1 por ler)' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/support'))
    expect(await screen.findByRole('button', { name: /Boas-vindas/ })).toBeInTheDocument()
  })

  it('um aviso para todos aparece em «Avisos» e fica lido ao abrir', async () => {
    const admin = renderAt('/admin/announcements', ADMIN)
    fireEvent.click(await screen.findByRole('button', { name: 'Novo aviso' }))
    type('Título', 'Manutenção no domingo')
    type('Texto', 'A app pára uma hora.')
    fireEvent.change(screen.getByLabelText('Destinatários'), { target: { value: 'ALL' } })
    click('Rever')
    click('Enviar agora')
    expect(await screen.findByText(/2 destinatários/)).toBeInTheDocument()
    admin.unmount()

    renderAt('/app/support', USER)
    fireEvent.click(await screen.findByRole('tab', { name: 'Avisos (1)' }))
    fireEvent.click(await screen.findByRole('button', { name: /Manutenção no domingo/ }))
    expect(await screen.findByText('A app pára uma hora.')).toBeInTheDocument()
    await waitFor(async () => expect((await platform.userSupport.inbox(USER)).unreadAnnouncements).toBe(0))
  })
})
