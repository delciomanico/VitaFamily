/*
 * Renovação do access token (ADR-007). O refresh token é rotativo e a reutilização revoga a sessão: dois pedidos de renovação em paralelo com o
 * mesmo cookie terminavam a sessão. Por isso há um só pedido em curso neste separador e, com Web Locks, um de cada vez entre separadores.
 */

/** Renova-se um pouco antes de expirar, para o pedido não chegar a receber 401. */
export const EXPIRY_MARGIN_MS = 30_000

export const expiryFrom = (expiresIn?: number): number | null => (expiresIn ? Date.now() + expiresIn * 1000 : null)

export const isExpiring = (expiresAt: number | null): boolean => expiresAt !== null && Date.now() >= expiresAt - EXPIRY_MARGIN_MS

export function singleFlight<T>(lockName: string, task: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  const locked = async (): Promise<T> => {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks as LockManager | undefined
    return locks ? ((await locks.request(lockName, task)) as T) : task()
  }
  return () => {
    pending ??= locked().finally(() => {
      pending = null
    })
    return pending
  }
}
