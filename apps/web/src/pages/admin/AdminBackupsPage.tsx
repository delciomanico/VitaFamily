import { useEffect, useState } from 'react'
import { DatabaseBackup } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Select'
import { Switch } from '@/components/ui/Switch'
import { EmptyState, ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage, isAppError } from '@/lib/errors'
import { formatWhen } from '@/lib/format'
import { backupErrorLabel, formatBytes } from '@/lib/platform'
import { adminPlatformService } from '@/services/adminPlatform.service'
import type { BackupOverview, BackupRun } from '@/types/platform'

const statusBadge: Record<BackupRun['status'], { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  REQUESTED: { label: 'Pedido', tone: 'warning' },
  RUNNING: { label: 'Em curso', tone: 'warning' },
  SUCCEEDED: { label: 'Concluído', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
}

/** Hora UTC mostrada também em Luanda (UTC+1, sem mudança de hora). */
const hourOptions = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${String((hour + 1) % 24).padStart(2, '0')}:00 (Luanda)` }))
const retentionOptions = [7, 14, 21, 30].map((days) => ({ value: String(days), label: `${days} dias` }))

/** Backups da base de dados (`/admin/backups`, BR-ADM-30..34). Sem restauro nem descarregamento, de propósito. */
export function AdminBackupsPage() {
  const toast = useToast()
  const first = useAsync(() => adminPlatformService.backupOverview(), [])
  const [data, setData] = useState<BackupOverview | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (first.state.status === 'success') setData(first.state.data)
  }, [first.state])

  const active = data?.runs.some((r) => r.status === 'REQUESTED' || r.status === 'RUNNING') ?? false

  const refresh = async () => {
    try {
      setData(await adminPlatformService.backupOverview())
    } catch {
      // Mantém o que está no ecrã; o próximo ciclo volta a tentar.
    }
  }

  // Enquanto há um backup pedido ou em curso, o estado atualiza-se sozinho.
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => window.clearInterval(timer)
  }, [active])

  async function request() {
    setRequesting(true)
    try {
      await adminPlatformService.requestBackup()
      toast.show('Backup pedido.')
      await refresh()
    } catch (err) {
      toast.show(isAppError(err, 'CONFLICT') ? 'Já há um backup pedido ou em curso.' : errorMessage(err), 'error')
      await refresh()
    } finally {
      setRequesting(false)
    }
  }

  async function saveSchedule(patch: Partial<BackupOverview['schedule']>) {
    if (!data) return
    setSaving(true)
    setError(null)
    try {
      await adminPlatformService.putBackupSchedule({ ...data.schedule, ...patch })
      toast.show('Horário guardado.')
      await refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  // Um valor guardado fora das opções propostas continua visível.
  const retention =
    data && !retentionOptions.some((o) => o.value === String(data.schedule.retentionDays))
      ? [...retentionOptions, { value: String(data.schedule.retentionDays), label: `${data.schedule.retentionDays} dias` }]
      : retentionOptions

  return (
    <>
      <h1 className="text-xl font-semibold">Backups</h1>
      {!data && first.state.status === 'loading' && <LoadingState rows={3} />}
      {!data && first.state.status === 'error' && <ErrorState onRetry={first.reload} />}
      {data && (
        <>
          {(!data.agent.online || !data.agent.configured || data.overdue) && (
            <div role="alert" className="flex flex-col gap-1 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
              {!data.agent.online && <p>O serviço de backup não está a responder: nenhum pedido será executado.</p>}
              {data.agent.online && !data.agent.configured && <p>Falta a frase-chave de encriptação no servidor (BACKUP_ENCRYPTION_PASSPHRASE).</p>}
              {data.overdue && <p>Não há nenhum backup concluído nas últimas 26 horas.</p>}
            </div>
          )}
          <Card className="flex flex-col gap-3">
            <p>
              <span className="block text-sm text-muted">Último backup concluído</span>
              <strong>{data.lastSuccessAt ? formatWhen(data.lastSuccessAt) : 'Nunca'}</strong>
            </p>
            <Button onClick={() => void request()} loading={requesting} disabled={active} icon={<DatabaseBackup className="size-4" aria-hidden />}>
              {active ? 'Backup em curso…' : 'Fazer backup agora'}
            </Button>
          </Card>

          <Card className="flex flex-col gap-3">
            <Switch label="Backup diário automático" checked={data.schedule.enabled} disabled={saving} onChange={(enabled) => void saveSchedule({ enabled })} />
            <Select label="Hora" value={String(data.schedule.hourUtc)} disabled={saving} options={hourOptions} onChange={(event) => void saveSchedule({ hourUtc: Number(event.target.value) })} />
            <Select
              label="Guardar durante"
              hint="No máximo 30 dias: o que as pessoas apagam tem de desaparecer também das cópias."
              value={String(data.schedule.retentionDays)}
              disabled={saving}
              options={retention}
              onChange={(event) => void saveSchedule({ retentionDays: Number(event.target.value) })}
            />
            <FormError message={error} />
          </Card>

          <p className="text-sm text-muted">
            Cobre só a base de dados, não os ficheiros enviados. Os backups ficam encriptados no servidor; o restauro é feito no servidor, por
            quem o administra.
          </p>

          <h2 className="text-sm font-semibold text-muted">Histórico</h2>
          {data.runs.length === 0 ? (
            <EmptyState icon={DatabaseBackup} title="Ainda sem backups." />
          ) : (
            <Card className="divide-y divide-border py-1">
              {data.runs.map((run) => (
                <div key={run.id} className="flex items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {formatWhen(run.requestedAt)} · {run.trigger === 'MANUAL' ? 'Manual' : 'Automático'}
                    </p>
                    <p className="text-sm break-words text-muted">
                      {run.status === 'FAILED'
                        ? (backupErrorLabel[run.errorCode ?? ''] ?? 'Erro desconhecido.')
                        : run.fileRemovedAt
                          ? 'Ficheiro apagado pelo prazo de conservação.'
                          : run.fileName
                            ? `${run.fileName} · ${formatBytes(run.sizeBytes ?? 0)}`
                            : 'À espera do serviço de backup.'}
                    </p>
                  </div>
                  <Badge tone={statusBadge[run.status].tone} dot>
                    {statusBadge[run.status].label}
                  </Badge>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
    </>
  )
}
