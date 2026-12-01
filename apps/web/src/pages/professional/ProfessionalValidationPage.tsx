import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { FileCheck2, ShieldCheck } from 'lucide-react'
import { ScreenHeader } from '@/components/app/ScreenHeader'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useAsync } from '@/hooks/useAsync'
import { useProfessionalProfile } from '@/hooks/useProfessionalProfile'
import { errorMessage, isAppError } from '@/lib/errors'
import { chooseManualValidation } from '@/lib/professionalApp'
import { paths } from '@/routes/paths'
import { professionalPortalService } from '@/services/professionalPortal.service'

const ORDER_NUMBER = /^\d{1,6}(-[A-Za-z])?$/

/** Mensagens concretas por causa; a API usa o mesmo texto para n.º inexistente, não inscrito e nome diferente (sem enumeração). */
function orderErrorMessage(error: unknown): string {
  if (isAppError(error, 'VALIDATION_ERROR')) {
    return 'Não foi possível validar com estes dados. Confirme o número e o seu nome completo como estão na carteira da Ordem, ou escolha a validação manual.'
  }
  if (isAppError(error, 'CONFLICT')) return 'Este número de Ordem já está ligado a outra conta. Se o número é seu, fale com o nosso suporte.'
  if (isAppError(error, 'SERVICE_UNAVAILABLE')) return 'A consulta à Ordem dos Médicos não está disponível agora. Tente mais tarde ou escolha a validação manual.'
  return errorMessage(error)
}

/**
 * Validação da conta (UC-MKT-63, ADR-042): duas vias — automática, para quem está inscrito na Ordem dos Médicos
 * de Angola (n.º de Ordem + nome + cidade; o perfil é preenchido com os dados da Ordem), ou manual, com
 * documentos e aprovação de um técnico da equipa.
 */
