import { useState } from 'react'
import { z } from 'zod'
import { App } from './App.tsx'
import { session } from './session.ts'

const clientId = import.meta.env.VITE_PERSONAL_CLIENT
const endpoint = 'https://cognito-idp.ap-south-1.amazonaws.com/'
const challenge = z.object({
  ChallengeName: z.literal('EMAIL_OTP'), Session: z.string().min(1),
  ChallengeParameters: z.record(z.string(), z.string()).optional(),
})
const loggedIn = z.object({
  AuthenticationResult: z.object({ AccessToken: z.string().min(1), ExpiresIn: z.int().positive() }),
})

async function cognito(action: string, body: object) {
  const result = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + action },
    body: JSON.stringify({ ClientId: clientId, ...body }),
  })
  if (!result.ok) throw Error('Sign-in failed')
  return await result.json() as unknown
}

export function Personal() {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<z.infer<typeof challenge> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  async function signIn() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!step) {
        const reply = await cognito('InitiateAuth', {
          AuthFlow: 'USER_AUTH', AuthParameters: { USERNAME: email.trim(), PREFERRED_CHALLENGE: 'EMAIL_OTP' },
        })
        setStep(challenge.parse(reply))
      } else {
        const reply = await cognito('RespondToAuthChallenge', {
          ChallengeName: 'EMAIL_OTP', Session: step.Session,
          ChallengeResponses: { USERNAME: step.ChallengeParameters?.USERNAME ?? email.trim(), EMAIL_OTP_CODE: code.trim() },
        })
        const { AccessToken, ExpiresIn } = loggedIn.parse(reply).AuthenticationResult
        // Separate device preferences on shared browsers. Only the API decides ownership.
        const account = new TextEncoder().encode(email.trim().toLowerCase())
        const digest = await crypto.subtle.digest('SHA-256', account)
        session.storagePrefix = 'fog.' + Array.from(new Uint8Array(digest)).join('-') + '.'
        session.token = AccessToken
        // Migrate the original watch pointer only after the API confirms this user can read it.
        try {
          const previous = localStorage.getItem('fog.watch')
          if (previous && !localStorage.getItem(session.storagePrefix + 'watch')) {
            const { call, memory } = await import('./client.ts')
            const watch = await call('watch', { id: previous })
            if (watch.id === previous) {
              memory.set('watch', previous)
              memory.set('seen', localStorage.getItem('fog.seen'))
              localStorage.removeItem('fog.watch')
              localStorage.removeItem('fog.seen')
            }
          }
        } catch { /* Another user's watch or storage unavailable. */ }
        setTimeout(() => location.reload(), ExpiresIn * 1000)
        setStep(null)
        setCode('')
        setReady(true)
      }
    } catch {
      setError(step ? 'Check the code or request a new one.' : 'Could not start sign-in. Check your invited email and try again.')
    } finally { setBusy(false) }
  }

  if (ready) return <>
    <div className="personal-strip">
      <span>RailCore · In-app alerts only. Keep this tab open. Checks depend on the remaining quota.</span>
      <button type="button" onClick={() => location.reload()}>Sign out</button>
    </div>
    <App />
  </>
  return <main className="personal">
    <div className="personal-card">
      <p className="wordmark">Fog Mode</p>
      <h1>{step ? 'Check your email' : 'Follow your train'}</h1>
      <p>{step ? 'Enter the one-time code sent to your invited address.' :
        'Sign in for personal access to RailCore updates and connection alerts.'}</p>
      <form onSubmit={e => { e.preventDefault(); void signIn() }}>
        {step ? <label>One-time code
          <input key="code" required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,8}"
            value={code} onChange={e => setCode(e.target.value)} />
        </label> : <label>Invited email
          <input key="email" required type="email" autoComplete="email" value={email}
            onChange={e => setEmail(e.target.value)} />
        </label>}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : step ? 'Sign in' : 'Email me a code'}</button>
        {step && <button type="button" disabled={busy} onClick={() => {
          setStep(null); setCode(''); setError('')
        }}>Start again</button>}
      </form>
      <a href="https://preview-m2r6--fog-mode-yc8xu0.amplify.app/">Try the fictional demo without signing in</a>
      <p className="hint">Alerts appear in the app. Signing out leaves monitoring on. Stop following to end checks.</p>
    </div>
  </main>
}
