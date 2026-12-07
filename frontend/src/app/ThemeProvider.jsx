import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ThemeContext } from './context.js'

const STORAGE_KEY = 'marketos.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function subscribeToSystem(callback) {
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}

function readPreference() {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

export function ThemeProvider({ children }) {
  const [preference, setPreference] = useState(readPreference)
  const systemDark = useSyncExternalStore(subscribeToSystem, () => media.matches)
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference

  useEffect(() => {
    document.documentElement.dataset.theme = resolved
  }, [resolved])

  useEffect(() => {
    if (preference === 'system') localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, preference)
  }, [preference])

  const value = useMemo(() => ({ preference, resolved, setPreference }), [preference, resolved])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
