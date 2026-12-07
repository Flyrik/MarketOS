import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

export function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

/**
 * État de filtre stocké dans l'URL : partageable, conservé au rechargement
 * et compatible avec le bouton « précédent » du navigateur.
 */
export function useUrlState() {
  const [params, setParams] = useSearchParams()
  const update = useCallback(
    (changes) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === undefined || value === '') next.delete(key)
            else next.set(key, String(value))
          }
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )
  return [params, update]
}
