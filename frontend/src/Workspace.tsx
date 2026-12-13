import { useEffect, useState } from 'react'
import App from './App'

export default function Workspace() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)
  const [signup, setSignup] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    fetch('/auth/session', { cache: 'no-store' }).then(r => r.json()).then(session =>
      setAuthenticated(session.authenticated)
    ).catch(() => { setAuthenticated(false); setMessage('The server is unavailable.') })
    const expired = () => { setAuthenticated(false); setMessage('Sign in to continue.') }
    window.addEventListener('session-expired', expired)
    return () => window.removeEventListener('session-expired', expired)
  }, [])

  if (authenticated === null) return <main className="p-6" role="status">Connecting to workspace…</main>
  if (authenticated) return <App />
  return <main className="min-h-screen grid place-items-center p-6">
    <form className="grid gap-4 w-full max-w-sm p-6 border rounded" onSubmit={async e => {
      e.preventDefault()
      setBusy(true)
      setMessage('')
      try {
        const r = await fetch(signup ? '/auth/signup' : '/auth/session', { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
        if (!r.ok) {
          const detail = (await r.json()).detail
          setMessage(typeof detail === 'string' ? detail : 'Check your username and password.')
          return
        }
        setPassword('')
        setAuthenticated(true)
      } catch { setMessage('The server is unavailable.') }
      finally { setBusy(false) }
    }}>
      <h1 className="text-xl">{signup ? 'Create your NeuroQuant account' : 'Sign in to NeuroQuant'}</h1>
      {signup && <p>Your private trading account starts with ₹5,00,000 in virtual capital.</p>}
      <label htmlFor="username">Username</label>
      <input className="p-2 border rounded text-black" id="username" autoComplete="username"
        minLength={3} maxLength={64} pattern="[a-zA-Z0-9_.\-]+" title="3–64 letters, numbers, periods, underscores or hyphens"
        value={username} onChange={e => setUsername(e.target.value)} required />
      <label htmlFor="password">Password{signup && ' (12 characters minimum)'}</label>
      <input className="p-2 border rounded text-black" type="password" id="password"
        autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 12 : 1} maxLength={256}
        value={password} onChange={e => setPassword(e.target.value)} required />
      {message && <p role="status">{message}</p>}
      <button disabled={busy} className="border rounded p-2" type="submit">{signup ? 'Create account' : 'Sign in'}</button>
      <button disabled={busy} type="button" onClick={() => { setSignup(!signup); setPassword(''); setMessage('') }}>
        {signup ? 'Already registered? Sign in' : 'Create an account'}
      </button>
    </form>
  </main>
}
