import { useState } from "react";
import DatePicker from "./DatePicker.jsx";
import { FREQUENCIES, frequencyLabel } from "./Effort.jsx";
import { fromISO, prettyDate, toISO, todayISO } from "./dates.js";

// A sensible first reset: tomorrow for daily, next Monday for weekly ones, the 1st of next month for monthly
function firstReset(frequency) {
  const d = fromISO(todayISO());
  if (frequency === "daily") d.setDate(d.getDate() + 1);
  else if (frequency === "monthly") d.setMonth(d.getMonth() + 1, 1);
  else d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return toISO(d);
}

// Under the Scoreboard heading: when points reset. The admin can change it.
//   schedule: { frequency, next, since }, where frequency is null if points never reset
//   onSave({ frequency, next }): async; returns false if the server refused
export default function PointsReset({ schedule, isAdmin, onSave }) {
  const [editing, setEditing] = useState(false);
  const [frequency, setFrequency] = useState("");
  const [next, setNext] = useState("");
  const [saving, setSaving] = useState(false);

  function edit() {
    setFrequency(schedule.frequency ?? "");
    setNext(schedule.next ?? "");
    setEditing(true);
  }

  function pickFrequency(value) {
    setFrequency(value);
    setNext(value === schedule.frequency ? schedule.next : value ? firstReset(value) : "");
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await onSave(frequency ? { frequency, next } : { frequency: null });
      if (saved !== false) setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="reset-line">
        <span>
          {schedule.frequency
            ? `Points reset ${frequencyLabel(schedule.frequency).toLowerCase()}. Next reset: ${prettyDate(schedule.next)}.`
            : "Points never reset."}
          {schedule.since && ` Counting since ${prettyDate(schedule.since, { month: "short", day: "numeric" })}.`}
        </span>
        {isAdmin && !editing && (
          <button type="button" className="chore-edit" onClick={edit} aria-label="Change when points reset">
            Change
          </button>
        )}
      </div>

      {editing && (
        <form className="new-chore new-chore-panel" onSubmit={save}>
          <label className="field">
            <span>Reset points</span>
            <select id="reset-often" value={frequency} onChange={(e) => pickFrequency(e.target.value)}>
              <option value="">Never</option>
              {FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </label>
          {frequency && (
            <div className="field">
              <label htmlFor="reset-next">Next reset</label>
              <DatePicker
                id="reset-next"
                value={next}
                onChange={setNext}
                blockedReason={(iso) => (iso === todayISO() ? "Pick tomorrow or later" : null)}
                label="Choose the next reset"
                legend={false}
              />
            </div>
          )}
          <p className="effort-note new-chore-hint">
            {frequency
              ? "At the start of that day everyone goes back to 0, and again on the same schedule after that. Finished chores stay in the history."
              : "Points keep adding up. Any earlier reset isn't undone."}
          </p>
          <div className="new-chore-actions">
            <button type="submit" className="btn-primary btn-small" disabled={saving || (frequency && !next)}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn-ghost btn-small" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
    </>
  );
}
