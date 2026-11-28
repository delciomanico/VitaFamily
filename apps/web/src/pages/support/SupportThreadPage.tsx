import { useParams } from 'react-router-dom'
import { MessageCircle } from 'lucide-react'
import { Page } from '@/components/layout/Page'
import { SupportChat } from '@/components/support/SupportChat'
import { Badge } from '@/components/ui/Badge'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states'
import { useAuth } from '@/contexts/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { isAppError } from '@/lib/errors'
import { paths } from '@/routes/paths'
import { supportService } from '@/services/support.service'

export function SupportThreadPage() {
  const { threadId = '' } = useParams()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const { state, reload } = useAsync(() => supportService.getThread(userId, threadId), [userId, threadId])

  return (
    <Page title="Conversa de apoio" backTo={paths.support}>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' &&
        (isAppError(state.error, 'NOT_FOUND') ? <EmptyState icon={MessageCircle} title="Não encontrámos esta conversa" /> : <ErrorState onRetry={reload} />)}
      {state.status === 'success' && (
        <>
          <div className="flex items-start justify-between gap-3">
            <h2 className="min-w-0 font-semibold break-words">{state.data.subject}</h2>
            {state.data.status === 'CLOSED' && <Badge>Fechada</Badge>}
          </div>
          <SupportChat
            side="USER"
            threadId={threadId}
            closed={state.data.status === 'CLOSED'}
            closedHint="Esta conversa foi fechada pela equipa. Se precisar, abra um novo pedido."
            load={() => supportService.messages(userId, threadId)}
            send={(body, clientMessageId) => supportService.send(userId, threadId, { body, clientMessageId })}
            markRead={(seq) => supportService.markRead(userId, threadId, seq)}
            refreshMs={20_000}
          />
        </>
      )}
    </Page>
  )
}
