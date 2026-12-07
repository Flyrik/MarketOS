/**
 * Toutes les API passent par la gateway Kong.
 * En développement, Vite relaie « /api » vers http://localhost:8000 (vite.config.js).
 * Ailleurs, définir VITE_API_URL (ex. https://api.exemple.fr).
 */
export const API_BASE = import.meta.env.VITE_API_URL ?? '/api'
