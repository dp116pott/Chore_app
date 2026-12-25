import { useId, useRef, useState } from "react";
import { DEFAULT_EFFORT, DEFAULT_FREQUENCY, EFFORTS, EffortPicker, FrequencyPicker } from "./Effort.jsx";
import { LIMITS } from "./limits.js";

// Form for an admin to make a chore of their own: its name, how often it's done and how much effort it takes.
// Used in house setup and, afterwards, in the House chores card.
//   existingNames: the household's chores, so a repeated name is caught before it's sent
//   onAdd({ name, points, frequency }): may be async; returning false keeps what was typed (e.g. the server said no)
//   onClose: if given, shows a Close button
export default function NewChoreForm({ existingNames = [], onAdd, onClose, autoFocus = false, className = "" }) {
  const id = useId();
  const nameRef = useRef(null);
  const [name, setName] = useState("");
  const [points, setPoints] = useState(DEFAULT_EFFORT);
  const [frequency, setFrequency] = useState(DEFAULT_FREQUENCY);
  const [saving, setSaving] = useState(false);

  const trimmed = name.trim();
  const sameName = trimmed && existingNames.find((n) => n.toLowerCase() === trimmed.toLowerCase());
  const effort = EFFORTS.find((e) => e.points === points);

  async function submit(e) {
    e.preventDefault();
    if (!trimmed || sameName || saving) return;
    setSaving(true);
    try {
      const added = await onAdd({ name: trimmed, points, frequency });
      if (added === false) return;
      // Ready for the next one
      setName("");
      setPoints(DEFAULT_EFFORT);
      setFrequency(DEFAULT_FREQUENCY);
      nameRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={`new-chore ${className}`} onSubmit={submit}>
      <div className="field">
        <label htmlFor={`${id}-name`}>Chore name</label>
        <input
          id={`${id}-name`}
          ref={nameRef}
          placeholder="e.g. Clean the windows"
          maxLength={LIMITS.choreName.max}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={sameName ? true : undefined}
          aria-describedby={sameName ? `${id}-error` : undefined}
          autoFocus={autoFocus}
        />
        {sameName && (
          <p className="field-error" id={`${id}-error`}>
            There's already a chore called {sameName}.
          </p>
        )}
      </div>

      <div className="new-chore-details">
        <div className="new-chore-part">
          <label className="new-chore-label" htmlFor={`${id}-often`}>How often</label>
          <FrequencyPicker id={`${id}-often`} value={frequency} onChange={setFrequency} label="How often" />
        </div>
        <div className="new-chore-part">
          <span className="new-chore-label" aria-hidden="true">Effort</span>
          <EffortPicker value={points} onChange={setPoints} label="Effort" />
        </div>
      </div>
      <p className="effort-note new-chore-hint">
        <strong>{effort.label}:</strong> {effort.hint.toLowerCase()}. Worth {points} point{points === 1 ? "" : "s"} each
        time it's done.
      </p>

      <div className="new-chore-actions">
        <button type="submit" className="btn-primary btn-small" disabled={!trimmed || !!sameName || saving}>
          {saving ? "Adding…" : "Add chore"}
        </button>
        {onClose && (
          <button type="button" className="btn-ghost btn-small" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </form>
  );
}
