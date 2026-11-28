import { useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/Button'
import { cancelGoogleSignIn, googleSignInPending, watchGoogleSignIn } from '@/lib/ai/google'

/** Só aparece enquanto se espera pela janela da Google (ex.: autorização expirada a meio de uma análise). */
export function CancelGoogleSignIn() {
  const waiting = useSyncExternalStore(watchGoogleSignIn, googleSignInPending)
  if (!waiting) return null
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="text-base text-muted">
        A aguardar a autorização da Google…
      </p>
      <Button variant="secondary" size="lg" fullWidth onClick={cancelGoogleSignIn}>
        Cancelar
      </Button>
    </div>
  )
}
