import type { AdminRole, AnnouncementAudience, ServiceKey } from '@/types/platform'

/** Textos da administração (ADR-040). */
export const roleLabel: Record<AdminRole, string> = { SUPER_ADMIN: 'Super admin', SUPPORT: 'Suporte', MODERATOR: 'Moderador' }

export const roleDescription: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Tudo, incluindo administradores, serviços, IA e backups.',
  SUPPORT: 'Contas de utilizador, conversas de apoio e avisos a pessoas escolhidas.',
  MODERATOR: 'Clínicas, profissionais, especialidades, denúncias e disputas.',
}

export const serviceInfo: Record<ServiceKey, { label: string; description: string }> = {
  family_signup: { label: 'Registo de famílias', description: 'Criar contas novas, incluindo por convite.' },
  professional_signup: { label: 'Registo de profissionais', description: 'Criar contas de profissional.' },
  marketplace_search: { label: 'Pesquisa de profissionais', description: 'Procurar, comparar e ver perfis.' },
  marketplace_booking: { label: 'Novas marcações', description: 'Pedir consultas. As já feitas continuam.' },
  professional_messaging: { label: 'Mensagens com profissionais', description: 'Abrir conversas e enviar mensagens.' },
  record_sharing: { label: 'Partilha de registos', description: 'Criar partilhas novas. Revogar continua possível.' },
  document_upload: { label: 'Envio de documentos', description: 'Anexar ficheiros novos.' },
  ai_assistant: { label: 'Assistente de IA', description: 'Novas autorizações e análises. Desligar o consentimento continua possível.' },
  support_chat: { label: 'Pedidos de ajuda', description: 'Utilizadores escreverem à equipa. A equipa pode sempre escrever.' },
}

export const audienceLabel: Record<AnnouncementAudience, string> = {
  SELECTED: 'Pessoas escolhidas',
  ALL: 'Todos os utilizadores',
  FAMILY_ADMINS: 'Administradores de família',
  WITHOUT_FAMILY: 'Contas sem família',
}

export const backupErrorLabel: Record<string, string> = {
  NOT_CONFIGURED: 'Falta a frase-chave de encriptação no servidor.',
  DUMP_FAILED: 'A cópia da base de dados falhou. Veja os registos do serviço de backup.',
  INTERRUPTED: 'Interrompido por um reinício do serviço.',
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} ${units[unit]}`
}
