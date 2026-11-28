import { useState, useSyncExternalStore } from 'react'
import { Sheet } from '@/components/app/Sheet'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { PasswordInput } from '@/components/ui/Input'
import { FormError } from '@/components/ui/states'
import { hasApiBackend } from '@/lib/apiClient'
import { cancelGoogleSignIn, googleSignInPending, requestGoogleToken, watchGoogleSignIn } from '@/lib/ai/google'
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
  if (error instanceof ProviderError) {
    if (error.failure === 'AUTH') return `O fornecedor não aceitou a chave. Confirme-a e tente de novo.${error.status ? ` (código ${error.status})` : ''}`
    if (error.failure === 'FAILED' && error.status) return `O fornecedor recusou o pedido (código ${error.status}). Confirme a chave e o acesso ao modelo.`
    if (error.failure === 'QUOTA') return 'O fornecedor está ocupado ou atingiu o limite de pedidos. Tente daqui a pouco.'
    if (error.failure === 'NETWORK') return 'Não foi possível contactar o fornecedor. Verifique a ligação.'
  }
  const message = error instanceof Error ? error.message : ''
  if (message === 'OAUTH_CANCELLED' || message === 'POPUP_BLOCKED') return 'A autorização da Google não foi concluída. Tente de novo.'
  if (message === 'GOOGLE_NOT_CONFIGURED') return 'A ligação com a Google ainda não está disponível.'
  return 'Não foi possível ligar. Tente de novo.'
}

/**
 * Ligar um fornecedor e consentir (UC-AI-01, BR-AI-01..03): o consentimento NOMEIA o fornecedor e diz que os dados saem da Vita Family. A chave só é
 * guardada (cifrada, neste aparelho) e o consentimento só é registado no servidor DEPOIS de a ligação ser testada com um pedido sem dados de saúde.
 */
export function ConnectSheet({ open, onClose, provider, member, familyId, onConnected }: Props) {
  const [agreed, setAgreed] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  /** Passo em curso, para o utilizador saber o que está à espera. */
  const [step, setStep] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const waitingGoogle = useSyncExternalStore(watchGoogleSignIn, googleSignInPending)
  const needsKey = provider.connect === 'apiKey'
  const label = providerLabel(provider.id)
  const who = member.isSelf ? 'os seus' : `os de ${member.name.split(' ')[0] ?? member.name}`

  function close() {
    cancelGoogleSignIn()
    onClose()
  }

  async function connect() {
    setError(null)
    if (needsKey && apiKey.trim().length < 8) return setError('Cole a chave de API completa.')
    setBusy(true)
    try {
      const real = hasApiBackend()
      if (needsKey) {
        if (real && !keyStore().supported()) throw new Error('Este aparelho não permite guardar a chave com segurança.')
        if (real) setStep('A testar a ligação…')
        if (real) await testConnection(provider.id, { kind: 'apiKey', key: apiKey.trim() })
        if (real) await keyStore().save(provider.id, apiKey.trim())
      } else if (real) {
        setStep('A aguardar a autorização da Google…')
        const token = await requestGoogleToken()
        setStep('A testar a ligação ao Gemini…')
        await testConnection(provider.id, { kind: 'token', token })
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
      onClose={close}
      title={`Ligar ${label}`}
      description={consentIntro(label, providerOwner[provider.id], who)}
      stickyFooter
      footer={
        <>
          <Button size="xl" fullWidth loading={busy} disabled={!agreed} onClick={() => void connect()}>
            {needsKey ? 'Ligar com esta chave' : 'Continuar com Google'}
          </Button>
          <Button variant="ghost" size="lg" fullWidth onClick={waitingGoogle ? cancelGoogleSignIn : close} disabled={busy && !waitingGoogle}>
            {waitingGoogle ? 'Cancelar' : 'Agora não'}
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
      {needsKey && (
        <div className="flex flex-col gap-2">
          <PasswordInput label="Chave de API" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" spellCheck={false} hint={provider.keyHelp} />
        </div>
      )}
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
