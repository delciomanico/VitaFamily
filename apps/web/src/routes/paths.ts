/** Caminhos da aplicação: único sítio onde as URLs são escritas. */
export const paths = {
  splash: '/',
  onboarding: '/onboarding',
  /** Ecrã único de entrada (família e profissional, separador `?tipo=`); `/login` e `/profissional/entrar` redirecionam. */
  login: '/entrar',
  loginLegacy: '/login',
  register: '/register',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  verify: '/verify',
  inviteAccept: '/invite/accept',

  /** Site público (F0.2): entrada, pedidos de acesso e páginas institucionais. */
  enter: '/entrar',
  backofficeLogin: '/backoffice',
  backofficeForgot: '/backoffice/recuperar',
  /** Convite e recuperação (ADR-041): e-mail e código vão no fragmento. */
  backofficeSetPassword: '/backoffice/definir-palavra-passe',
  requestAccess: (kind: 'clinica') => `/solicitar-acesso/${kind}`,
  requestAccessPattern: '/solicitar-acesso/:kind',
  partners: '/rede-de-prestadores',
  /** Endereço antigo da pesquisa de prestadores: redireciona. */
  partnersLegacy: '/parceiros',
  clinics: '/clinicas',
  /** Página pública para profissionais independentes (ADR-042). */
  professionals: '/profissionais',
  contact: '/contacto',
  faq: '/faq',
  termsPublic: '/termos',
  privacyPublic: '/privacidade',
  accountDeletion: '/eliminar-conta',

  setupFamily: '/setup/family',
  setupHealth: '/setup/health',
  setupMembers: '/setup/members',

  home: '/app',
  health: '/app/health',
  healthProfile: '/app/health/profile',
  prescriptions: '/app/health/prescriptions',
  prescriptionNew: '/app/health/prescriptions/new',
  prescription: (id: string) => `/app/health/prescriptions/${id}`,
  medications: '/app/health/medications',
  medication: (id: string) => `/app/health/medications/${id}`,
  examinations: '/app/health/examinations',
  examinationNew: '/app/health/examinations/new',
  examinationSchedule: '/app/health/examinations/schedule',
  /** M15 U: marcar o exame de um pedido (formulário existente pré-preenchido, BR-CLN-52). */
  examinationFromOrder: (order: { id: string; name: string; clinicId: string }, memberId: string) =>
    `/app/health/examinations/new?${new URLSearchParams({ examOrderId: order.id, name: order.name, clinicId: order.clinicId, memberId })}`,
  examination: (id: string) => `/app/health/examinations/${id}`,
  examinationHistory: (id: string) => `/app/health/examinations/${id}/history`,
  medicalHistory: '/app/health/history',

  appointments: '/app/appointments',
  appointmentNew: '/app/appointments/new',
  appointment: (id: string) => `/app/appointments/${id}`,
  appointmentReport: (id: string) => `/app/appointments/${id}/report`,

  family: '/app/family',
  familyMember: (id: string) => `/app/family/${id}`,
  familyMemberHistory: (id: string) => `/app/family/${id}/history`,

  watch: '/app/watch',
  watchConnect: '/app/watch/connect',
  watchMetric: (slug: string) => `/app/watch/${slug}`,

  alerts: '/app/alerts',
  /** Cartão do processo (fatia 5, ADR-036): estado simples e o que falta; aberto a partir de um alerta. */
  process: (memberId: string, processId: string) => `/app/processes/${memberId}/${processId}`,
  familyReport: '/app/reports/family',
  /** Resumo de saúde (M17): `?membro=<id|familia>&periodo=30|90|12m|custom&de&ate`. */
  healthSummary: '/app/reports/summary',
  assistant: '/app/assistant',
  assistantSymptoms: '/app/assistant/sintomas',
  preventiveReport: '/app/reports/preventive',
  preventiveReportOf: (memberId: string) => `/app/reports/preventive?membro=${memberId}`,
  /** Mercado de profissionais (MK2): descoberta e comparação. A pesquisa exige sessão de família. */
  marketplace: '/app/marketplace',
  marketplaceRanking: '/app/marketplace/como-ordenamos',
  marketplaceCompare: (ids: string[], specialtyId: string) => `/app/marketplace/comparar?${new URLSearchParams({ ids: ids.join(','), especialidade: specialtyId })}`,
  marketplaceProfessional: (id: string, specialtyId?: string) => `/app/marketplace/profissional/${id}${specialtyId ? `?especialidade=${specialtyId}` : ''}`,
  /** Conversas da família com profissionais (MK2). */
  messages: '/app/messages',
  messageThread: (memberId: string, conversationId: string) => `/app/messages/${memberId}/${conversationId}`,

  /** Marcações da família com profissionais (MK3). */
  bookings: '/app/bookings',
  booking: (memberId: string, bookingId: string) => `/app/bookings/${memberId}/${bookingId}`,
  /** Partilha do registo com um profissional, a partir de uma marcação confirmada (MK4). */
  shareCreate: (memberId: string, bookingId: string) => `/app/bookings/${memberId}/${bookingId}/partilhar`,
  shares: '/app/shares',
  share: (memberId: string, shareId: string) => `/app/shares/${memberId}/${shareId}`,

  settings: '/app/settings',
  settingsAccount: '/app/settings/account',
  settingsSecurity: '/app/settings/security',
  settingsFamily: '/app/settings/family',
  settingsSharing: '/app/settings/sharing',
  settingsNotifications: '/app/settings/notifications',
  settingsPrivacy: '/app/settings/privacy',
  settingsHelp: '/app/settings/help',
  settingsTerms: '/app/settings/terms',
  settingsPrivacyPolicy: '/app/settings/privacy-policy',

  // Portal da clínica parceira (D17/D18): login e sessão próprios, fora do fluxo da app (ADR-020).
  clinicLogin: '/clinic/login',
  clinic: '/clinic',
  clinicRequests: '/clinic/requests',
  clinicAgenda: '/clinic/agenda',
  clinicSlots: '/clinic/slots',
  clinicServices: '/clinic/services',
  clinicPatients: '/clinic/patients',
  clinicPatient: (id: string) => `/clinic/patients/${id}`,
  clinicExams: '/clinic/exams',
  clinicConsultationReport: (bookingId: string) => `/clinic/consultations/${bookingId}/report`,
  clinicExamResults: (examinationId: string) => `/clinic/exams/${examinationId}/results`,
  clinicReports: '/clinic/reports',
  clinicStaff: '/clinic/staff',
  clinicFinance: '/clinic/finance',
  clinicReceipt: (id: string) => `/clinic/finance/${id}`,
  clinicSettings: '/clinic/settings',
  clinicAudit: '/clinic/settings/audit',

  // Portal do profissional (MK1, ADR-037): login e sessão próprios, espaço de identidade separado.
  professionalLogin: '/entrar?tipo=profissional',
  professionalLoginLegacy: '/profissional/entrar',
  professionalRegister: '/profissional/registo',
  professionalVerify: '/profissional/verificar',
  professionalForgot: '/profissional/recuperar',
  professionalReset: '/profissional/repor',
  professional: '/profissional',
  /** Separador «Perfil» (lista de áreas); o passo a passo dos dados está em `professionalProfileEdit`. */
  professionalProfile: '/profissional/perfil',
  professionalProfileEdit: '/profissional/perfil/editar',
  /** Escolha da via de validação: automática pela Ordem dos Médicos ou manual com documentos (ADR-042). */
  professionalValidation: '/profissional/validacao',
  professionalCredentials: '/profissional/credenciais',
  professionalCredentialNew: '/profissional/credenciais/novo',
  professionalOffers: '/profissional/servicos',
  professionalOfferNew: '/profissional/servicos/novo',
  professionalSchedule: '/profissional/horarios',
  professionalScheduleNew: '/profissional/horarios/novo',
  professionalScheduleEdit: (ruleId: string) => `/profissional/horarios/${ruleId}/editar`,
  professionalTimeOffNew: '/profissional/horarios/pausa',
  professionalConversations: '/profissional/conversas',
  professionalConversation: (id: string) => `/profissional/conversas/${id}`,
  professionalBookings: '/profissional/marcacoes',
  professionalBooking: (id: string) => `/profissional/marcacoes/${id}`,
  professionalReviews: '/profissional/avaliacoes',
  /** Partilhas recebidas (MK4); `?marcacao=` filtra por marcação. */
  professionalShares: '/profissional/partilhas',
  professionalShare: (id: string) => `/profissional/partilhas/${id}`,
  /** Receita digital da marcação (MK4; só com a receita digital ligada). */
  professionalPrescription: (bookingId: string) => `/profissional/marcacoes/${bookingId}/receita`,

  // Área do Platform Admin: conta e sessão próprias (ADR-041), com entrada em `/backoffice`.
  admin: '/admin',
  adminAccount: '/admin/account',
  adminClinics: '/admin/clinics',
  adminProfessionals: '/admin/professionals',
  adminProfessional: (id: string) => `/admin/professionals/${id}`,
  adminSpecialties: '/admin/specialties',
  adminMessageReports: '/admin/message-reports',
  adminMessageReport: (id: string) => `/admin/message-reports/${id}`,
  adminPaymentDisputes: '/admin/payment-disputes',
  adminPaymentDispute: (proofId: string) => `/admin/payment-disputes/${proofId}`,
  adminReviewReports: '/admin/review-reports',
  adminReviewReport: (id: string) => `/admin/review-reports/${id}`,
  adminSupport: '/admin/support',
  adminSupportThread: (id: string) => `/admin/support/${id}`,
  adminAnnouncements: '/admin/announcements',
  adminAdmins: '/admin/admins',
  adminServices: '/admin/services',
  adminAi: '/admin/ai',
  adminBackups: '/admin/backups',
  /** «Ajuda e mensagens» (ADR-040): também é o destino das notificações push da equipa. Não exige família. */
  support: '/app/support',
  supportThread: (id: string) => `/app/support/${id}`,
} as const
