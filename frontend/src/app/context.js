import { createContext, useContext } from 'react'

export const ThemeContext = createContext(null)
export const ToastContext = createContext(null)

/** @returns {{ preference: 'light' | 'dark' | 'system', resolved: 'light' | 'dark', setPreference: Function }} */
export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme doit être utilisé dans <ThemeProvider>.')
  return context
}

/** @returns {{ success: Function, error: Function, info: Function }} */
export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast doit être utilisé dans <ToastProvider>.')
  return context
}
