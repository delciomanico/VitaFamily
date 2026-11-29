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
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage, isAppError } from '@/lib/errors'
import { roleDescription, roleLabel } from '@/lib/platform'
import { adminPlatformService } from '@/services/adminPlatform.service'
import type { AdminAccount, AdminRole } from '@/types/platform'

const roleOptions = (Object.keys(roleLabel) as AdminRole[]).map((value) => ({ value, label: roleLabel[value] }))

function addErrorMessage(error: unknown): string {
  if (isAppError(error, 'CONFLICT')) return 'Esse e-mail já tem uma conta de administrador. Mude o papel ou retire o acesso na lista.'
  return errorMessage(error)
}

function InviteAdminModal({ onClose, onInvited }: { onClose: () => void; onInvited: () => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AdminRole>('SUPPORT')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (name.trim().length < 2) return setError('Escreva o nome da pessoa.')
    if (!email.includes('@')) return setError('Escreva o e-mail da pessoa.')
    setSaving(true)
    try {
      await adminPlatformService.createAdmin(email, name, role)
      onInvited()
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
      title="Convidar administrador"
      description="A pessoa recebe um e-mail para definir a palavra-passe (válido 48 horas). É uma conta só de administração, mesmo que já use a app com esse e-mail."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            Enviar convite
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label="Nome"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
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
  const { admin: me } = useAdminAuth()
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
        Convidar
      </Button>
      {state.status === 'loading' && <LoadingState rows={3} />}
      {state.status === 'error' && <ErrorState onRetry={reload} />}
      {state.status === 'success' &&
        state.data.map((admin) => {
          const self = admin.userId === me?.userId
          const pending = admin.status === 'PENDING_VERIFICATION'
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
                <Badge tone={admin.status === 'ACTIVE' ? 'success' : pending ? 'warning' : 'danger'}>
                  {admin.status === 'ACTIVE' ? roleLabel[admin.role] : pending ? 'Convite pendente' : 'Suspensa'}
                </Badge>
              </div>
              {pending && !self && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void run(() => adminPlatformService.createAdmin(admin.email, admin.name, admin.role), 'Convite reenviado.')}
                >
                  Reenviar convite
                </Button>
              )}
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
        <InviteAdminModal
          onClose={() => setAdding(false)}
          onInvited={() => {
            setAdding(false)
            toast.show('Convite enviado.')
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
          roleChange && void run(() => adminPlatformService.changeAdminRole(me?.userId ?? '', roleChange.admin.userId, roleChange.role), 'Papel alterado.')
        }
      />
      <ConfirmDialog
        open={removing !== null}
        title="Retirar o acesso de administrador?"
        description={removing ? `${removing.email} perde o acesso ao painel de imediato e as sessões terminam. Contas de família ou de profissional com o mesmo e-mail não são afetadas.` : ''}
        confirmLabel="Retirar acesso"
        destructive
        loading={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void run(() => adminPlatformService.removeAdmin(me?.userId ?? '', removing.userId), 'Acesso retirado.')}
      />
    </>
  )
}
