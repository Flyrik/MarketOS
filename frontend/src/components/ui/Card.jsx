import styles from './Card.module.css'

export function Card({ as: Tag = 'section', className = '', children, ...props }) {
  return (
    <Tag className={`${styles.card} ${className}`} {...props}>
      {children}
    </Tag>
  )
}

export function CardHeader({ title, description, actions, id }) {
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        <h2 className={styles.title} id={id}>
          {title}
        </h2>
        {description && <p className={styles.description}>{description}</p>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  )
}

export function CardBody({ className = '', flush = false, children }) {
  return <div className={`${flush ? styles.flush : styles.body} ${className}`}>{children}</div>
}

export function CardFooter({ children }) {
  return <footer className={styles.footer}>{children}</footer>
}
