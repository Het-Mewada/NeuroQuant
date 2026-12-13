import { useEffect, useState } from 'react'
import App from './App'

export default function Workspace() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    fetch('/auth/session', { cache: 'no-store' }).then(r => r.json()).then(session => {
      setAuthenticated(session.authenticated)
      if (!session.configured) setMessage('Set OPERATOR_PASSWORD on the server to enable sign-in.')
    }).catch(() => { setAuthenticated(false); setMessage('The server is unavailable.') })
    const expired = () => { setAuthenticated(false); setMessage('Sign in to continue.') }
    window.addEventListener('session-expired', expired)
    return () => window.removeEventListener('session-expired', expired)
  }, [])

  if (authenticated === null) return <main className="p-6" role="status">Connecting to workspace…</main>
  if (authenticated) return <App />
  return <main className="min-h-screen grid place-items-center p-6">
    <form className="grid gap-4 w-full max-w-sm p-6 border rounded" onSubmit={async e => {
      e.preventDefault()
      try {
        const r = await fetch('/auth/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }) })
        if (!r.ok) { setMessage((await r.json()).detail); return }
        setPassword('')
        setAuthenticated(true)
      } catch { setMessage('The server is unavailable.') }
    }}>
      <h1 className="text-xl">NeuroQuant operator sign-in</h1>
      <label htmlFor="password">Workspace password</label>
      <input className="p-2 border rounded text-black" type="password" id="password" autoComplete="current-password"
        value={password} onChange={e => setPassword(e.target.value)} required />
      {message && <p role="status">{message}</p>}
      <button className="border rounded p-2" type="submit">Sign in</button>
    </form>
  </main>
}

