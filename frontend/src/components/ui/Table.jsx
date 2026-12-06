import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import styles from './Table.module.css'

export function Table({ children, caption, className = '' }) {
  return (
    <div className={`${styles.scroll} ${className}`}>
      <table className={styles.table}>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        {children}
      </table>
    </div>
  )
}

/**
 * En-tête de colonne triable, accessible (aria-sort + bouton).
 * @param {{ key: string, direction: 'asc' | 'desc' }} sort
 */
export function SortHeader({ column, sort, onSort, align = 'left', children }) {
  const active = sort.key === column
  const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown
  const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'
  return (
    <th scope="col" aria-sort={ariaSort} className={align === 'right' ? styles.right : undefined}>
      <button type="button" className={`${styles.sortButton} ${active ? styles.sortActive : ''}`} onClick={() => onSort(column)}>
        {children}
        <Icon className={styles.sortIcon} aria-hidden />
      </button>
    </th>
  )
}

