import { useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Textarea } from '@/components/ui/Textarea'
import { FormError } from '@/components/ui/states'
import { errorMessage } from '@/lib/errors'
import { SUPPORT_LIMITS } from '@/types/platform'

interface NewThreadModalProps {
  title: string
  description: string
  onClose: () => void
  /** Cria a conversa; devolve o seu identificador. */
  create: (input: { subject: string; body: string; clientMessageId: string }) => Promise<{ id: string }>
  onCreated: (threadId: string) => void
}

/** Nova conversa de apoio: o utilizador pede ajuda, ou a equipa escreve a alguém. */
export function NewThreadModal({ title, description, onClose, create, onCreated }: NewThreadModalProps) {
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const clientId = useRef<string>(crypto.randomUUID())

  async function submit() {
    if (subject.trim().length < SUPPORT_LIMITS.subjectMin) return setError('Escreva um assunto (pelo menos 3 letras).')
    if (!body.trim()) return setError('Escreva a mensagem.')
    setSaving(true)
    try {
      const thread = await create({ subject: subject.trim(), body: body.trim(), clientMessageId: clientId.current })
      onCreated(thread.id)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            Enviar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label="Assunto"
          maxLength={SUPPORT_LIMITS.subjectMax}
          value={subject}
          onChange={(event) => {
            setSubject(event.target.value)
            setError(null)
          }}
        />
        <Textarea
          label="Mensagem"
          rows={5}
          maxLength={SUPPORT_LIMITS.bodyMax}
          value={body}
          onChange={(event) => {
            setBody(event.target.value)
            setError(null)
          }}
        />
        <FormError message={error} />
      </div>
    </Modal>
  )
}
