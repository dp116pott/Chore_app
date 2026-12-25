import { useEffect, useMemo, useState } from "react";
import "./App.css";
import "./HouseSetup.css";
import { DEFAULT_FREQUENCY, EFFORT_NOTE, EffortPicker, FrequencyPicker } from "./Effort.jsx";
import NewChoreForm from "./NewChoreForm.jsx";
import { RenameChoreDialog } from "./ChoreDialogs.jsx";
import { apiFetch } from "./api.js";

// Shown to a new household's admin right after sign up.
// Step 1: pick rooms & features. Step 2: review the suggested chores, then save.
export default function HouseSetup({ user, onDone, onLogout }) {
  const [features, setFeatures] = useState([]);
  const [counts, setCounts] = useState({}); // feature key -> how many (0 = not picked)
  const [step, setStep] = useState(1);
  const [chores, setChores] = useState([]); // { id, name, points, frequency, group, icon, picked, custom?, renamed? }
  const [renaming, setRenaming] = useState(null); // chore being renamed
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/house-options")
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((list) => {
        setFeatures(list);
        // Sensible starting picks
        setCounts({ kitchen: 1, bathroom: 1, living: 1, trash: 1 });
      })
      .catch(() => setError("Couldn't load the setup options. Is the API running?"));
  }, []);

  const pickedCount = useMemo(
    () => Object.values(counts).filter((n) => n > 0).length,
    [counts]
  );

  function toggle(key) {
    setCounts((c) => ({ ...c, [key]: c[key] ? 0 : 1 }));
  }

  function changeCount(key, delta) {
    setCounts((c) => ({ ...c, [key]: Math.min(6, Math.max(0, (c[key] ?? 0) + delta)) }));
  }

  // Turn the picked features into a suggested chore list. Coming back from step 1 keeps the admin's own
  // chores and any changes made to the suggested ones.
  function goToChores() {
    const list = [];
    const before = new Map(chores.map((c) => [c.id, c]));
    for (const f of features) {
      const n = counts[f.key] ?? 0;
      for (let i = 1; i <= n; i++) {
        for (const c of f.chores) {
          const id = `${f.key}-${i}-${c.name}`;
          const old = before.get(id);
          list.push({
            id,
            name: old?.renamed ? old.name : n > 1 ? `${c.name} ${i}` : c.name,
            renamed: old?.renamed,
            points: old?.points ?? c.points,
            frequency: old?.frequency ?? c.frequency ?? DEFAULT_FREQUENCY,
            group: f.label,
            icon: f.icon,
            picked: old?.picked ?? true,
          });
        }
      }
    }
    setChores([...list, ...chores.filter((c) => c.custom)]);
    setError("");
    setStep(2);
  }

  function updateChore(id, patch) {
    setChores((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }

  // The admin's own chore joins the list, ticked, under "Your own"
  function addCustom({ name, points, frequency }) {
    setChores((list) => [
      ...list,
      { id: `custom-${Date.now()}`, name, points, frequency, group: "Your own", icon: "✏️", picked: true, custom: true },
    ]);
  }

  async function finish() {
    const picked = chores.filter((c) => c.picked).map(({ name, points, frequency }) => ({ name, points, frequency }));
    if (!picked.length) {
      setError("Pick at least one chore.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const r = await apiFetch(`/api/households/${user.household.id}/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chores: picked }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? "Couldn't reach the server. Is the API running?");
      onDone(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // Group the chore list by the feature it came from
  const groups = [];
  for (const c of chores) {
    let g = groups.find((x) => x.label === c.group);
    if (!g) groups.push((g = { label: c.group, icon: c.icon, items: [] }));
    g.items.push(c);
  }
  const pickedChores = chores.filter((c) => c.picked);

  return (
    <div className="setup-page">
      <header className="setup-top">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 10.5 12 3l9 7.5" />
              <path d="M5 9.5V21h14V9.5" />
              <path d="m9 14 2 2 4-4" />
            </svg>
          </span>
          House Chores
        </div>
        <button className="btn-ghost" onClick={onLogout}>Log out</button>
      </header>

      <main className="setup-main">
        <ol className="setup-steps" aria-label="Setup progress">
          <li className={step === 1 ? "is-current" : "is-done"}>
            <span>1</span> Your house
          </li>
          <li className={step === 2 ? "is-current" : ""}>
            <span>2</span> Chores
          </li>
        </ol>

        {error && <p className="login-error" role="alert">{error}</p>}

        {step === 1 && (
          <>
            <h1>Set up {user.household.name}</h1>
            <p className="setup-lead">
              What does your house have? Pick everything that applies, and we'll suggest chores to match.
            </p>

            <div className="feature-grid">
              {features.map((f) => {
                const n = counts[f.key] ?? 0;
                return (
                  <div key={f.key} className={`feature${n ? " is-picked" : ""}`}>
                    <button
                      type="button"
                      className="feature-toggle"
                      onClick={() => toggle(f.key)}
                      aria-pressed={n > 0}
                    >
                      <span className="feature-icon" aria-hidden="true">{f.icon}</span>
                      <span className="feature-label">{f.label}</span>
                      <span className="feature-check" aria-hidden="true">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                             strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="m5 12 5 5 9-10" />
                        </svg>
                      </span>
                    </button>
                    {f.countable && n > 0 && (
                      <div className="stepper" aria-label={`Number of ${f.label.toLowerCase()}s`}>
                        <button type="button" onClick={() => changeCount(f.key, -1)} aria-label="Fewer">−</button>
                        <span>{n}</span>
                        <button type="button" onClick={() => changeCount(f.key, 1)} aria-label="More">+</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="setup-actions">
              <span className="setup-hint">
                {pickedCount} picked
              </span>
              <button
                type="button"
                className="btn-primary setup-next"
                onClick={goToChores}
                disabled={!pickedCount}
              >
                Next: choose chores →
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1>Choose your chores</h1>
            <p className="setup-lead">
              Here's what we suggest. Untick anything you don't need, rename chores, set how often each one is
              done, or add your own. You can change any of this later.
            </p>

            <div className="chore-groups">
              {groups.map((g) => (
                <section key={g.label} className="card chore-group">
                  <h2>
                    <span aria-hidden="true">{g.icon}</span> {g.label}
                  </h2>
                  <ul>
                    {g.items.map((c) => (
                      <li key={c.id} className={c.picked ? "" : "is-off"}>
                        <label className="pick">
                          <input
                            type="checkbox"
                            checked={c.picked}
                            onChange={(e) => updateChore(c.id, { picked: e.target.checked })}
                          />
                          <span>{c.name}</span>
                        </label>
                        <button
                          type="button"
                          className="chore-edit"
                          onClick={() => setRenaming(c)}
                          aria-label={`Rename ${c.name}`}
                        >
                          Rename
                        </button>
                        {c.custom && (
                          <button
                            type="button"
                            className="chore-edit is-danger"
                            onClick={() => setChores((list) => list.filter((x) => x.id !== c.id))}
                            aria-label={`Delete ${c.name}`}
                          >
                            Delete
                          </button>
                        )}
                        <div className="chore-controls">
                          <FrequencyPicker
                            value={c.frequency}
                            onChange={(frequency) => updateChore(c.id, { frequency })}
                            disabled={!c.picked}
                            label={`How often for ${c.name}`}
                          />
                          <EffortPicker
                            value={c.points}
                            onChange={(points) => updateChore(c.id, { points })}
                            disabled={!c.picked}
                            label={`Effort for ${c.name}`}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}

              <section className="card chore-group">
                <h2><span aria-hidden="true">✏️</span> Add your own</h2>
                <p className="effort-note custom-note">
                  Something we didn't suggest? Name it, say how often it's done and how much effort it takes.{" "}
                  {EFFORT_NOTE}
                </p>
                <NewChoreForm existingNames={chores.map((c) => c.name)} onAdd={addCustom} />
              </section>
            </div>

            <div className="setup-actions">
              <button type="button" className="btn-ghost" onClick={() => setStep(1)}>← Back</button>
              <span className="setup-hint">{pickedChores.length} chores</span>
              <button
                type="button"
                className="btn-primary setup-next"
                onClick={finish}
                disabled={saving || !pickedChores.length}
              >
                {saving ? "Saving…" : "Finish setup"}
              </button>
            </div>
          </>
        )}
      </main>

      {renaming && (
        <RenameChoreDialog
          chore={renaming}
          otherNames={chores.filter((c) => c.id !== renaming.id).map((c) => c.name)}
          onRename={(name) => updateChore(renaming.id, { name, renamed: true })}
          onClose={() => setRenaming(null)}
        />
      )}
    </div>
  );
}
