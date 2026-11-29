import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Mail } from 'lucide-react'
import { z } from 'zod'
import { AuthFooter, AuthScreen } from '@/components/layout/AuthScreen'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { FormError } from '@/components/ui/states'
import { usePageTitle } from '@/hooks/usePageTitle'
import { errorMessage } from '@/lib/errors'
import { paths } from '@/routes/paths'
import { adminAuthService } from '@/services/adminAuth.service'

const schema = z.object({ email: z.email('Introduza um e-mail válido.') })
type FormValues = z.infer<typeof schema>

/** Recuperação da palavra-passe do backoffice (ADR-041): resposta igual exista ou não a conta. */
export function BackofficeForgotPage() {
  usePageTitle('Recuperar palavra-passe')
  const [sent, setSent] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) })

  async function onSubmit({ email }: FormValues) {
    setFormError(null)
    try {
      await adminAuthService.forgotPassword(email)
      setSent(true)
    } catch (error) {
      setFormError(errorMessage(error))
    }
  }

  return (
    <AuthScreen
      title="Recuperar o acesso"
      description="Só muda a palavra-passe do backoffice. As contas de família e de profissional ficam como estão."
      backTo={paths.backofficeLogin}
    >
      {sent ? (
        <p role="status" className="rounded-md bg-surface-muted p-4">
          Se existir uma conta de administrador com esse e-mail, enviámos uma ligação para definir a nova palavra-passe.
        </p>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-1 flex-col">
          <div className="flex flex-col gap-4">
            <Input label="E-mail" type="email" icon={Mail} autoComplete="email" error={errors.email?.message} {...register('email')} />
            <FormError message={formError} />
          </div>
          <AuthFooter>
            <Button type="submit" size="lg" fullWidth loading={isSubmitting}>
              Enviar ligação
            </Button>
          </AuthFooter>
        </form>
      )}
    </AuthScreen>
  )
}
