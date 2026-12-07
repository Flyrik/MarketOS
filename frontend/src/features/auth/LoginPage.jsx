import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, Info, LockKeyhole, Mail, ShieldCheck, UserPlus } from 'lucide-react'
import { login, register, useSession, verifyMfa } from '../../lib/auth/session.js'
import { Button } from '../../components/ui/Button.jsx'
import { Field, Input } from '../../components/ui/Form.jsx'
import styles from './LoginPage.module.css'

function Logo() {
  return (
    <svg viewBox="0 0 28 28" className={styles.logo} aria-hidden>
      <rect width="28" height="28" rx="7" fill="var(--brand)" />
      <path d="M7 19V9.5l4.5 5 2.5-3 2.5 3 4.5-5V19" fill="none" stroke="var(--brand-contrast)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Seules les redirections internes sont suivies (pas de redirection ouverte). */
function safeNext(value) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/'
}

export function LoginPage() {
  const session = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('suite'))

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [mfaToken, setMfaToken] = useState(null)
  const [mode, setMode] = useState('login') // 'login' ou 'register'
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)

  if (session.status === 'authenticated') return <Navigate to={next} replace />

  const run = async (action) => {
    setError(null)
    setPending(true)
    try {
      await action()
    } catch (err) {
      setError(err.status === 401 ? (mfaToken ? 'Code invalide ou expiré.' : 'Email ou mot de passe incorrect.') : err.message)
    } finally {
      setPending(false)
    }
  }

  const onLogin = (event) => {
    event.preventDefault()
    if (!email.trim() || !password) return setError('Renseignez votre email et votre mot de passe.')
    run(async () => {
      const result = await login(email.trim(), password)
      if (result.mfaToken) {
        setMfaToken(result.mfaToken)
        setPassword('')
      } else {
        navigate(next, { replace: true })
      }
    })
  }

  // Inscription d'un client, puis connexion directe avec les mêmes identifiants
  const onRegister = (event) => {
    event.preventDefault()
    if (!email.trim() || !password) return setError('Renseignez votre email et un mot de passe.')
    if (password.length < 8) return setError('Le mot de passe doit faire au moins 8 caractères.')
    if (password !== confirm) return setError('Les deux mots de passe ne sont pas identiques.')
    run(async () => {
      await register(email.trim(), password)
      await login(email.trim(), password)
      navigate(next, { replace: true })
    })
  }

  const switchMode = (nextMode) => {
    setMode(nextMode)
    setPassword('')
    setConfirm('')
    setError(null)
  }

  const onVerify = (event) => {
    event.preventDefault()
    if (!/^\d{6}$/.test(code)) return setError('Le code comporte 6 chiffres.')
    run(async () => {
      await verifyMfa(mfaToken, code, email.trim())
      navigate(next, { replace: true })
    })
  }

  return (
    <div className={styles.page}>
      <main className={styles.panel}>
        <div className={styles.brand}>
          <Logo />
          <span className={styles.brandName}>MarketOS</span>
        </div>

        {mfaToken ? (
          <form className={styles.form} onSubmit={onVerify} noValidate>
            <div className={styles.heading}>
              <span className={styles.badgeIcon}>
                <ShieldCheck aria-hidden />
              </span>
              <h1 className={styles.title}>Vérification en deux étapes</h1>
              <p className={styles.subtitle}>Saisissez le code à 6 chiffres affiché par votre application d’authentification.</p>
            </div>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <Field label="Code de vérification">
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                className={styles.code}
                autoFocus
              />
            </Field>
            <Button type="submit" variant="primary" loading={pending} className={styles.submit}>
              Valider
            </Button>
            <Button
              variant="ghost"
              icon={ArrowLeft}
              onClick={() => {
                setMfaToken(null)
                setCode('')
                setError(null)
              }}
            >
              Utiliser un autre compte
            </Button>
          </form>
        ) : mode === 'register' ? (
          <form className={styles.form} onSubmit={onRegister} noValidate>
            <div className={styles.heading}>
              <h1 className={styles.title}>Créer un compte</h1>
              <p className={styles.subtitle}>Un compte client, pour passer et suivre vos commandes.</p>
            </div>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <Field label="Email">
              <Input icon={Mail} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="prenom.nom@exemple.com" autoFocus />
            </Field>
            <Field label="Mot de passe" hint="8 caractères minimum.">
              <Input icon={LockKeyhole} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
            </Field>
            <Field label="Confirmer le mot de passe">
              <Input icon={LockKeyhole} type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" />
            </Field>
            <Button type="submit" variant="primary" icon={UserPlus} loading={pending} className={styles.submit}>
              Créer mon compte
            </Button>
            <Button variant="ghost" icon={ArrowLeft} onClick={() => switchMode('login')}>
              J’ai déjà un compte
            </Button>
          </form>
        ) : (
          <form className={styles.form} onSubmit={onLogin} noValidate>
            <div className={styles.heading}>
              <h1 className={styles.title}>Connexion</h1>
              <p className={styles.subtitle}>Accédez à la console d’exploitation.</p>
            </div>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <Field label="Email">
              <Input icon={Mail} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" placeholder="prenom.nom@entreprise.com" autoFocus />
            </Field>
            <Field label="Mot de passe">
              <Input icon={LockKeyhole} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
            </Field>
            <Button type="submit" variant="primary" loading={pending} className={styles.submit}>
              Se connecter
            </Button>
            <Button variant="ghost" icon={UserPlus} onClick={() => switchMode('register')}>
              Pas encore de compte ? Créer un compte
            </Button>
          </form>
        )}

        {import.meta.env.DEV && !mfaToken && (
          <p className={styles.devHint}>
            <Info aria-hidden />
            <span>
              Développement : comptes de test dans <code>database/postgres/04-users.sh</code>, mot de passe <code>TEST_USERS_PASSWORD</code> du fichier <code>.env</code>.
            </span>
          </p>
        )}
      </main>
    </div>
  )
}
