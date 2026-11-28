import { applyModelConfig } from '@/lib/ai/providers'
import { apiFetch, hasApiBackend } from '@/lib/apiClient'
import * as mock from '@/mocks/handlers/platform'
import type { PlatformConfig, ServiceKey, ServiceState } from '@/types/platform'

/**
 * Configuração pública da plataforma (ADR-040): serviços ligados e modelos de IA escolhidos pelo administrador. Guardada por pouco tempo.
 * Falha (rede, servidor antigo) ⇒ `null`: a app segue com os valores por omissão; quem manda é o servidor (`503 SERVICE_DISABLED`).
 */
const CACHE_MS = 30_000
let cached: { at: number; value: Promise<PlatformConfig | null> } | undefined

const load = (): Promise<PlatformConfig> => (hasApiBackend() ? apiFetch<PlatformConfig>('/platform/config', { auth: false }) : mock.platformConfig())

export const platformService = {
  config(): Promise<PlatformConfig | null> {
    if (!cached || Date.now() - cached.at > CACHE_MS) {
      const value = load().then(
        (config) => {
          applyModelConfig(config.ai.providers)
          return config
        },
        () => {
          cached = undefined
          return null
        },
      )
      cached = { at: Date.now(), value }
    }
    return cached.value
  },
  /** O serviço, só quando está desligado. */
  async disabledService(key: ServiceKey): Promise<ServiceState | null> {
    const config = await platformService.config()
    return config?.services.find((s) => s.key === key && !s.enabled) ?? null
  },
  invalidate(): void {
    cached = undefined
  },
}
