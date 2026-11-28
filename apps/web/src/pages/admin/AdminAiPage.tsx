import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Switch } from '@/components/ui/Switch'
import { ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAsync } from '@/hooks/useAsync'
import { providerLabel } from '@/lib/ai/providers'
import { errorMessage } from '@/lib/errors'
import { adminPlatformService } from '@/services/adminPlatform.service'
import { platformService } from '@/services/platform.service'
import type { AiProviderConfig } from '@/types/platform'

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

/** Fornecedores e modelos do assistente de IA (`/admin/settings/ai`, BR-ADM-16/17). A chave continua a ser de cada utilizador. */
export function AdminAiPage() {
  const toast = useToast()
  const { state, reload } = useAsync(() => adminPlatformService.getAiSettings(), [])
  const [providers, setProviders] = useState<AiProviderConfig[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (state.status === 'success') setProviders(state.data.providers)
  }, [state])

  const update = (provider: AiProviderConfig['provider'], patch: Partial<AiProviderConfig>) => {
    setError(null)
    setProviders((current) => current.map((p) => (p.provider === provider ? { ...p, ...patch } : p)))
  }

  async function save() {
    const cleaned = providers.map((p) => ({ ...p, model: p.model.trim(), fallbackModel: p.fallbackModel?.trim() || null }))
    const bad = cleaned.find((p) => !MODEL.test(p.model) || (p.fallbackModel !== null && !MODEL.test(p.fallbackModel)))
    if (bad) return setError(`${providerLabel(bad.provider)}: o nome do modelo só pode ter letras, números, ponto, hífen e sublinhado.`)
    setSaving(true)
    try {
      setProviders((await adminPlatformService.putAiSettings(cleaned)).providers)
      platformService.invalidate()
      toast.show('Modelos guardados.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <h1 className="text-xl font-semibold">Modelos de IA</h1>
      <p className="text-sm text-muted">
        Cada pessoa usa a sua própria conta ou chave e os dados não passam pelo servidor da Vita. Escreva o nome exatamente como o fornecedor o
        publica: um nome errado faz as análises falharem. Teste no assistente depois de mudar.
      </p>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' && (
        <>
          {!state.data.serverEnabled && (
            <p role="status" className="rounded-2xl bg-sun-soft px-4 py-3 text-sm">
              O assistente está desligado na configuração do servidor (AI_ASSISTANT_ENABLED). O que guardar aqui só terá efeito quando for
              ligado.
            </p>
          )}
          {providers.map((p) => (
            <Card key={p.provider} className="flex flex-col gap-3">
              <Switch label={providerLabel(p.provider)} checked={p.enabled} onChange={(enabled) => update(p.provider, { enabled })} />
              <Input
                label={`Modelo principal (${providerLabel(p.provider)})`}
                value={p.model}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => update(p.provider, { model: event.target.value })}
              />
              <Input
                label={`Modelo de reserva (${providerLabel(p.provider)})`}
                hint="Opcional: usado se o principal estiver sobrecarregado."
                value={p.fallbackModel ?? ''}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => update(p.provider, { fallbackModel: event.target.value || null })}
              />
            </Card>
          ))}
          <FormError message={error} />
          <Button onClick={() => void save()} loading={saving}>
            Guardar
          </Button>
        </>
      )}
    </>
  )
}
