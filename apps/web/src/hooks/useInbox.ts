import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { supportService } from '@/services/support.service'
import type { UserInbox } from '@/types/platform'

/** Conversas e avisos por ler (ADR-040, BR-SUP-08). Falha silenciosa: sem contador. */
export function useInbox(): UserInbox {
  const { user } = useAuth()
  const userId = user?.id
  const [inbox, setInbox] = useState<UserInbox>({ unreadSupport: 0, unreadAnnouncements: 0 })
  useEffect(() => {
    if (!userId) return
    let active = true
    supportService.inbox(userId).then(
      (value) => active && setInbox(value),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [userId])
  return inbox
}
