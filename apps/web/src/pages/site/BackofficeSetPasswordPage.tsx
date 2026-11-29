import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLocation, useNavigate } from 'react-router-dom'
import { Mail } from 'lucide-react'
import { z } from 'zod'
import { AuthFooter, AuthScreen } from '@/components/layout/AuthScreen'
import { Button } from '@/components/ui/Button'
import { Input, PasswordInput } from '@/components/ui/Input'
import { FormError } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { errorMessage, isAppError } from '@/lib/errors'
import { PASSWORD_MIN_LENGTH } from '@/lib/policy'
import { paths } from '@/routes/paths'
import { adminAuthService } from '@/services/adminAuth.service'

const schema = z
  .object({
    email: z.email('Introduza um e-mail válido.'),
    code: z.string().trim().min(1, 'Introduza o código da ligação recebida por e-mail.'),
    password: z.string().min(PASSWORD_MIN_LENGTH, `Use pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`),
    confirmPassword: z.string().min(1, 'Confirme a palavra-passe.'),
  })
  .refine((d) => d.password === d.confirmPassword, { message: 'As palavras-passe não coincidem.', path: ['confirmPassword'] })
type FormValues = z.infer<typeof schema>

/** Convite ou recuperação (ADR-041): a ligação traz e-mail e código no fragmento, que não é enviado ao servidor. */
export function BackofficeSetPasswordPage() {
  usePageTitle('Definir palavra-passe')
  const location = useLocation()
  const navigate = useNavigate()
  const toast = useToast()
  const { admin, logout } = useAdminAuth()
  // Lido uma vez: a seguir o fragmento sai da barra de endereço e do histórico.
  const [fromLink] = useState(() => {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''))
    return { email: params.get('email') ?? '', code: params.get('codigo') ?? '' }
  })
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { ...fromLink, password: '', confirmPassword: '' } })

  useEffect(() => {
    if (location.hash) navigate(location.pathname, { replace: true })
  }, [location.hash, location.pathname, navigate])

  async function onSubmit({ email, code, password }: FormValues) {
    setFormError(null)
    try {
      await adminAuthService.setPassword(email, code.trim(), password)
    } catch (error) {
      setFormError(isAppError(error, 'NOT_FOUND') ? 'A ligação expirou ou já foi usada. Peça uma nova.' : errorMessage(error))
      return
    }
    // Se outra conta de administrador estiver aberta neste navegador, sai para entrar com a nova.
    if (admin) await logout()
    toast.show('Palavra-passe definida. Entre no backoffice.')
    navigate(paths.backofficeLogin)
  }

  return (
    <AuthScreen
      title="Definir palavra-passe"
      description="Palavra-passe da sua conta de administrador, separada das contas de família e de profissional."
      backTo={paths.backofficeLogin}
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-1 flex-col">
        <div className="flex flex-col gap-4">
          <Input label="E-mail" type="email" icon={Mail} autoComplete="username" error={errors.email?.message} {...register('email')} />
          {!fromLink.code && <Input label="Código da ligação" autoComplete="one-time-code" error={errors.code?.message} {...register('code')} />}
          <PasswordInput
            label="Nova palavra-passe"
            autoComplete="new-password"
            hint={`Pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`}
            error={errors.password?.message}
            {...register('password')}
          />
          <PasswordInput label="Confirmar palavra-passe" autoComplete="new-password" error={errors.confirmPassword?.message} {...register('confirmPassword')} />
          <FormError message={formError} />
        </div>
        <AuthFooter>
          <Button type="submit" size="lg" fullWidth loading={isSubmitting}>
            Guardar palavra-passe
          </Button>
        </AuthFooter>
      </form>
    </AuthScreen>
  )
}
