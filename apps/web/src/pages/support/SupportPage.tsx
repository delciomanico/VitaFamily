import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Megaphone, MessageCircle, Plus } from 'lucide-react'
import { Page } from '@/components/layout/Page'
import { NewThreadModal } from '@/components/support/NewThreadModal'
import { ServiceNotice } from '@/components/support/ServiceNotice'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states'
import { useAuth } from '@/contexts/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { formatWhen } from '@/lib/format'
import { paths } from '@/routes/paths'
import { supportService } from '@/services/support.service'
import type { UserAnnouncement } from '@/types/platform'

type Tab = 'messages' | 'announcements'

function AnnouncementCard({ announcement, onOpen }: { announcement: UserAnnouncement; onOpen: () => void }) {
  const [open, setOpen] = useState(false)
  const unread = announcement.readAt === null
  return (
    <Card className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          if (!open && unread) onOpen()
        }}
        className="flex items-start gap-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold break-words">{announcement.title}</span>
          <span className="block text-sm text-muted">{formatWhen(announcement.createdAt)}</span>
        </span>
        {unread && (
          <Badge tone="warning" dot>
            Novo
          </Badge>
        )}
      </button>
      {open && <p className="break-words whitespace-pre-wrap">{announcement.body}</p>}
    </Card>
  )
}

/** «Ajuda e mensagens» (ADR-040): conversas com a equipa e avisos recebidos. Não exige família. */
export function SupportPage() {
  const { user, family } = useAuth()
  const navigate = useNavigate()
  const userId = user?.id ?? ''
  const [tab, setTab] = useState<Tab>('messages')
  const [creating, setCreating] = useState(false)
  const threads = useAsync(() => supportService.listThreads(userId), [userId])
  const announcements = useAsync(() => supportService.announcements(userId), [userId])
  // Lidos neste ecrã: o contador desce sem recarregar a lista (que fecharia o aviso aberto).
  const [read, setRead] = useState<string[]>([])

  const news = announcements.state.status === 'success' ? announcements.state.data.items : []
  const unreadNews = news.filter((a) => a.readAt === null && !read.includes(a.id)).length

  return (
    <Page title="Ajuda e mensagens" backTo={family ? paths.settings : paths.setupFamily}>
      <Tabs<Tab>
        label="Ajuda e mensagens"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'messages', label: 'Mensagens' },
          { value: 'announcements', label: unreadNews > 0 ? `Avisos (${unreadNews})` : 'Avisos' },
        ]}
      />

      {tab === 'messages' && (
        <section className="flex flex-col gap-3">
          <ServiceNotice service="support_chat" />
          <Button onClick={() => setCreating(true)} icon={<Plus className="size-4" aria-hidden />}>
            Pedir ajuda
          </Button>
          {threads.state.status === 'loading' && <LoadingState rows={3} />}
          {threads.state.status === 'error' && <ErrorState onRetry={threads.reload} />}
          {threads.state.status === 'success' &&
            (threads.state.data.items.length === 0 ? (
              <EmptyState icon={MessageCircle} title="Sem mensagens" description="Quando precisar, escreva à equipa Vita." />
            ) : (
              <Card className="divide-y divide-border py-1">
                {threads.state.data.items.map((thread) => (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => navigate(paths.supportThread(thread.id))}
                    className="flex w-full items-center gap-3 py-3 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{thread.subject}</span>
                      <span className="block text-sm text-muted">{formatWhen(thread.lastMessageAt)}</span>
                    </span>
                    {thread.unreadCount > 0 ? (
                      <Badge tone="warning" dot>
                        {thread.unreadCount} por ler
                      </Badge>
                    ) : thread.status === 'CLOSED' ? (
                      <Badge>Fechada</Badge>
                    ) : null}
                  </button>
                ))}
              </Card>
            ))}
        </section>
      )}

      {tab === 'announcements' && (
        <section className="flex flex-col gap-3">
          {announcements.state.status === 'loading' && <LoadingState rows={3} />}
          {announcements.state.status === 'error' && <ErrorState onRetry={announcements.reload} />}
          {announcements.state.status === 'success' &&
            (news.length === 0 ? (
              <EmptyState icon={Megaphone} title="Sem avisos" />
            ) : (
              news.map((announcement) => (
                <AnnouncementCard
                  key={announcement.id}
                  announcement={read.includes(announcement.id) ? { ...announcement, readAt: announcement.createdAt } : announcement}
                  onOpen={() => {
                    setRead((ids) => [...ids, announcement.id])
                    void supportService.readAnnouncement(userId, announcement.id).catch(() => undefined)
                  }}
                />
              ))
            ))}
        </section>
      )}

      {creating && (
        <NewThreadModal
          title="Pedir ajuda"
          description="A equipa Vita responde aqui. Não escreva dados de saúde."
          onClose={() => setCreating(false)}
          create={(input) => supportService.createThread(userId, input)}
          onCreated={(threadId) => navigate(paths.supportThread(threadId))}
        />
      )}
    </Page>
  )
}
