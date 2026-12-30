import { useState } from "react";
import { Dialog } from "./Bounty.jsx";
import { newPasswordProblem } from "./limits.js";

// Change your own password.
//   onChange(currentPassword, newPassword): returns an error message to show, or nothing if it worked
export function ChangePasswordDialog({ username, onChange, onClose }) {
  const [form, setForm] = useState({ current: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setError("");
  }

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    const problem = newPasswordProblem(form);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      const refused = await onChange(form.current, form.password);
      if (refused) setError(refused);
      else onClose();
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog title="Change password" onClose={onClose}>
      <form className="password-form" onSubmit={submit}>
        {/* Not shown: tells password managers which account this is */}
        <input type="text" autoComplete="username" value={username} readOnly hidden />
        <div className="field">
          <label htmlFor="current-password">Current password</label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={form.current}
            onChange={(e) => update("current", e.target.value)}
            autoFocus
            required
          />
        </div>
        <div className="field">
          <label htmlFor="new-password">New password</label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={form.password}
            onChange={(e) => update("password", e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="confirm-password">Confirm new password</label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => update("confirm", e.target.value)}
            required
          />
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            className="btn-primary dialog-primary"
            disabled={!form.current || !form.password || !form.confirm || saving}
          >
            {saving ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// Make a one-time code for a member who forgot their password (admin). Asks first, then shows the code.
//   onCreate(): returns { code, expiresAt }, or { error } to show
export function ResetCodeDialog({ member, onCreate, onClose }) {
  const [made, setMade] = useState(null); // { code, expiresAt } once it's been made
  const [copyNote, setCopyNote] = useState("");
  const [error, setError] = useState("");
  const [making, setMaking] = useState(false);
  const name = member.display_name;

  async function create() {
    setError("");
    setMaking(true);
    try {
      const result = await onCreate();
      if (result.error) setError(result.error);
      else setMade(result);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setMaking(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(made.code);
      setCopyNote("Copied.");
    } catch {
      // Browsers only allow copying on secure pages, and people can turn it off
      setCopyNote("Couldn't copy it. Select the code and copy it yourself.");
    }
  }

  if (made) {
    const until = new Date(made.expiresAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return (
      <Dialog title={`Reset code for ${name}`} onClose={onClose}>
        <div className="reset-code">
          <strong>{made.code}</strong>
          <button className="btn-ghost btn-small" onClick={copy}>Copy</button>
        </div>
        <p className="effort-note" role="status">{copyNote}</p>
        <p className="dialog-text">
          <strong>Give it to {name} privately.</strong> Anyone who has it can set their password. It works once and
          lasts an hour, until {until}. It can't be shown again after you close this, but you can make a new one.
        </p>
        <p className="dialog-text">
          They use it on the login page, under "Forgot your password?", with user ID <strong>{member.username}</strong>.
        </p>
        <div className="dialog-actions">
          <button className="btn-primary dialog-primary" onClick={onClose}>Done</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={`Reset ${name}'s password?`} onClose={onClose}>
      <p className="dialog-text">
        You'll get a one-time code to give them, so they can choose a new password. Their current password keeps
        working until they use it. If they already have a code, it stops working.
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary dialog-primary" onClick={create} disabled={making}>
          {making ? "Making…" : "Make a code"}
        </button>
      </div>
    </Dialog>
  );
}
