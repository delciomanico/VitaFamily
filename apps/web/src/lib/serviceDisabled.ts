/*
 * Aviso único de «recurso desligado pelo administrador» (ADR-040): os clientes HTTP anunciam qualquer `503 SERVICE_DISABLED` e a app mostra sempre
 * a mesma folha, seja qual for o ecrã que fez o pedido.
 */
type Listener = (message: string | undefined) => void

const listeners = new Set<Listener>()

export function notifyServiceDisabled(message?: string): void {
  listeners.forEach((listener) => listener(message))
}

export function onServiceDisabled(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
