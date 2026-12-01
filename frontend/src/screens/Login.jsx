import { useState } from 'react'
import { errorText, login } from '../api.js'
import Icon from '../Icon.jsx'

export default function Login({ onDone }) {
  const [shown, setShown] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    setBusy(true)
    setError('')
    try {
      await login(password)
      onDone()
    } catch (problem) {
      setError(errorText(problem))
      setBusy(false)
    }
  }

  return (
    <section className="screen login">
      <div className="login-mark" aria-hidden="true">
        <span className="route-line" />
        <Icon name="bus" size={30} />
        <span className="route-line dashed" />
      </div>
      <p className="eyebrow">ENEV · ПРОВЕРКА В АВТОБУСА</p>
      <h1 className="display">Добре дошла</h1>
      <p className="lede">Влез, за да видиш екскурзиите и автобусите.</p>

      <form className="login-form" onSubmit={submit}>
        <input type="text" name="username" autoComplete="username" value="enev" readOnly hidden />
        <label htmlFor="password" className="field-label">Парола</label>
        <div className="password-field">
          <input id="password" name="password" type={shown ? 'text' : 'password'}
            autoComplete="current-password" enterKeyHint="go" required
            aria-describedby={error ? 'login-error' : undefined}
            aria-invalid={Boolean(error)} />
          <button type="button" className="icon-button" onClick={() => setShown(!shown)}
            aria-label={shown ? 'Скрий паролата' : 'Покажи паролата'}>
            <Icon name={shown ? 'eyeOff' : 'eye'} />
          </button>
        </div>
        <p id="login-error" className="form-error" aria-live="polite">{error}</p>
        <button type="submit" className="button primary wide" disabled={busy}>
          {busy ? 'Влизане…' : 'Влез'}
        </button>
      </form>
    </section>
  )
}
