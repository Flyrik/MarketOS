import { useSyncExternalStore } from 'react'

/**
 * Le service Stock n'expose pas (encore) de liste des réservations :
 * on mémorise localement les identifiants créés ou consultés depuis ce
 * navigateur, puis on relit chaque réservation depuis l'API.
 */
const STORAGE_KEY = 'marketos.reservations'
const MAX_ENTRIES = 50
const listeners = new Set()
let cache = null

function read() {
  if (cache) return cache
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    cache = Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    cache = []
  }
  return cache
}

function write(ids) {
  cache = ids.slice(0, MAX_ENTRIES)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  listeners.forEach((listener) => listener())
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const rememberReservation = (id) => write([id, ...read().filter((existing) => existing !== id)])
export const forgetReservation = (id) => write(read().filter((existing) => existing !== id))

export function useReservationRegistry() {
  return useSyncExternalStore(subscribe, read)
}
