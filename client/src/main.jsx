import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Login from './Login.jsx'

function Root() {
  // Remember who's logged in across page refreshes
  const [user, setUser] = useState(() => {
    const saved = JSON.parse(localStorage.getItem('user') ?? 'null')
    // Ignore logins saved before passwords existed (they have no username)
    return saved?.username ? saved : null
  })

  function login(u) {
    localStorage.setItem('user', JSON.stringify(u))
    setUser(u)
  }

  function logout() {
    localStorage.removeItem('user')
    setUser(null)
  }

  return user ? <App user={user} onLogout={logout} /> : <Login onLogin={login} />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
