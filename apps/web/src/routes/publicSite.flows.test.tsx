import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '@/components/ui/Toast'
import { AuthProvider } from '@/contexts/AuthContext'
import { resetDb } from '@/mocks/db'
import { routes } from './router'

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>,
  )
  return router
}

beforeEach(() => {
  resetDb()
  window.sessionStorage.clear()
})
afterEach(cleanup)

describe('site público (F0.2)', () => {
  it('mostra a landing em / a quem não tem sessão', async () => {
    renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: /saúde de toda a família/i })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Entrar' }).length).toBeGreaterThan(0)
  })

  it('o ecrã de entrada oferece os portais da clínica e do backoffice', async () => {
    renderAt('/entrar')
    expect(await screen.findByRole('link', { name: 'Portal da clínica' })).toHaveAttribute('href', '/clinic/login')
    expect(screen.getByRole('link', { name: 'Acesso interno' })).toHaveAttribute('href', '/backoffice')
  })

  it('quem tem sessão continua a ver o site, com «Abrir a app»', async () => {
    window.sessionStorage.setItem('vf.session.userId', 'usr_monarca')
    const router = renderAt('/')
    expect(await screen.findByRole('heading', { level: 1, name: /saúde de toda a família/i })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
    expect(screen.getByRole('link', { name: 'Abrir a app' })).toHaveAttribute('href', '/app')
  })

  it('as páginas públicas não expulsam quem tem sessão', async () => {
    window.sessionStorage.setItem('vf.session.userId', 'usr_monarca')
    for (const path of ['/faq', '/contacto', '/termos', '/privacidade', '/eliminar-conta']) {
      const router = renderAt(path)
      await screen.findByRole('main')
      expect(router.state.location.pathname).toBe(path)
      cleanup()
    }
  })

  it('explica a qualquer visitante como eliminar a conta', async () => {
    renderAt('/eliminar-conta')
    expect(await screen.findByRole('heading', { level: 1, name: 'Eliminar a conta Vita Family' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'geral@cassfrei.com' }).getAttribute('href')).toMatch(/^mailto:geral@cassfrei\.com/)
  })

  it('o pedido de acesso valida os campos e compõe o e-mail', async () => {
    renderAt('/solicitar-acesso/clinica')
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar pedido' }))
    expect(await screen.findByText('Indique o nome da entidade.')).toBeInTheDocument()
  })

  it('um tipo de pedido desconhecido volta ao hub', async () => {
    const router = renderAt('/solicitar-acesso/outro')
    await waitFor(() => expect(router.state.location.pathname).toBe('/entrar'))
  })

  it('os profissionais independentes têm página própria com registo e as duas vias de validação', async () => {
    renderAt('/profissionais')
    expect(await screen.findByRole('heading', { level: 1, name: /por conta própria/i })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Criar conta de profissional' })[0]).toHaveAttribute('href', '/profissional/registo')
    expect(screen.getByText('Pela Ordem dos Médicos (automática)')).toBeInTheDocument()
    expect(screen.getByText('Com documentos (manual)')).toBeInTheDocument()
  })

  it('a landing e o menu dão destaque aos profissionais, não às clínicas', async () => {
    renderAt('/')
    expect(await screen.findByRole('heading', { name: /Profissionais independentes, perto das famílias/ })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /Profissionais/ }).some((link) => link.getAttribute('href') === '/profissionais')).toBe(true)
  })

  it('as clínicas têm página própria com pedido de acesso', async () => {
    renderAt('/clinicas')
    expect(await screen.findByRole('heading', { level: 1, name: /agenda cheia/i })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Solicitar acesso' })[0]).toHaveAttribute('href', '/solicitar-acesso/clinica')
  })

  it('a pesquisa pública da rede de prestadores filtra por texto (sem acentos)', async () => {
    renderAt('/rede-de-prestadores')
    expect(await screen.findByText('7 prestadores encontrados')).toBeInTheDocument()
    expect(screen.getByText('A mostrar 1–5 de 7')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Página seguinte' }))
    expect(await screen.findByText('A mostrar 6–7 de 7')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Página 2' })).toHaveAttribute('aria-current', 'page')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Pesquisar prestadores' }), { target: { value: 'pediatria' } })
    expect(await screen.findByText('3 prestadores encontrados')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Paginação' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Pesquisar prestadores' }), { target: { value: 'xyz' } })
    expect(await screen.findByText('Nenhum prestador corresponde à pesquisa')).toBeInTheDocument()
  })

  it('o backoffice leva o administrador à sua área e recusa as outras contas', async () => {
    const router = renderAt('/backoffice')
    fireEvent.change(await screen.findByLabelText('E-mail'), { target: { value: 'admin@vitafamily.app' } })
    fireEvent.change(screen.getByLabelText('Palavra-passe'), { target: { value: 'password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no backoffice' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    cleanup()
    // ADR-041: com a app de família aberta, o backoffice pede a sua própria entrada e a família continua em sessão.
    window.sessionStorage.clear()
    window.sessionStorage.setItem('vf.session.userId', 'usr_monarca')
    const family = renderAt('/admin')
    expect(await screen.findByRole('button', { name: 'Entrar no backoffice' })).toBeInTheDocument()
    expect(family.state.location.pathname).toBe('/backoffice')
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'demo@vitafamily.app' } })
    fireEvent.change(screen.getByLabelText('Palavra-passe'), { target: { value: 'password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no backoffice' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(window.sessionStorage.getItem('vf.session.userId')).toBe('usr_monarca')
  })

  it('o endereço antigo /parceiros redireciona para a rede de prestadores', async () => {
    const router = renderAt('/parceiros')
    await waitFor(() => expect(router.state.location.pathname).toBe('/rede-de-prestadores'))
  })

  it('a FAQ filtra por categoria e por texto; o contacto valida o formulário', async () => {
    renderAt('/faq')
    await screen.findByRole('heading', { level: 1, name: 'Como podemos ajudar?' })
    expect(screen.getAllByRole('group', { name: 'Categoria' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Clínicas' }))
    expect(await screen.findByText('Tenho de usar o Vita Family em vez do meu sistema atual?')).toBeInTheDocument()
    expect(screen.queryByText('Funciona no telemóvel?')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Pesquisar nas perguntas' }), { target: { value: 'zzzz' } })
    expect(await screen.findByText('Nenhuma pergunta encontrada')).toBeInTheDocument()
    cleanup()
    renderAt('/contacto')
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar mensagem' }))
    expect(await screen.findByText('Indique o seu nome.')).toBeInTheDocument()
    expect(screen.getByText('Escolha um assunto.')).toBeInTheDocument()
  })

  it('FAQ, termos, privacidade e contacto estão acessíveis sem sessão', async () => {
    renderAt('/faq')
    expect(await screen.findByRole('heading', { level: 1, name: 'Como podemos ajudar?' })).toBeInTheDocument()
    cleanup()
    renderAt('/termos')
    expect(await screen.findByRole('heading', { name: 'Termos de utilização' })).toBeInTheDocument()
    cleanup()
    renderAt('/privacidade')
    expect(await screen.findByRole('heading', { name: 'Política de privacidade' })).toBeInTheDocument()
    cleanup()
    renderAt('/contacto')
    expect(await screen.findByRole('heading', { level: 1, name: 'Fale com a nossa equipa.' })).toBeInTheDocument()
  })
})
