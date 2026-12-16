import { useEffect, useState } from 'react'

/** False for the first `ms` after mount: a held/stray key must not answer a fresh prompt. */
export function useArmed(ms = 400): boolean {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), ms)
    return () => clearTimeout(t)
  }, [ms])
  return armed
}
