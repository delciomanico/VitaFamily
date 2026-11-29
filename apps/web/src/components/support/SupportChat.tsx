import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { RefreshCw, Send } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { errorMessage } from '@/lib/errors'
import { formatWhen } from '@/lib/format'
import { SUPPORT_LIMITS, type SupportMessage, type SupportMessagePage, type SupportSide } from '@/types/platform'

interface SupportChatProps {
  /** De que lado está quem vê. */
  side: SupportSide
  threadId: string
  closed: boolean
  closedHint: string
  load: () => Promise<SupportMessagePage>
  send: (body: string, clientMessageId: string) => Promise<unknown>
  markRead: (seq: number) => Promise<unknown>
  /** Intervalo de atualização automática. Ausente: só manual (a leitura pela equipa fica registada em auditoria). */
  refreshMs?: number
  onChanged?: () => void
}

/** Fio de uma conversa de apoio (ADR-040), igual para o utilizador e para a equipa. */
export function SupportChat({ side, threadId, closed, closedHint, load, send, markRead, refreshMs, onChanged }: SupportChatProps) {
  const [messages, setMessages] = useState<SupportMessage[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** O mesmo identificador em cada nova tentativa do mesmo texto: o servidor não duplica. */
  const pendingId = useRef<string | null>(null)
  const readUpTo = useRef(0)
  const end = useRef<HTMLLIElement>(null)
  const callbacks = useRef({ load, markRead, onChanged })
  callbacks.current = { load, markRead, onChanged }

  const refresh = useCallback(async () => {
    try {
      const page = await callbacks.current.load()
      setMessages(page.items)
      setLoadFailed(false)
      const last = page.items.at(-1)?.seq ?? 0
      if (last > readUpTo.current) {
        readUpTo.current = last
        await callbacks.current.markRead(last)
        callbacks.current.onChanged?.()
      }
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    readUpTo.current = 0
    setMessages(null)
    void refresh()
    if (!refreshMs) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, refreshMs)
    return () => window.clearInterval(timer)
  }, [threadId, refreshMs, refresh])

  const count = messages?.length ?? 0
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' })
  }, [count])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    setError(null)
    pendingId.current ??= crypto.randomUUID()
    try {
      await send(body, pendingId.current)
      pendingId.current = null
      setText('')
      await refresh()
      callbacks.current.onChanged?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  if (!messages) return loadFailed ? <ErrorState onRetry={() => void refresh()} /> : <LoadingState rows={3} />

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button variant="secondary" size="sm" onClick={() => void refresh()} icon={<RefreshCw className="size-4" aria-hidden />}>
          Atualizar
        </Button>
      </div>
      <ol aria-label="Mensagens" aria-live="polite" className="flex flex-col gap-2">
        {messages.map((message) => {
          const mine = message.side === side
          return (
            <li key={message.id} className={cn('flex flex-col gap-1', mine ? 'items-end' : 'items-start')}>
              <p
                className={cn(
                  'max-w-[85%] rounded-2xl px-4 py-2.5 break-words whitespace-pre-wrap',
                  mine ? 'bg-primary text-primary-foreground' : 'bg-surface shadow-card',
                )}
              >
                {message.body}
              </p>
              <span className="text-xs text-muted">
                {mine ? 'Você' : message.side === 'ADMIN' ? 'Equipa Vita' : 'Utilizador'} · {formatWhen(message.createdAt)}
              </span>
            </li>
          )
        })}
        <li ref={end} aria-hidden />
      </ol>
      {loadFailed && <p className="text-sm text-muted">Não foi possível atualizar agora.</p>}
      {closed ? (
        <p className="rounded-xl bg-surface-muted px-4 py-3 text-sm text-muted">{closedHint}</p>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2">
          <Textarea
            label="Mensagem"
            hint="Não escreva dados de saúde: a equipa de apoio não precisa deles."
            maxLength={SUPPORT_LIMITS.bodyMax}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              pendingId.current = null
              setError(null)
            }}
          />
          <FormError message={error} />
          <Button type="submit" loading={sending} disabled={!text.trim()} icon={<Send className="size-4" aria-hidden />}>
            Enviar
          </Button>
        </form>
      )}
    </div>
  )
}
