import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MessageCircle } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states'
import { useAsync } from '@/hooks/useAsync'
import { formatWhen } from '@/lib/format'
import { paths } from '@/routes/paths'
import { adminPlatformService } from '@/services/adminPlatform.service'

type Filter = 'unread' | 'open' | 'all'

/** Fila de apoio (`/admin/support-threads`, BR-SUP-05). Para abrir uma conversa nova: Contas → detalhe → Enviar mensagem. */
export function AdminSupportPage() {
  const [filter, setFilter] = useState<Filter>('unread')
  const { state, reload } = useAsync(
    () => adminPlatformService.listThreads(filter === 'unread' ? { unread: true } : filter === 'open' ? { status: 'OPEN' } : {}),
    [filter],
  )

  return (
    <>
      <h1 className="text-xl font-semibold">Apoio</h1>
      <p className="text-sm text-muted">Para escrever a alguém, abra a conta em «Contas» e toque em «Enviar mensagem».</p>
      <Tabs<Filter>
        label="Filtrar conversas"
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'unread', label: 'Por ler' },
          { value: 'open', label: 'Abertas' },
          { value: 'all', label: 'Todas' },
        ]}
      />
      {state.status === 'loading' && <LoadingState rows={4} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' &&
        (state.data.items.length === 0 ? (
          <EmptyState icon={MessageCircle} title="Sem conversas." />
        ) : (
          <Card className="divide-y divide-border py-1">
            {state.data.items.map((thread) => (
              <Link key={thread.id} to={paths.adminSupportThread(thread.id)} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{thread.subject}</span>
                  <span className="block truncate text-sm text-muted">
                    {thread.user.name} · {thread.user.email} · {formatWhen(thread.lastMessageAt)}
                  </span>
                </span>
                {thread.unreadCount > 0 ? (
                  <Badge tone="warning" dot>
                    {thread.unreadCount} por ler
                  </Badge>
                ) : (
                  <Badge tone={thread.status === 'OPEN' ? 'success' : undefined}>{thread.status === 'OPEN' ? 'Aberta' : 'Fechada'}</Badge>
                )}
              </Link>
            ))}
          </Card>
        ))}
    </>
  )
}
