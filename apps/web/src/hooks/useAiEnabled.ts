import { useEffect, useState } from 'react'
import { aiService } from '@/services/ai.service'
import { platformService } from '@/services/platform.service'
import type { AiProviderId } from '@/types/ai'

/**
 * `true` só quando o servidor tem o assistente ligado (M18, `AI_ASSISTANT_ENABLED`) e o administrador não o desligou (ADR-040); até saber,
 * `false` (nada aparece). Carregar a configuração aplica também os modelos escolhidos.
 */
export function useAiEnabled(): boolean {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    let active = true
    void Promise.all([aiService.isEnabled(), platformService.config()]).then(
      ([server, config]) => active && setEnabled(server && config?.ai.available !== false),
    )
    return () => {
      active = false
    }
  }, [])
  return enabled
}

/** Fornecedores desligados pelo administrador. Sem configuração: nenhum (o servidor decide). */
export function useDisabledAiProviders(): ReadonlySet<AiProviderId> {
  const [disabled, setDisabled] = useState<ReadonlySet<AiProviderId>>(new Set())
  useEffect(() => {
    let active = true
    void platformService.config().then((config) => {
      if (active && config) setDisabled(new Set(config.ai.providers.filter((p) => !p.enabled).map((p) => p.provider)))
    })
    return () => {
      active = false
    }
  }, [])
  return disabled
}
