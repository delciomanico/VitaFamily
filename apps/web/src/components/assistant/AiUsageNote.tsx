import { useAsync } from '@/hooks/useAsync'
import { aiService } from '@/services/ai.service'
import type { AiUsage } from '@/types/ai'

function waitText(seconds: number): string {
  if (seconds < 3600) {
    const minutes = Math.max(1, Math.ceil(seconds / 60))
    return minutes === 1 ? '1 minuto' : `${minutes} minutos`
  }
  const hours = Math.ceil(seconds / 3600)
  return hours === 1 ? '1 hora' : `${hours} horas`
}

function usageText({ daily, hourly }: AiUsage): string {
  if (daily.remaining === 0) return `Limite diário esgotado (${daily.limit} análises). Volte a tentar daqui a ${waitText(daily.retryAfterSeconds)}.`
  const today = `Limite diário na Vita: restam ${daily.remaining} de ${daily.limit} análises.`
  if (hourly.remaining === 0) return `${today} Atingiu o limite de ${hourly.limit} por hora: volte a tentar daqui a ${waitText(hourly.retryAfterSeconds)}.`
  return hourly.remaining < Math.min(daily.remaining, 6) ? `${today} Nesta hora restam ${hourly.remaining}.` : today
}

/**
 * Quanto o utilizador ainda pode pedir hoje (BR-AI-13). `refreshKey` muda depois de cada análise para voltar a ler. É o limite da Vita Family:
 * o do fornecedor de IA não é visível, e a nota diz isso. Sem resposta do servidor não se mostra nada.
 */
export function AiUsageNote({ refreshKey = 0 }: { refreshKey?: number }) {
  const { state } = useAsync(() => aiService.getUsage(), [refreshKey])
  if (state.status !== 'success') return null
  return (
    <p role="status" aria-label="Limite diário da IA" className="flex flex-col text-sm text-muted">
      <span className="font-medium">{usageText(state.data)}</span>
      <span>Conta as últimas 24 horas. A sua conta no fornecedor de IA tem o seu próprio limite, que pode acabar antes.</span>
    </p>
  )
}
