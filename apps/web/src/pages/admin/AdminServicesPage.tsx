import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Modal } from '@/components/ui/Modal'
import { Switch } from '@/components/ui/Switch'
import { Textarea } from '@/components/ui/Textarea'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/errors'
import { formatWhen } from '@/lib/format'
import { serviceInfo } from '@/lib/platform'
import { adminPlatformService } from '@/services/adminPlatform.service'
import { platformService } from '@/services/platform.service'
import type { AdminServiceState } from '@/types/platform'

/** Ligar e desligar serviços (`/admin/settings/services`, BR-ADM-14/15). */
export function AdminServicesPage() {
  const toast = useToast()
  const { state, reload } = useAsync(() => adminPlatformService.listServices(), [])
  const [changed, setChanged] = useState<Record<string, AdminServiceState>>({})
  const [disabling, setDisabling] = useState<AdminServiceState | null>(null)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  async function apply(service: AdminServiceState, enabled: boolean, text: string | null) {
    setSaving(true)
    try {
      const next = await adminPlatformService.setService(service.key, enabled, text)
      setChanged((current) => ({ ...current, [next.key]: next }))
      platformService.invalidate()
      toast.show(`${serviceInfo[service.key].label}: ${enabled ? 'ligado' : 'desligado'}.`)
      setDisabling(null)
    } catch (error) {
      toast.show(errorMessage(error), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <h1 className="text-xl font-semibold">Serviços</h1>
      <p className="text-sm text-muted">
        Desligar impede ações novas em poucos segundos; o que já existe continua visível. Entrar, registos de saúde, medicação, lembretes e
        exportação de dados nunca se desligam.
      </p>
      {state.status === 'loading' && <LoadingState rows={5} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' && (
        <Card className="divide-y divide-border py-1">
          {state.data.map((original) => {
            const service = changed[original.key] ?? original
            const info = serviceInfo[service.key]
            return (
              <div key={service.key}>
                <Switch
                  label={info.label}
                  description={
                    service.serverBlocked
                      ? 'Desligado na configuração do servidor.'
                      : !service.enabled
                        ? `Desligado${service.updatedAt ? ` ${formatWhen(service.updatedAt)}` : ''}${service.message ? ` · «${service.message}»` : ''}`
                        : info.description
                  }
                  checked={service.enabled}
                  disabled={service.serverBlocked || saving}
                  onChange={(checked) => {
                    if (checked) return void apply(service, true, null)
                    setMessage('')
                    setDisabling(service)
                  }}
                />
              </div>
            )
          })}
        </Card>
      )}

      {disabling && (
        <Modal
          open
          onClose={() => setDisabling(null)}
          title={`Desligar «${serviceInfo[disabling.key].label}»?`}
          description={serviceInfo[disabling.key].description}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDisabling(null)}>
                Cancelar
              </Button>
              <Button variant="danger" loading={saving} onClick={() => void apply(disabling, false, message.trim() || null)}>
                Desligar
              </Button>
            </>
          }
        >
          <Textarea
            label="Mensagem para os utilizadores (opcional)"
            hint="Ex.: «Em manutenção até amanhã às 10h.»"
            maxLength={200}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Modal>
      )}
    </>
  )
}
