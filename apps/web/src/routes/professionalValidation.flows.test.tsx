import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { ToastProvider } from '@/components/ui/Toast'
import { AuthProvider } from '@/contexts/AuthContext'
import { resetDb } from '@/mocks/db'
import { professionalDb, resetProfessionalDb } from '@/mocks/professionalDb'
import { routes } from './router'

/** Validação da conta do profissional (UC-MKT-63, ADR-042): conta de demonstração `pro_demo` (rascunho). */
function asProfessional(path: string, accountId = 'pro_demo') {
  window.sessionStorage.setItem('vf.professional.session.accountId', accountId)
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
/** Documento de identificação já enviado e sem vírus (segundo fator). */
const withIdentity = (id = 'pro_demo') =>
  professionalDb.professionals.find((p) => p.id === id)!.credentials.push({ id: 'cred_bi', kind: 'IDENTITY', scanStatus: 'CLEAN', contentType: 'application/pdf', sizeBytes: 1000, createdAt: new Date().toISOString(), ticks: 1, fileName: 'bi.pdf' })
const type = (label: string | RegExp, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  cleanup()
  resetDb()
  resetProfessionalDb()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe('validação da conta do profissional', () => {
  it('uma conta nova no Início é levada a escolher entre as duas vias', async () => {
    const router = asProfessional('/profissional')
    fireEvent.click(await screen.findByRole('link', { name: 'Escolher como validar' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/profissional/validacao'))
    expect(await screen.findByRole('heading', { name: 'Estou inscrito na Ordem dos Médicos' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Enviar documentos' })).toBeInTheDocument()
  })

  it('via automática: n.º de Ordem, nome e cidade validam e aprovam a conta com os dados da Ordem', async () => {
    withIdentity()
    const router = asProfessional('/profissional/validacao')
    fireEvent.click(await screen.findByRole('button', { name: 'Validar com o n.º de Ordem' }))
    type('N.º de Ordem', '1234')
    type('Nome completo', 'Joana Domingos')
    type('Cidade onde atende', 'Luanda')
    fireEvent.click(screen.getByRole('button', { name: 'Validar agora' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/profissional'))
    expect(await screen.findByRole('heading', { name: /^(Bom dia|Boa tarde|Boa noite), Joana$/ })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Valide a sua conta/)
  })

  it('dados que não conferem: mensagem única e nada muda', async () => {
    withIdentity()
    asProfessional('/profissional/validacao')
    fireEvent.click(await screen.findByRole('button', { name: 'Validar com o n.º de Ordem' }))
    type('N.º de Ordem', '1234')
    type('Nome completo', 'Maria Costa Santos')
    type('Cidade onde atende', 'Luanda')
    fireEvent.click(screen.getByRole('button', { name: 'Validar agora' }))
    expect(await screen.findByText(/Não foi possível validar com estes dados/)).toBeInTheDocument()
  })

  it('inscrição cancelada e n.º inexistente dão a mesma mensagem', async () => {
    for (const number of ['9999', '0001']) {
      cleanup()
      resetProfessionalDb()
      withIdentity()
      asProfessional('/profissional/validacao')
      fireEvent.click(await screen.findByRole('button', { name: 'Validar com o n.º de Ordem' }))
      type('N.º de Ordem', number)
      type('Nome completo', 'António Pedro Gonçalves')
      type('Cidade onde atende', 'Luanda')
      fireEvent.click(screen.getByRole('button', { name: 'Validar agora' }))
      expect(await screen.findByText(/Não foi possível validar com estes dados/)).toBeInTheDocument()
    }
  })

  it('campos inválidos são apontados antes de ir à Ordem', async () => {
    withIdentity()
    asProfessional('/profissional/validacao')
    fireEvent.click(await screen.findByRole('button', { name: 'Validar com o n.º de Ordem' }))
    type('N.º de Ordem', 'abc')
    fireEvent.click(screen.getByRole('button', { name: 'Validar agora' }))
    expect(await screen.findByText(/Escreva o número como está na carteira/)).toBeInTheDocument()
    expect(screen.getByText(/Escreva o seu nome completo/)).toBeInTheDocument()
  })

  it('sem documento de identificação pede-o primeiro (segundo fator) e não mostra o formulário', async () => {
    asProfessional('/profissional/validacao')
    fireEvent.click(await screen.findByRole('button', { name: 'Validar com o n.º de Ordem' }))
    expect(await screen.findByRole('link', { name: 'Enviar identificação' })).toHaveAttribute('href', '/profissional/credenciais/novo')
    expect(screen.queryByLabelText('N.º de Ordem')).not.toBeInTheDocument()
  })

  it('via manual: deixa de pedir a escolha e segue o fluxo de documentos', async () => {
    const router = asProfessional('/profissional/validacao')
    fireEvent.click(await screen.findByRole('button', { name: 'Validar com documentos' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/profissional'))
    expect(await screen.findByText('Complete o seu perfil')).toBeInTheDocument()
    expect(screen.queryByText('Valide a sua conta')).not.toBeInTheDocument()
  })

  it('uma conta já validada não vê a escolha', async () => {
    const router = asProfessional('/profissional/validacao', 'pro_aprovada')
    await waitFor(() => expect(router.state.location.pathname).toBe('/profissional'))
  })
})

describe('ocorrência da revalidação da Ordem (admin)', () => {
  it('a lista filtra as ocorrências e o detalhe mostra o aviso, sem cancelar o perfil', async () => {
    const record = professionalDb.professionals.find((p) => p.id === 'pro_aprovada')!
    record.orderAlert = { reason: 'NOT_FOUND', since: new Date().toISOString() }
    const { professionalAdminService } = await import('@/services/professionalAdmin.service')
    const all = await professionalAdminService.list({ status: 'APPROVED' })
    const only = await professionalAdminService.list({ status: 'APPROVED', orderAlert: true })
    expect(only.items.map((i) => i.id)).toEqual(['pro_aprovada'])
    expect(only.items.length).toBeLessThanOrEqual(all.items.length)
    const detail = await professionalAdminService.get('pro_aprovada')
    expect(detail.orderAlert?.reason).toBe('NOT_FOUND')
    expect(detail.validationStatus).toBe('APPROVED')
  })

  it('o técnico dispensa a ocorrência; sem ocorrência por tratar dá erro', async () => {
    const record = professionalDb.professionals.find((p) => p.id === 'pro_aprovada')!
    record.orderAlert = { reason: 'NO_RESPONSE', since: new Date().toISOString() }
    const { professionalAdminService } = await import('@/services/professionalAdmin.service')
    const after = await professionalAdminService.dismissOrderAlert('pro_aprovada')
    expect(after.orderAlert).toBeUndefined()
    expect(after.validationStatus).toBe('APPROVED')
    await expect(professionalAdminService.dismissOrderAlert('pro_aprovada')).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' })
  })
})
