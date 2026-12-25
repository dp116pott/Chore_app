import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Login from './Login.jsx'
import HouseSetup from './HouseSetup.jsx'
import { SESSION_EXPIRED_MESSAGE } from './api.js'

function Root() {
  // Remember who's logged in across page refreshes, until their session runs out
  const [user, setUser] = useState(() => {
    const saved = JSON.parse(localStorage.getItem('user') ?? 'null')
    // Ignore logins saved before sessions existed, and sessions that have already ended
    const live = saved?.username && saved?.household?.id && new Date(saved.expiresAt) > new Date()
    if (!live) localStorage.removeItem('user')
    return live ? saved : null
  })
  const [loginNotice, setLoginNotice] = useState('')

  useEffect(() => {
    if (user) localStorage.setItem('user', JSON.stringify(user))
  }, [user])

  function login(u) {
    setLoginNotice('')
    setUser(u)
  }

  // Leave the app; the server forgets the session too (unless it already ran out)
  const logout = useCallback((notice = '') => {
    localStorage.removeItem('user')
    setLoginNotice(notice)
    setUser(null)
    fetch('/api/logout', { method: 'POST' }).catch(() => {})
  }, [])

  // Log out when the session's time is up, or when the server says it's over
  useEffect(() => {
    if (!user) return
    const expire = () => logout(SESSION_EXPIRED_MESSAGE)
    const timer = setTimeout(expire, Math.max(0, new Date(user.expiresAt) - Date.now()))
    window.addEventListener('session-expired', expire)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('session-expired', expire)
    }
  }, [user, logout])

  // Once house setup is finished, record it on the saved login
  function finishSetup(household) {
    login({ ...user, household: { ...user.household, ...household } })
  }

  // The server says this person's role changed since they logged in (the admin role was handed over)
  function updateAccount({ id, role, setupDone }) {
    setUser((u) => (u?.id === id ? { ...u, role, household: { ...u.household, setupDone } } : u))
  }

  if (!user) return <Login onLogin={login} notice={loginNotice} />

  // A new household's admin sets up the house before seeing the dashboard
  if (user.role === 'admin' && user.household.setupDone === false) {
    return <HouseSetup user={user} onDone={finishSetup} onLogout={() => logout()} />
  }

  return <App user={user} onAccountChange={updateAccount} onLogout={() => logout()} />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
