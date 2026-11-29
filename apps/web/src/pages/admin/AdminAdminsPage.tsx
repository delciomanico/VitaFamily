import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { ErrorState, FormError, LoadingState } from '@/components/ui/states'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/contexts/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage, isAppError } from '@/lib/errors'
import { roleDescription, roleLabel } from '@/lib/platform'
import { adminPlatformService } from '@/services/adminPlatform.service'
import type { AdminAccount, AdminRole } from '@/types/platform'

const roleOptions = (Object.keys(roleLabel) as AdminRole[]).map((value) => ({ value, label: roleLabel[value] }))

function addErrorMessage(error: unknown): string {
  if (isAppError(error, 'NOT_FOUND')) return 'Não há conta com esse e-mail. A pessoa tem de se registar primeiro.'
  if (isAppError(error, 'CONFLICT')) {
    return 'Não é possível: a conta já é de administrador, não está ativa ou pertence a uma família. Use uma conta dedicada.'
  }
  return errorMessage(error)
}

function AddAdminModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AdminRole>('SUPPORT')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (!email.includes('@')) return setError('Escreva o e-mail da conta.')
    setSaving(true)
    try {
      await adminPlatformService.createAdmin(email, role)
      onAdded()
    } catch (err) {
      setError(addErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Adicionar administrador"
      description="A conta tem de estar registada, com e-mail verificado e sem família."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            Adicionar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label="E-mail"
          type="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value)
            setError(null)
          }}
        />
        <Select label="Papel" hint={roleDescription[role]} value={role} onChange={(event) => setRole(event.target.value as AdminRole)} options={roleOptions} />
        <FormError message={error} />
      </div>
    </Modal>
  )
}

/** Administradores e papéis (`/admin/admins`, BR-ADM-10..13). Só Super admin. */
export function AdminAdminsPage() {
  const { user } = useAuth()
  const toast = useToast()
  const { state, reload } = useAsync(() => adminPlatformService.listAdmins(), [])
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<AdminAccount | null>(null)
  const [roleChange, setRoleChange] = useState<{ admin: AdminAccount; role: AdminRole } | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      toast.show(done)
      reload()
    } catch (error) {
      toast.show(errorMessage(error), 'error')
    } finally {
      setBusy(false)
      setRemoving(null)
      setRoleChange(null)
    }
  }

  return (
    <>
      <h1 className="text-xl font-semibold">Administradores</h1>
      <Button onClick={() => setAdding(true)} icon={<Plus className="size-4" aria-hidden />}>
        Adicionar
      </Button>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' &&
        state.data.map((admin) => {
          const self = admin.userId === user?.id
          return (
            <Card key={admin.userId} className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{admin.email}</p>
                  <p className="truncate text-sm text-muted">
                    {admin.name}
                    {self ? ' · A sua conta' : ''}
                  </p>
                </div>
                <Badge tone={admin.status === 'ACTIVE' ? 'success' : 'danger'}>{admin.status === 'ACTIVE' ? roleLabel[admin.role] : 'Suspensa'}</Badge>
              </div>
              {!self && (
                <div className="flex items-end gap-3">
                  <div className="min-w-0 flex-1">
                    <Select
                      label={`Papel de ${admin.email}`}
                      value={admin.role}
                      onChange={(event) => setRoleChange({ admin, role: event.target.value as AdminRole })}
                      options={roleOptions}
                    />
                  </div>
                  <Button variant="secondary" onClick={() => setRemoving(admin)} icon={<Trash2 className="size-4" aria-hidden />}>
                    Retirar
                  </Button>
                </div>
              )}
            </Card>
          )
        })}

      {adding && (
        <AddAdminModal
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false)
            toast.show('Administrador adicionado.')
            reload()
          }}
        />
      )}
      <ConfirmDialog
        open={roleChange !== null}
        title="Mudar o papel?"
        description={roleChange ? `${roleChange.admin.email} passa a ${roleLabel[roleChange.role]}. ${roleDescription[roleChange.role]}` : ''}
        confirmLabel="Mudar"
        loading={busy}
        onCancel={() => setRoleChange(null)}
        onConfirm={() =>
          roleChange && void run(() => adminPlatformService.changeAdminRole(user?.id ?? '', roleChange.admin.userId, roleChange.role), 'Papel alterado.')
        }
      />
      <ConfirmDialog
        open={removing !== null}
        title="Retirar o acesso de administrador?"
        description={removing ? `${removing.email} perde o acesso ao painel de imediato e as sessões terminam. A conta mantém-se.` : ''}
        confirmLabel="Retirar acesso"
        destructive
        loading={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void run(() => adminPlatformService.removeAdmin(user?.id ?? '', removing.userId), 'Acesso retirado.')}
      />
    </>
  )
}
