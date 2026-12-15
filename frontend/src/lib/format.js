const LOCALE = 'fr-FR'

const currency = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR' })
const compactCurrency = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 })
const shortDay = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const percent = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 1 })
const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })
const time = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' })

export const formatCents = (cents) => currency.format((cents ?? 0) / 100)
export const formatCentsCompact = (cents) => compactCurrency.format((cents ?? 0) / 100)
export const formatNumber = (value) => integer.format(value ?? 0)
export const formatDecimal = (value) => decimal.format(value ?? 0)
/** « 26 déc. » pour une date sans heure (« 2026-12-26 ») */
export const formatShortDay = (isoDate) => (isoDate ? shortDay.format(new Date(isoDate)) : '—')
export const formatPercent = (ratio) => percent.format(Number.isFinite(ratio) ? ratio : 0)
export const formatDateTime = (iso) => (iso ? dateTime.format(new Date(iso)) : '—')
export const formatTime = (iso) => (iso ? time.format(new Date(iso)) : '—')

export function formatRelative(iso) {
  if (!iso) return '—'
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
  const abs = Math.abs(seconds)
  if (abs < 60) return relative.format(seconds, 'second')
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute')
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour')
  return relative.format(Math.round(seconds / 86400), 'day')
}

/** Convertit une saisie en euros (« 8,99 » ou « 8.99 ») en centimes entiers. */
export function parseEurosToCents(input) {
  const normalized = String(input).trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  return Math.round(Number(normalized) * 100)
}

export const centsToEurosInput = (cents) => (cents / 100).toFixed(2).replace('.', ',')

export function capitalize(value) {
  if (!value) return ''
  return value.charAt(0).toUpperCase() + value.slice(1)
}
