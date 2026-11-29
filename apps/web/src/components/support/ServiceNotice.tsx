import { TriangleAlert } from 'lucide-react'
import { useDisabledService } from '@/hooks/useDisabledService'
import { serviceInfo } from '@/lib/platform'
import type { ServiceKey } from '@/types/platform'

/** Aviso, no ecrã afetado, de que o administrador desligou o serviço (ADR-040). Nada aparece com ele ligado. */
export function ServiceNotice({ service }: { service: ServiceKey }) {
  const disabled = useDisabledService(service)
  if (!disabled) return null
  return (
    <div role="status" className="flex items-start gap-3 rounded-2xl bg-sun-soft px-4 py-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        <strong className="block">Recurso temporariamente indisponível</strong>
        {serviceInfo[service].label}. {disabled.message ?? 'Voltará em breve.'}
      </p>
    </div>
  )
}
