import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { z } from 'zod'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { PasswordInput } from '@/components/ui/Input'
import { FormError } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { errorMessage, isAppError } from '@/lib/errors'
import { PASSWORD_MIN_LENGTH } from '@/lib/policy'
import { roleDescription, roleLabel } from '@/lib/platform'
import { adminAuthService } from '@/services/adminAuth.service'

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Introduza a palavra-passe atual.'),
    password: z.string().min(PASSWORD_MIN_LENGTH, `Use pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`),
    confirmPassword: z.string().min(1, 'Confirme a palavra-passe.'),
  })
  .refine((d) => d.password === d.confirmPassword, { message: 'As palavras-passe não coincidem.', path: ['confirmPassword'] })
type FormValues = z.infer<typeof schema>

/** A conta de administrador em sessão (`/admin/account`, ADR-041): papel e mudança de palavra-passe. */
export function AdminAccountPage() {
  usePageTitle('A minha conta')
  const { admin } = useAdminAuth()
  const toast = useToast()
  const [formError, setFormError] = useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { currentPassword: '', password: '', confirmPassword: '' } })

  async function onSubmit({ currentPassword, password }: FormValues) {
    setFormError(null)
    try {
      await adminAuthService.changePassword(currentPassword, password)
    } catch (error) {
      setFormError(isAppError(error, 'INVALID_CREDENTIALS') ? 'A palavra-passe atual não está certa.' : errorMessage(error))
      return
    }
    reset()
    toast.show('Palavra-passe alterada. As outras sessões foram terminadas.')
  }

  if (!admin) return null

  return (
    <>
      <h1 className="text-xl font-semibold">A minha conta</h1>
      <Card className="flex flex-col gap-1">
        <p className="font-medium">{admin.name}</p>
        <p className="text-sm text-muted">{admin.email}</p>
        <p className="mt-2 text-sm">
          {roleLabel[admin.role]}. {roleDescription[admin.role]}
        </p>
      </Card>
      <Card>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
          <h2 className="font-semibold">Mudar a palavra-passe</h2>
          <PasswordInput label="Palavra-passe atual" autoComplete="current-password" error={errors.currentPassword?.message} {...register('currentPassword')} />
          <PasswordInput
            label="Nova palavra-passe"
            autoComplete="new-password"
            hint={`Pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`}
            error={errors.password?.message}
            {...register('password')}
          />
          <PasswordInput label="Confirmar nova palavra-passe" autoComplete="new-password" error={errors.confirmPassword?.message} {...register('confirmPassword')} />
          <FormError message={formError} />
          <Button type="submit" loading={isSubmitting}>
            Guardar
          </Button>
        </form>
      </Card>
    </>
  )
}
