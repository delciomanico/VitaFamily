import { useEffect, useState } from 'react'
import { Sheet } from '@/components/app/Sheet'
import { Button } from '@/components/ui/Button'
import { onServiceDisabled } from '@/lib/serviceDisabled'
import { platformService } from '@/services/platform.service'

/** Abre quando o servidor recusa um pedido porque o administrador desligou o recurso (ADR-040). */
export function ServiceUnavailableSheet() {
  const [notice, setNotice] = useState<{ message: string | undefined } | null>(null)
  useEffect(
    () =>
      onServiceDisabled((message) => {
        platformService.invalidate() // os avisos dos ecrãs voltam a ler o estado atual
        setNotice({ message })
      }),
    [],
  )
  if (!notice) return null
  const close = () => setNotice(null)
  return (
    <Sheet
      open
      onClose={close}
      title="Recurso temporariamente indisponível"
      description={notice.message ?? 'Voltará em breve. Tente mais tarde.'}
      footer={
        <Button size="xl" fullWidth onClick={close}>
          Entendi
        </Button>
      }
    />
  )
}
