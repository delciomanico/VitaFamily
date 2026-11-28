import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { serviceInfo } from '@/lib/platform'
import { platformService } from '@/services/platform.service'
import type { ServiceKey, ServiceState } from '@/types/platform'

/** Aviso, no ecrã afetado, de que o administrador desligou o serviço (ADR-040). Nada aparece com ele ligado. */
export function ServiceNotice({ service }: { service: ServiceKey }) {
  const [disabled, setDisabled] = useState<ServiceState | null>(null)
  useEffect(() => {
    let active = true
    void platformService.disabledService(service).then((value) => active && setDisabled(value))
    return () => {
      active = false
    }
  }, [service])
  if (!disabled) return null
  return (
    <div role="status" className="flex items-start gap-3 rounded-2xl bg-sun-soft px-4 py-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        <strong className="block">{serviceInfo[service].label}: temporariamente indisponível</strong>
        {disabled.message ?? 'Voltará em breve.'}
      </p>
    </div>
  )
}
