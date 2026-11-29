import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { SupportChat } from '@/components/support/SupportChat'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ErrorState, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/errors'
import { paths } from '@/routes/paths'
import { adminPlatformService } from '@/services/adminPlatform.service'
import type { AdminSupportThread } from '@/types/platform'

export function AdminSupportThreadPage() {
  const { threadId = '' } = useParams()
  const toast = useToast()
  const { state, reload } = useAsync(() => adminPlatformService.getThread(threadId), [threadId])
  // Fechar/reabrir atualiza só o cabeçalho, sem desmontar o fio.
  const [changed, setChanged] = useState<AdminSupportThread | null>(null)
  const [busy, setBusy] = useState(false)
  const thread = changed?.id === threadId ? changed : state.status === 'success' ? state.data : null

  async function setStatus(status: 'OPEN' | 'CLOSED') {
    setBusy(true)
    try {
      setChanged(await adminPlatformService.setThreadStatus(threadId, status))
      toast.show(status === 'CLOSED' ? 'Conversa fechada.' : 'Conversa reaberta.')
    } catch (error) {
      toast.show(errorMessage(error), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Link to={paths.adminSupport} className="flex items-center gap-1 text-sm font-medium text-primary">
        <ChevronLeft className="size-4" aria-hidden /> Apoio
      </Link>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {thread && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold break-words">{thread.subject}</h1>
              <p className="text-sm break-words text-muted">
                {thread.user.name} · {thread.user.email}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={thread.status === 'OPEN' ? 'success' : undefined}>{thread.status === 'OPEN' ? 'Aberta' : 'Fechada'}</Badge>
              <Button variant="secondary" size="sm" loading={busy} onClick={() => void setStatus(thread.status === 'OPEN' ? 'CLOSED' : 'OPEN')}>
                {thread.status === 'OPEN' ? 'Fechar conversa' : 'Reabrir'}
              </Button>
            </div>
          </div>
          <SupportChat
            side="ADMIN"
            threadId={threadId}
            closed={thread.status === 'CLOSED'}
            closedHint="Conversa fechada. Reabra-a para responder."
            load={() => adminPlatformService.messages(threadId)}
            send={(body, clientMessageId) => adminPlatformService.send(threadId, { body, clientMessageId })}
            markRead={(seq) => adminPlatformService.markRead(threadId, seq)}
          />
        </>
      )}
    </>
  )
}
