import { createContext, useContext, useEffect, useState } from 'react'

export interface ActiveCharacter {
  character_id: string
  name: string
  display_name: string
  short_name: string
  ui_name: string
  accessible_name: string
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>
type Subscribe = (method: string, listener: (value: Record<string, unknown>) => void) => () => void

export const ActiveCharacterContext = createContext<ActiveCharacter | null>(null)

export function readActiveCharacter(value: unknown): ActiveCharacter | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const keys = ['character_id', 'name', 'display_name', 'short_name', 'ui_name', 'accessible_name'] as const
  if (keys.some(key => typeof record[key] !== 'string' || !record[key])) return null
  return Object.fromEntries(keys.map(key => [key, record[key]])) as unknown as ActiveCharacter
}

/** One projection per live connection; saved next-launch settings are not identity. */
export function useActiveCharacterSnapshot(connected: boolean, send: Send, subscribe?: Subscribe) {
  const [identity, setIdentity] = useState<ActiveCharacter | null>(null)
  useEffect(() => {
    let current = true
    setIdentity(null)
    let revision = 0
    const unsubscribe = subscribe?.('character.changed', value => {
      revision++
      if (current) setIdentity(readActiveCharacter(value))
    })
    if (connected) {
      void send('character.active').then(value => {
        if (current && revision === 0) setIdentity(readActiveCharacter(value))
      }).catch(() => {})
    }
    return () => { current = false; unsubscribe?.() }
  }, [connected, send, subscribe])
  return connected ? identity : null
}

export function useActiveCharacter() {
  return useContext(ActiveCharacterContext)
}

/** Avatar fallback for the assistant: the active role's first character, or A for Amadeus. */
export function characterInitial(character: ActiveCharacter | null): string {
  return Array.from(character?.short_name || '')[0] || 'A'
}
