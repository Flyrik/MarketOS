import { useEffect, useId, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useToast } from '../../app/context.js'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Field, Input } from '../../components/ui/Form.jsx'
import { Skeleton } from '../../components/ui/Feedback.jsx'
import { enableTwoFactor, setupTwoFactor } from '../../lib/api/twoFactor.js'
import styles from './TwoFactorDialog.module.css'

/**
 * Activation de la double authentification (bonus, TOTP) :
 * 1. à l'ouverture, POST /2fa/setup → QR code à scanner avec l'appli ;
 * 2. l'utilisateur tape le premier code → POST /2fa/enable.
 * Ensuite, chaque login demandera un code (géré par LoginPage).
 */
export function TwoFactorDialog({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} title="Double authentification" description="Un code à 6 chiffres, en plus du mot de passe, à chaque connexion." size="sm">
      {open && <TwoFactorSetup onDone={onClose} />}
    </Dialog>
  )
}

function TwoFactorSetup({ onDone }) {
  const [setup, setSetup] = useState(null) // { qrCode, secret }
  const [loadError, setLoadError] = useState(null)
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState(null)
  const [pending, setPending] = useState(false)
  const toast = useToast()
  const formId = useId()

  // Un nouveau secret à chaque ouverture (le service refuse si la 2FA est déjà active : 409)
  useEffect(() => {
    setupTwoFactor().then(setSetup, (error) => setLoadError(error.message))
  }, [])

  const onSubmit = async (event) => {
    event.preventDefault()
    if (code.length !== 6) return setCodeError('Le code fait 6 chiffres.')
    setPending(true)
    setCodeError(null)
    try {
      await enableTwoFactor(code)
      toast.success('Double authentification activée', 'Un code vous sera demandé à chaque connexion.')
      onDone()
    } catch (error) {
      setCodeError(error.status === 400 ? 'Code incorrect. Saisissez le code affiché actuellement dans l’appli.' : error.message)
    } finally {
      setPending(false)
    }
  }

  if (loadError) {
    return (
      <p className={styles.formError} role="alert">
        {loadError}
      </p>
    )
  }

  return (
    <form id={formId} onSubmit={onSubmit} noValidate className={styles.form}>
      <ol className={styles.steps}>
        <li>Ouvrez Google Authenticator (ou une appli équivalente).</li>
        <li>Scannez ce QR code.</li>
        <li>Saisissez le code à 6 chiffres affiché pour « Market ».</li>
      </ol>

      {setup ? <img className={styles.qr} src={setup.qrCode} alt="QR code à scanner avec l’application d’authentification" /> : <Skeleton width={200} height={200} />}

      {setup && (
        <Field label="Clé à saisir à la main" hint="Si le QR code ne peut pas être scanné.">
          <code className={styles.secret}>{setup.secret}</code>
        </Field>
      )}

      <Field label="Code de l’appli" required error={codeError}>
        <Input
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          disabled={!setup}
        />
      </Field>

      <Button type="submit" variant="primary" icon={ShieldCheck} loading={pending} disabled={!setup}>
        Activer
      </Button>
    </form>
  )
}
