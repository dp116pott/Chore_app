import { useState } from "react";
import { LIMITS, newPasswordProblem } from "./limits.js";

// Set a new password with a one-time code from the household's admin. Shown on the login page.
//   onDone(username): called once the new password is saved
export default function ForgotPassword({ household, startingUsername, onDone, onBack }) {
  const [form, setForm] = useState({ username: startingUsername, code: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function submit(e) {
    e.preventDefault();
    const problem = newPasswordProblem(form);
    setError(problem);
    if (problem) return;
    setLoading(true);
    try {
      const r = await fetch("/api/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          householdId: household.id,
          username: form.username,
          code: form.code,
          newPassword: form.password,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? "Couldn't reach the server. Is the API running?");
      onDone(form.username);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <p className="login-household-found">
        <span className="login-dot" aria-hidden="true" /> {household.name}
      </p>
      <p className="login-help">
        Ask your household's admin for a reset code. They can make one from the Members list on their Home page.
        Then enter it here with a new password.
      </p>
      <div className="login-field">
        <label htmlFor="reset-username">User ID</label>
        <input
          id="reset-username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          maxLength={LIMITS.username.max}
          value={form.username}
          onChange={(e) => update("username", e.target.value)}
          autoFocus
          required
        />
      </div>
      <div className="login-field">
        <label htmlFor="reset-code">Reset code</label>
        <input
          id="reset-code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX"
          value={form.code}
          onChange={(e) => update("code", e.target.value)}
          required
        />
      </div>
      <div className="login-field">
        <label htmlFor="reset-password">New password</label>
        <input
          id="reset-password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          value={form.password}
          onChange={(e) => update("password", e.target.value)}
          required
        />
      </div>
      <div className="login-field">
        <label htmlFor="reset-confirm">Confirm new password</label>
        <input
          id="reset-confirm"
          type="password"
          autoComplete="new-password"
          value={form.confirm}
          onChange={(e) => update("confirm", e.target.value)}
          required
        />
      </div>
      {error && <p className="login-error" role="alert">{error}</p>}
      <button
        type="submit"
        className="login-button"
        disabled={!form.username || !form.code || !form.password || !form.confirm || loading}
      >
        {loading ? "Saving…" : "Set new password"}
      </button>
      <p className="login-forgot">
        <button type="button" className="link-button" onClick={onBack}>Back to log in</button>
      </p>
    </form>
  );
}
