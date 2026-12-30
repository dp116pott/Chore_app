import { useState } from "react";
import "./Login.css";
import SignUp from "./SignUp.jsx";
import ForgotPassword from "./ForgotPassword.jsx";
import { LIMITS } from "./limits.js";

export default function Login({ onLogin, notice }) {
  const [showSignUp, setShowSignUp] = useState(false);
  const [householdId, setHouseholdId] = useState("");
  const [household, setHousehold] = useState(null); // { id, name } once found
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false); // resetting a forgotten password instead of logging in
  const [resetDone, setResetDone] = useState(false); // they've just set a new password with a code
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function findHousehold(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const r = await fetch(`/api/households/${encodeURIComponent(householdId)}`);
      if (r.status === 404) throw new Error("No household with that ID. Check it and try again.");
      if (r.status === 429) throw new Error((await r.json()).error);
      if (!r.ok) throw new Error("Couldn't reach the server. Is the API running?");
      setHousehold(await r.json());
    } catch (err) {
      setHousehold(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function changeHouseholdId(value) {
    // Only digits; editing the ID hides the sign-in step again
    setHouseholdId(value.replace(/\D/g, ""));
    setHousehold(null);
    setUsername("");
    setPassword("");
    setForgot(false);
    setResetDone(false);
    setError("");
  }

  function openForgot() {
    setPassword("");
    setError("");
    setResetDone(false);
    setForgot(true);
  }

  // Back to the login form, with the user ID they reset filled in
  function finishReset(resetUsername) {
    setUsername(resetUsername);
    setForgot(false);
    setResetDone(true);
  }

  async function logIn(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ householdId: household.id, username, password }),
      });
      if (r.status === 401) throw new Error("Wrong user ID or password.");
      // Asked to join but not approved yet (or turned down), or too many wrong passwords
      if (r.status === 403 || r.status === 429) throw new Error((await r.json()).error);
      if (!r.ok) throw new Error("Couldn't reach the server. Is the API running?");
      onLogin(await r.json());
    } catch (err) {
      setPassword("");
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-brand">
        <span className="login-brand-mark" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5 9.5V21h14V9.5" />
            <path d="m9 14 2 2 4-4" />
          </svg>
        </span>
        House Chores
      </div>

      <main className="login-card">
        <h1>{forgot ? "Reset your password" : "Log in"}</h1>
        <p className="login-subtitle">
          {forgot
            ? "You'll need a code from your household's admin."
            : household ? "Enter your user ID and password." : "Enter your household ID to get started."}
        </p>

        {notice && !error && !forgot && !resetDone && <p className="login-notice" role="status">{notice}</p>}
        {resetDone && !error && (
          <p className="login-notice is-success" role="status">Password changed. Log in with your new password.</p>
        )}
        {error && <p className="login-error" role="alert">{error}</p>}

        <form onSubmit={findHousehold}>
          <div className="login-field">
            <label htmlFor="login-household">Household ID</label>
            <div className="login-inline">
              <input
                id="login-household"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="e.g. 1"
                maxLength={LIMITS.householdId.max}
                value={householdId}
                onChange={(e) => changeHouseholdId(e.target.value)}
                autoFocus
                required
              />
              {!household && (
                <button
                  type="submit"
                  className="login-button login-button-inline"
                  disabled={!householdId || loading}
                >
                  {loading ? "Checking…" : "Continue"}
                </button>
              )}
            </div>
          </div>
        </form>

        {/* Hidden sub-bar: slides open once the household is found */}
        <div className={`login-subbar ${household ? "is-open" : ""}`} aria-hidden={!household}>
          <div className="login-subbar-inner">
            {household && forgot && (
              <ForgotPassword
                household={household}
                startingUsername={username}
                onDone={finishReset}
                onBack={() => setForgot(false)}
              />
            )}
            {household && !forgot && (
              <form onSubmit={logIn}>
                <p className="login-household-found">
                  <span className="login-dot" aria-hidden="true" /> {household.name}
                </p>
                <div className="login-field">
                  <label htmlFor="login-username">User ID</label>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    maxLength={LIMITS.username.max}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoFocus
                    required
                  />
                </div>
                <div className="login-field">
                  <label htmlFor="login-password">Password</label>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="login-button"
                  disabled={!username || !password || loading}
                >
                  {loading ? "Logging in…" : "Log in"}
                </button>
                <p className="login-forgot">
                  <button type="button" className="link-button" onClick={openForgot}>Forgot your password?</button>
                </p>
              </form>
            )}
          </div>
        </div>

        <div className="login-footer">
          <p>Don't know your household ID or user ID? Ask a housemate.</p>
          <p>
            New here?{" "}
            <button type="button" className="link-button" onClick={() => setShowSignUp(true)}>
              Sign up
            </button>
          </p>
        </div>
      </main>

      {showSignUp && (
        <SignUp onClose={() => setShowSignUp(false)} onSignedUp={onLogin} />
      )}
    </div>
  );
}
