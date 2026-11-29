import { useEffect, useState } from 'react'
import { platformService } from '@/services/platform.service'
import type { ServiceKey, ServiceState } from '@/types/platform'

/** O recurso, quando o administrador o desligou (ADR-040); `null` enquanto ligado ou sem resposta. */
export function useDisabledService(service: ServiceKey): ServiceState | null {
  const [disabled, setDisabled] = useState<ServiceState | null>(null)
  useEffect(() => {
    let active = true
    void platformService.disabledService(service).then((value) => active && setDisabled(value))
    return () => {
      active = false
    }
  }, [service])
  return disabled
}
