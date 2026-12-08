/** Tri générique, stable, sensible à la langue pour les chaînes. Les valeurs absentes vont en fin de liste. */
export function sortRows(rows, { key, direction }, accessors = {}) {
  const read = accessors[key] ?? ((row) => row[key])
  const factor = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const left = read(a)
    const right = read(b)
    if (left == null && right == null) return 0
    if (left == null) return 1
    if (right == null) return -1
    if (typeof left === 'string') return left.localeCompare(right, 'fr', { sensitivity: 'base' }) * factor
    return (left - right) * factor
  })
}

export function nextSort(current, column) {
  if (current.key !== column) return { key: column, direction: 'asc' }
  return { key: column, direction: current.direction === 'asc' ? 'desc' : 'asc' }
}
