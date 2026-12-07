import { API_BASE, request } from './http.js'

const BASE = `${API_BASE}/v1/auth/2fa`
const SERVICE = 'auth'

/** Crée le secret du compte connecté : { qrCode (image PNG), secret (texte) }. 409 si la 2FA est déjà active. */
export const setupTwoFactor = () => request(`${BASE}/setup`, { method: 'POST', service: SERVICE })

/** Active la 2FA avec le premier code de l'appli (204). 400 si le code est faux. */
export const enableTwoFactor = (code) => request(`${BASE}/enable`, { method: 'POST', body: { code }, service: SERVICE })
