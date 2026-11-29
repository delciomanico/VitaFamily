import { useState } from 'react'
import { Sheet } from '@/components/app/Sheet'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { PasswordInput } from '@/components/ui/Input'
import { FormError } from '@/components/ui/states'
import { hasApiBackend } from '@/lib/apiClient'
import { errorMessage, isAppError } from '@/lib/errors'
import { keyStore } from '@/lib/ai/keyStore'
import { callProvider, ProviderError, providerLabel, type ProviderCredential, type ProviderInfo } from '@/lib/ai/providers'
import { CONSENT_VERSION, consentIntro, consentPoints, minorNotice, providerOwner } from '@/lib/ai/texts'
import { aiService, type AiMember } from '@/services/ai.service'

const BUSY_STATUSES = [429, 500, 502, 503, 504]

interface Props {
  open: boolean
  onClose: () => void
  provider: ProviderInfo
  member: AiMember
  familyId: string
  /** Dono da chave: fica guardada só para este utilizador. */
  userId: string
  /** Chamado depois de o consentimento ficar registado. */
  onConnected: () => void
}

/** Teste mínimo, sem dados de saúde. */
async function testConnection(provider: ProviderInfo['id'], credential: ProviderCredential): Promise<void> {
  try {
    await callProvider(provider, credential, { system: 'Responde apenas com a palavra: ok', user: 'ok' })
  } catch (error) {
    // «Ocupado» ou limite de pedidos: o fornecedor respondeu e aceitou a credencial, por isso a ligação fica feita.
    if (error instanceof ProviderError && error.status !== undefined && BUSY_STATUSES.includes(error.status)) return
    throw error
  }
}

/** Texto pt-PT para uma falha do teste de ligação (nunca inclui o corpo da resposta do fornecedor). */
function testMessage(error: unknown): string {
  if (isAppError(error, 'SERVICE_DISABLED')) return errorMessage(error)
  if (error instanceof ProviderError) {
    if (error.failure === 'AUTH') return `O fornecedor não aceitou a chave. Confirme-a e tente de novo.${error.status ? ` (código ${error.status})` : ''}`
    if (error.failure === 'FAILED' && error.status) return `O fornecedor recusou o pedido (código ${error.status}). Confirme a chave e o acesso ao modelo.`
    if (error.failure === 'QUOTA') return 'O fornecedor está ocupado. Tente daqui a pouco.'
    if (error.failure === 'NETWORK') return 'Não foi possível contactar o fornecedor. Verifique a ligação.'
  }
  return 'Não foi possível ligar. Tente de novo.'
}

/**
 * Ligar um fornecedor e consentir (UC-AI-01, BR-AI-01..03): o consentimento NOMEIA o fornecedor e diz que os dados saem da Vita Family. A chave só é
 * guardada (cifrada, neste aparelho) e o consentimento só é registado no servidor DEPOIS de a ligação ser testada com um pedido sem dados de saúde.
 */
export function ConnectSheet({ open, onClose, provider, member, familyId, userId, onConnected }: Props) {
  const [agreed, setAgreed] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  /** Passo em curso, para o utilizador saber o que está à espera. */
  const [step, setStep] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const label = providerLabel(provider.id)
  const who = member.isSelf ? 'os seus' : `os de ${member.name.split(' ')[0] ?? member.name}`

  async function connect() {
    setError(null)
    if (apiKey.trim().length < 8) return setError('Cole a chave de API completa.')
    setBusy(true)
    try {
      if (hasApiBackend()) {
        if (!keyStore().supported()) throw new Error('Este aparelho não permite guardar a chave com segurança.')
        setStep('A testar a ligação…')
        await testConnection(provider.id, { kind: 'apiKey', key: apiKey.trim() })
        await keyStore().save(userId, provider.id, apiKey.trim())
      }
      setStep('A guardar o consentimento…')
      await aiService.grantConsent(familyId, member.id, provider.id, CONSENT_VERSION)
      setApiKey('')
      setAgreed(false)
      onConnected()
    } catch (err) {
      setError(testMessage(err))
    } finally {
      setBusy(false)
      setStep(null)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Ligar ${label}`}
      description={consentIntro(label, providerOwner[provider.id], who)}
      stickyFooter
      footer={
        <>
          <Button size="xl" fullWidth loading={busy} disabled={!agreed} onClick={() => void connect()}>
            Ligar com esta chave
          </Button>
          <Button variant="ghost" size="lg" fullWidth onClick={onClose} disabled={busy}>
            Agora não
          </Button>
        </>
      }
    >
      <ul className="flex list-disc flex-col gap-2 ps-5 text-base">
        {consentPoints.map((point) => (
          <li key={point}>{point}</li>
        ))}
        {!member.isSelf && <li>{minorNotice}</li>}
      </ul>
      <div className="flex flex-col gap-2">
        {provider.keyUrl && (
          <a href={provider.keyUrl} target="_blank" rel="noopener noreferrer" className="text-base font-medium text-primary underline-offset-4 hover:underline">
            Criar a minha chave (abre o site do fornecedor)
          </a>
        )}
        <PasswordInput label="Chave de API" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" spellCheck={false} hint={provider.keyHelp} />
      </div>
      <Checkbox
        checked={agreed}
        onChange={(e) => setAgreed(e.target.checked)}
        label={`Li e aceito que os dados saiam da Vita Family para ${providerOwner[provider.id]}.`}
      />
      {step && (
        <p role="status" className="text-base text-muted">
          {step}
        </p>
      )}
      <FormError message={error} />
    </Sheet>
  )
}
