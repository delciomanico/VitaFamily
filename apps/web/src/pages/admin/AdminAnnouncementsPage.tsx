import { useRef, useState } from 'react'
import { Megaphone, Plus, Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Switch } from '@/components/ui/Switch'
import { Textarea } from '@/components/ui/Textarea'
import { EmptyState, ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAdminAccess } from '@/components/layout/AdminAccess'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/errors'
import { formatCount, formatWhen } from '@/lib/format'
import { audienceLabel } from '@/lib/platform'
import { adminService } from '@/services/admin.service'
import { adminPlatformService } from '@/services/adminPlatform.service'
import { ADMIN_SEARCH_MIN, type AdminUser } from '@/types/admin'
import { SUPPORT_LIMITS, type AnnouncementAudience } from '@/types/platform'

function RecipientPicker({ selected, onChange }: { selected: AdminUser[]; onChange: (users: AdminUser[]) => void }) {
  const [term, setTerm] = useState('')
  const query = term.trim().length >= ADMIN_SEARCH_MIN ? term.trim() : ''
  const { state } = useAsync(() => (query ? adminService.listUsers(undefined, query) : Promise.resolve({ items: [], nextCursor: null })), [query])
  const chosen = new Set(selected.map((u) => u.id))
  const found = state.status === 'success' ? state.data.items.filter((u) => !chosen.has(u.id) && u.status === 'ACTIVE').slice(0, 5) : []

  return (
    <div className="flex flex-col gap-2">
      <Input label="Procurar destinatário" type="search" icon={Search} placeholder="E-mail ou nome" value={term} onChange={(event) => setTerm(event.target.value)} />
      {found.map((user) => (
        <button
          key={user.id}
          type="button"
          onClick={() => {
            onChange([...selected, user])
            setTerm('')
          }}
          className="flex items-center justify-between gap-2 rounded-xl bg-surface-muted px-3 py-2 text-left text-sm"
        >
          <span className="min-w-0 truncate">
            {user.name} · {user.email}
          </span>
          <Plus className="size-4 shrink-0" aria-label="Adicionar" />
        </button>
      ))}
      {selected.length > 0 && (
        <ul aria-label="Destinatários escolhidos" className="flex flex-wrap gap-2">
          {selected.map((user) => (
            <li key={user.id} className="flex items-center gap-1 rounded-full bg-primary-soft px-3 py-1 text-sm">
              {user.email}
              <button type="button" aria-label={`Retirar ${user.email}`} onClick={() => onChange(selected.filter((u) => u.id !== user.id))}>
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function NewAnnouncementModal({ onClose, onSent }: { onClose: () => void; onSent: (recipients: number) => void }) {
  const { admin } = useAdminAuth()
  const { can } = useAdminAccess()
  const broadcast = can('broadcast')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [audience, setAudience] = useState<AnnouncementAudience>('SELECTED')
  const [selected, setSelected] = useState<AdminUser[]>([])
  const [push, setPush] = useState(true)
  const [email, setEmail] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)
  const requestId = useRef<string>(crypto.randomUUID())
  const audiences: AnnouncementAudience[] = broadcast ? ['SELECTED', 'ALL', 'FAMILY_ADMINS', 'WITHOUT_FAMILY'] : ['SELECTED']

  function review() {
    if (title.trim().length < 3) return setError('Escreva um título (pelo menos 3 letras).')
    if (!body.trim()) return setError('Escreva o texto do aviso.')
    if (audience === 'SELECTED' && selected.length === 0) return setError('Escolha pelo menos um destinatário.')
    setError(null)
    setConfirming(true)
  }

  async function send() {
    setSending(true)
    try {
      const sent = await adminPlatformService.createAnnouncement(admin?.userId ?? '', {
        title: title.trim(),
        body: body.trim(),
        audience,
        ...(audience === 'SELECTED' ? { userIds: selected.map((u) => u.id) } : {}),
        push,
        email,
        clientRequestId: requestId.current,
      })
      onSent(sent.recipientCount)
    } catch (err) {
      setError(errorMessage(err))
      setConfirming(false)
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={confirming ? 'Confirmar envio' : 'Novo aviso'}
      description={
        confirming
          ? `Para: ${audience === 'SELECTED' ? formatCount(selected.length, 'pessoa', 'pessoas') : audienceLabel[audience]}. Depois de enviado não se pode apagar nem corrigir.`
          : 'Aparece na app de cada destinatário. Não escreva dados de saúde.'
      }
      footer={
        confirming ? (
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={sending}>
              Corrigir
            </Button>
            <Button onClick={() => void send()} loading={sending}>
              Enviar agora
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={review}>Rever</Button>
          </>
        )
      }
    >
      {confirming ? (
        <Card className="flex flex-col gap-1">
          <p className="font-semibold break-words">{title}</p>
          <p className="text-sm break-words whitespace-pre-wrap">{body}</p>
          <p className="text-xs text-muted">Na app{push ? ' · notificação' : ''}{email ? ' · e-mail' : ''}</p>
        </Card>
      ) : (
        <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto">
          <Input label="Título" maxLength={SUPPORT_LIMITS.titleMax} value={title} onChange={(event) => setTitle(event.target.value)} />
          <Textarea label="Texto" rows={4} maxLength={SUPPORT_LIMITS.announcementMax} value={body} onChange={(event) => setBody(event.target.value)} />
          <Select
            label="Destinatários"
            value={audience}
            onChange={(event) => setAudience(event.target.value as AnnouncementAudience)}
            options={audiences.map((value) => ({ value, label: audienceLabel[value] }))}
          />
          {audience === 'SELECTED' && <RecipientPicker selected={selected} onChange={setSelected} />}
          <div>
            <Switch label="Notificação no telemóvel" description="Só para quem a ativou." checked={push} onChange={setPush} />
            <Switch label="E-mail" description="Respeita as preferências de cada pessoa." checked={email} onChange={setEmail} />
          </div>
          <FormError message={error} />
        </div>
      )}
    </Modal>
  )
}

/** Avisos (`/admin/announcements`, BR-SUP-10..12) e o resultado da entrega. */
export function AdminAnnouncementsPage() {
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  const { state, reload } = useAsync(() => adminPlatformService.listAnnouncements(), [])

  return (
    <>
      <h1 className="text-xl font-semibold">Avisos</h1>
      <Button onClick={() => setCreating(true)} icon={<Plus className="size-4" aria-hidden />}>
        Novo aviso
      </Button>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' &&
        (state.data.items.length === 0 ? (
          <EmptyState icon={Megaphone} title="Ainda não enviou avisos." />
        ) : (
          state.data.items.map((a) => (
            <Card key={a.id} className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 font-semibold break-words">{a.title}</h2>
                <Badge>{audienceLabel[a.audience]}</Badge>
              </div>
              <p className="text-sm break-words whitespace-pre-wrap">{a.body}</p>
              <p className="text-sm text-muted">
                {formatWhen(a.createdAt)} · {formatCount(a.recipientCount, 'destinatário', 'destinatários')} · lido por {a.readCount}
                {a.push ? ` · notificações: ${a.pushSent} enviadas, ${a.pushFailed} falhadas` : ''}
                {a.email ? ` · e-mails: ${a.emailSent} enviados, ${a.emailFailed} falhados` : ''}
              </p>
            </Card>
          ))
        ))}
      {creating && (
        <NewAnnouncementModal
          onClose={() => setCreating(false)}
          onSent={(recipients) => {
            setCreating(false)
            toast.show(`Aviso enviado a ${formatCount(recipients, 'pessoa', 'pessoas')}.`)
            reload()
          }}
        />
      )}
    </>
  )
}