export function ProfessionalValidationPage() {
  usePageTitle('Validar a conta')
  const toast = useToast()
  const navigate = useNavigate()
  const { state, profile, reload } = useProfessionalProfile()
  const credentials = useAsync(() => professionalPortalService.listCredentials(), [])
  const [mode, setMode] = useState<'choose' | 'order'>('choose')
  const [orderNumber, setOrderNumber] = useState('')
  const [fullName, setFullName] = useState('')
  const [city, setCity] = useState('')
  const [errors, setErrors] = useState<{ orderNumber?: string; fullName?: string; city?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (state.status === 'loading') return <LoadingState rows={3} label="A preparar…" />
  if (state.status === 'error' || !profile) return <ErrorState onRetry={reload} />
  // Já validada (ou noutra fase): esta escolha só existe em `DRAFT`.
  if (profile.validationStatus !== 'DRAFT') return <Navigate to={paths.professional} replace />

  function chooseManual() {
    chooseManualValidation(profile!.id)
    navigate(paths.professional)
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setFormError(null)
    const next: typeof errors = {}
    if (!ORDER_NUMBER.test(orderNumber.trim())) next.orderNumber = 'Escreva o número como está na carteira, por exemplo 1234 ou 1234-A.'
    if (fullName.trim().split(/\s+/).filter((word) => word.length > 2).length < 2) next.fullName = 'Escreva o seu nome completo, como consta na Ordem.'
    if (city.trim().length < 2) next.city = 'Indique a cidade onde atende.'
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setSubmitting(true)
    try {
      await professionalPortalService.validateByOrder({ orderNumber: orderNumber.trim(), fullName: fullName.trim(), city: city.trim() })
      toast.show('Conta validada pela Ordem dos Médicos.')
      navigate(paths.professional, { replace: true })
    } catch (error) {
      setFormError(orderErrorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  if (mode === 'order') {
    if (credentials.state.status === 'loading') return <LoadingState rows={2} label="A preparar…" />
    if (credentials.state.status === 'error') return <ErrorState onRetry={credentials.reload} />
    const identity = credentials.state.data.filter((c) => c.kind === 'IDENTITY')
    const identityOk = identity.some((c) => c.scanStatus === 'CLEAN')
    // Segundo fator: o n.º de Ordem e o nome são públicos, por isso pede-se também o documento de identificação.
    if (!identityOk) {
      const pending = identity.some((c) => c.scanStatus === 'PENDING')
      return (
        <div className="flex flex-col gap-5">
          <ScreenHeader title="Primeiro, a sua identificação" backTo={paths.professionalValidation} backLabel="Voltar" subtitle="Um passo extra para proteger a sua conta." />
          <p className="text-base">
            O número de Ordem e o nome são públicos. Para ninguém se fazer passar por si, envie uma foto ou PDF do seu bilhete de identidade ou passaporte. Só a equipa de validação o pode abrir.
          </p>
          {pending ? (
            <p role="status" className="rounded-2xl bg-surface-muted px-4 py-3 text-base">
              O documento está a ser verificado. Volte a tocar em «Verificar agora» dentro de instantes.
            </p>
          ) : null}
          {pending ? (
            <Button size="xl" fullWidth onClick={credentials.reload}>
              Verificar agora
            </Button>
          ) : (
            <ButtonLink to={paths.professionalCredentialNew} size="xl" fullWidth>
              Enviar identificação
            </ButtonLink>
          )}
        </div>
      )
    }
    return (
      <div className="flex flex-col gap-5">
        <ScreenHeader title="Validar pela Ordem" backTo={paths.professionalValidation} backLabel="Voltar" subtitle="Usamos a consulta pública da Ordem dos Médicos de Angola." />
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
          <Input label="N.º de Ordem" hint="Como está na carteira, por exemplo 1234 ou 1234-A." inputMode="text" autoComplete="off" value={orderNumber} error={errors.orderNumber} onChange={(event) => setOrderNumber(event.target.value)} />
          <Input label="Nome completo" hint="Como consta na Ordem." autoComplete="name" value={fullName} error={errors.fullName} onChange={(event) => setFullName(event.target.value)} />
          <Input label="Cidade onde atende" autoComplete="address-level2" value={city} error={errors.city} onChange={(event) => setCity(event.target.value)} />
          <p className="text-base text-muted">Com a identificação enviada, se os dados conferirem, o seu nome e as suas especialidades são preenchidos com os da Ordem e a conta fica logo ativa.</p>
          <FormError message={formError} />
          <Button type="submit" size="xl" fullWidth loading={submitting}>
            Validar agora
          </Button>
          <Button type="button" variant="soft" size="xl" fullWidth onClick={chooseManual}>
            Prefiro enviar documentos
          </Button>
        </form>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <ScreenHeader title="Validar a conta" backTo={paths.professional} backLabel="Início" subtitle="Escolha como quer confirmar que é profissional." />
      <ul className="flex flex-col gap-4">
        <li className="flex flex-col gap-3 rounded-3xl bg-primary-soft p-5">
          <div className="flex items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-surface text-primary">
              <ShieldCheck className="size-7" aria-hidden />
            </span>
            <h2 className="text-lg font-semibold">Estou inscrito na Ordem dos Médicos</h2>
          </div>
          <p className="text-base">Escreva o seu número de Ordem. Confirmamos na Ordem e preenchemos o seu perfil. É imediato.</p>
          <Button size="xl" fullWidth onClick={() => setMode('order')}>
            Validar com o n.º de Ordem
          </Button>
        </li>
        <li className="flex flex-col gap-3 rounded-3xl border border-border bg-surface p-5">
          <div className="flex items-center gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary">
              <FileCheck2 className="size-7" aria-hidden />
            </span>
            <h2 className="text-lg font-semibold">Enviar documentos</h2>
          </div>
          <p className="text-base">Para outras profissões de saúde e bem-estar. Envia a identificação e o certificado; um técnico da equipa analisa e aprova.</p>
          <Button variant="soft" size="xl" fullWidth onClick={chooseManual}>
            Validar com documentos
          </Button>
        </li>
      </ul>
    </div>
  )
}
