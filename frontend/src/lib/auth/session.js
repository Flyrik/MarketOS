import { useSyncExternalStore } from 'react'
import { API_BASE } from '../api/config.js'

/**
 * Session utilisateur.
 * - Le JWT d'accès (15 min) reste en mémoire uniquement.
 * - Le refresh token (7 j, à usage unique) est gardé dans localStorage pour
 *   survivre au rechargement ; il est remplacé à chaque renouvellement.
 * Le JWT ne contient ni email ni donnée personnelle : on garde l'email saisi
 * au login uniquement pour l'afficher.
 */

const STORAGE_KEY = 'marketos.session'
const AUTH_URL = `${API_BASE}/v1/auth`
const EXPIRY_MARGIN_MS = 30_000

let state = { status: 'anonymous', token: null, claims: null, email: null, endedBy: null }
const listeners = new Set()
let refreshInFlight = null

function setState(next) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

function readStored() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    return null
  }
}

function store(refreshToken, email) {
  if (refreshToken) localStorage.setItem(STORAGE_KEY, JSON.stringify({ refreshToken, email }))
  else localStorage.removeItem(STORAGE_KEY)
}

export function decodeJwt(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(decodeURIComponent(escape(atob(payload))))
  } catch {
    return null
  }
}

function applyTokens({ token, refreshToken }, email) {
  const claims = decodeJwt(token)
  store(refreshToken, email)
  setState({ status: 'authenticated', token, claims, email, endedBy: null })
}

export class AuthError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

async function post(path, body) {
  let response
  try {
    response = await fetch(`${AUTH_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new AuthError('Service d’authentification injoignable.', 0)
  }
  const payload = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      response.status === 429
        ? 'Trop de tentatives. Réessayez dans une minute.'
        : response.status >= 502
          ? 'Service d’authentification indisponible.'
          : (typeof payload?.error === 'string' ? payload.error : payload?.error?.message) ?? `Erreur ${response.status}`
    throw new AuthError(message, response.status)
  }
  return payload
}

/**
 * Création d'un compte client. Le back donne toujours le rôle customer
 * (jamais un rôle choisi ici). Ne connecte pas : on enchaîne avec login().
 */
export async function register(email, password) {
  await post('/register', { email, password })
}

/** Étape 1. Renvoie { mfaToken } si la double authentification est active. */
export async function login(email, password) {
  const result = await post('/login', { email, password })
  if (result.mfaRequired) return { mfaToken: result.mfaToken }
  applyTokens(result, email)
  return {}
}

/** Étape 2, seulement si la 2FA est active. */
export async function verifyMfa(mfaToken, code, email) {
  applyTokens(await post('/2fa/verify', { mfaToken, code }), email)
}

/**
 * Échange le refresh token contre un nouveau JWT. Un seul renouvellement à la
 * fois : le refresh token est à usage unique, deux appels parallèles
 * invalideraient la session.
 */
export function refreshSession() {
  if (refreshInFlight) return refreshInFlight
  const stored = readStored()
  if (!stored?.refreshToken) {
    clearSession()
    return Promise.resolve(false)
  }
  refreshInFlight = post('/refresh', { refreshToken: stored.refreshToken })
    .then((tokens) => {
      applyTokens(tokens, stored.email)
      return true
    })
    .catch((error) => {
      // Une panne réseau ne doit pas déconnecter : seul un refus explicite le fait.
      if (error.status === 401 || error.status === 400) clearSession()
      else if (state.status === 'restoring') setState({ status: 'anonymous' })
      return false
    })
    .finally(() => {
      refreshInFlight = null
    })
  return refreshInFlight
}

export async function logout() {
  const stored = readStored()
  clearSession('logout')
  if (stored?.refreshToken) await post('/logout', { refreshToken: stored.refreshToken }).catch(() => {})
}

/** @param {'logout' | 'expired'} endedBy distingue une déconnexion volontaire d'une session expirée. */
export function clearSession(endedBy = 'expired') {
  store(null)
  setState({ status: 'anonymous', token: null, claims: null, email: null, endedBy })
}

/** JWT valide, renouvelé à l'avance s'il expire dans moins de 30 s. */
export async function getAccessToken() {
  if (state.token && state.claims?.exp * 1000 - Date.now() > EXPIRY_MARGIN_MS) return state.token
  if (state.status === 'anonymous' && !readStored()) return null
  return (await refreshSession()) ? state.token : null
}

/** Au démarrage : restaure la session si un refresh token est présent. */
export function restoreSession() {
  if (!readStored()?.refreshToken) return
  setState({ status: 'restoring' })
  refreshSession()
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSession() {
  return useSyncExternalStore(subscribe, () => state)
}

export const getSession = () => state
