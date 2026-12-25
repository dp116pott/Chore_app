import { useEffect, useState } from "react";
import { LIMITS, signUpProblem } from "./limits.js";

// Sign-up pop-up. Steps: "choose" → "household" → "created", or "individual" → "requested"
// (joining a household needs its admin's approval, so that ends with a "request sent" screen)
export default function SignUp({ onClose, onSignedUp }) {
  const [step, setStep] = useState("choose");
  const [form, setForm] = useState({
    householdName: "",
    householdId: "",
    name: "",
    username: "",
    password: "",
    confirm: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [newUser, setNewUser] = useState(null);

  // Close on Escape
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function choose(next) {
    setError("");
    setStep(next);
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    const isHousehold = step === "household";
    if (isHousehold && !form.householdName.trim()) {
      setError("Enter a household name.");
      return;
    }
    const problem = signUpProblem(form);
    if (problem) {
      setError(problem);
      return;
    }

    const body = {
      name: form.name,
      username: form.username,
      password: form.password,
      ...(isHousehold
        ? { householdName: form.householdName }
        : { householdId: Number(form.householdId) }),
    };

    setLoading(true);
    try {
      const r = await fetch(isHousehold ? "/api/households" : "/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? "Couldn't reach the server. Is the API running?");

      // Household: show the new ID before going in, so they can share it.
      // Individual: the admin has to approve the request before they can log in.
      setNewUser(data);
      setStep(isHousehold ? "created" : "requested");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const titles = {
    choose: "Sign up",
    household: "Create a household",
    individual: "Join a household",
    created: "Household created",
    requested: "Request sent",
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="signup-title">
        <div className="modal-header">
          {(step === "household" || step === "individual") && (
            <button type="button" className="modal-back" onClick={() => choose("choose")} aria-label="Back">
              ←
            </button>
          )}
          <h2 id="signup-title">{titles[step]}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        {step === "choose" && (
          <div className="signup-options">
            <button type="button" className="signup-option" onClick={() => choose("household")}>
              <span className="signup-option-icon is-green" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 10.5 12 3l9 7.5" />
                  <path d="M5 9.5V21h14V9.5" />
                  <path d="M12 12v6M9 15h6" />
                </svg>
              </span>
              <span>
                <strong>Household sign up</strong>
                <span className="signup-option-text">
                  Start a new household and get an ID to share with housemates.
                </span>
              </span>
            </button>

            <button type="button" className="signup-option" onClick={() => choose("individual")}>
              <span className="signup-option-icon is-blue" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
                </svg>
              </span>
              <span>
                <strong>Individual sign up</strong>
                <span className="signup-option-text">
                  Join a household that already exists, using its household ID.
                </span>
              </span>
            </button>
          </div>
        )}

        {(step === "household" || step === "individual") && (
          <form onSubmit={submit}>
            {error && <p className="login-error" role="alert">{error}</p>}

            {step === "household" && (
              <p className="signup-admin-note">
                <span className="admin-badge">Admin</span>
                You'll be this household's admin, so you can manage its members.
              </p>
            )}

            {step === "household" ? (
              <div className="login-field">
                <label htmlFor="su-household-name">Household name</label>
                <input
                  id="su-household-name"
                  placeholder="e.g. Maple Street House"
                  maxLength={LIMITS.householdName.max}
                  value={form.householdName}
                  onChange={(e) => update("householdName", e.target.value)}
                  autoFocus
                  required
                />
              </div>
            ) : (
              <div className="login-field">
                <label htmlFor="su-household-id">Household ID</label>
                <input
                  id="su-household-id"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Ask a housemate for this"
                  maxLength={LIMITS.householdId.max}
                  value={form.householdId}
                  onChange={(e) => update("householdId", e.target.value.replace(/\D/g, ""))}
                  autoFocus
                  required
                />
              </div>
            )}

            <div className="login-field">
              <label htmlFor="su-name">Your first name</label>
              <input
                id="su-name"
                autoComplete="given-name"
                maxLength={LIMITS.name.max}
                value={form.name}
                onChange={(e) => update("name", e.target.value)}
                required
              />
            </div>

            <div className="login-field">
              <label htmlFor="su-username">User ID</label>
              <input
                id="su-username"
                autoComplete="username"
                autoCapitalize="none"
                placeholder="3–30 letters or numbers"
                maxLength={LIMITS.username.max}
                value={form.username}
                onChange={(e) => update("username", e.target.value)}
                required
              />
            </div>

            <div className="login-field">
              <label htmlFor="su-password">Password</label>
              <input
                id="su-password"
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={form.password}
                onChange={(e) => update("password", e.target.value)}
                required
              />
            </div>

            <div className="login-field">
              <label htmlFor="su-confirm">Confirm password</label>
              <input
                id="su-confirm"
                type="password"
                autoComplete="new-password"
                value={form.confirm}
                onChange={(e) => update("confirm", e.target.value)}
                required
              />
            </div>

            <button type="submit" className="login-button" disabled={loading}>
              {loading
                ? (step === "household" ? "Creating…" : "Sending…")
                : step === "household" ? "Create household" : "Ask to join"}
            </button>
          </form>
        )}

        {step === "created" && newUser && (
          <div className="signup-created">
            <p>
              <strong>{newUser.household.name}</strong> is ready. Share this household ID with your
              housemates so they can join:
            </p>
            <div className="signup-household-id">{newUser.household.id}</div>
            <p className="signup-created-note">
              You'll also need it to log in. Your user ID is <strong>{newUser.username}</strong>,
              and you're the household <span className="admin-badge">Admin</span>
            </p>
            <button type="button" className="login-button" onClick={() => onSignedUp(newUser)}>
              Set up my house →
            </button>
          </div>
        )}

        {step === "requested" && newUser && (
          <div className="signup-created">
            <span className="signup-pending-icon" aria-hidden="true">⏳</span>
            <p>
              Your request to join <strong>{newUser.household.name}</strong> has gone to its admin's inbox.
            </p>
            <p className="signup-created-note">
              Once they approve it, log in with household ID <strong>{newUser.household.id}</strong> and
              user ID <strong>{newUser.username}</strong>. If you try before then, the login page will tell
              you it's still waiting.
            </p>
            <button type="button" className="login-button" onClick={onClose}>
              Back to log in
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
