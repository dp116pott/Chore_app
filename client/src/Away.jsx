import { useState } from "react";
import DatePicker from "./DatePicker.jsx";
import { prettyDate, todayISO } from "./dates.js";

// Small label for someone who's away now, or will be from a later date
export function AwayChip({ from }) {
  if (!from) return null;
  return (
    <span className="chip chip-away">
      {from <= todayISO() ? "Away" : `Away from ${prettyDate(from, { month: "short", day: "numeric" })}`}
    </span>
  );
}

// Mark yourself away from a date, or remove the marker. There's no end date: it lasts until it's removed.
//   awayFrom: "YYYY-MM-DD", or null if you're not marked as away
//   openCount: how many unfinished chores you have
//   onSet(date) and onClear() may be async
export function AwayCard({ awayFrom, openCount, onSet, onClear }) {
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState(false);
  const started = awayFrom && awayFrom <= todayISO();

  async function run(action) {
    setSaving(true);
    try {
      await action();
      setDate("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>{awayFrom ? "You're marked as away" : "Going away?"}</h2>
        <AwayChip from={awayFrom} />
      </div>
      {awayFrom ? (
        <>
          <p className="effort-note form-note">
            {started
              ? "You won't be given any chores. The ones you hadn't finished went to the bounty board."
              : `You won't be given chores due from ${prettyDate(awayFrom)} on. Any you haven't finished by that day go to the bounty board.`}{" "}
            This lasts until you remove it.
          </p>
          <button type="button" className="btn-ghost" onClick={() => run(onClear)} disabled={saving}>
            {started ? "I'm back: remove away marker" : "Remove away marker"}
          </button>
        </>
      ) : (
        <form
          className="assign-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => onSet(date));
          }}
        >
          <p className="effort-note away-note">
            Pick the day you leave. You won't be given chores due from then on, and any you haven't finished by that
            day go to the bounty board.
          </p>
          <div className="field">
            <label htmlFor="away-from">Away from</label>
            <DatePicker id="away-from" value={date} onChange={setDate} label="Choose the day you leave" legend={false} />
          </div>
          {date === todayISO() && openCount > 0 && (
            <p className="effort-note form-hint">
              That's today, so your {openCount === 1 ? "chore goes" : `${openCount} chores go`} to the bounty board
              right away.
            </p>
          )}
          <button type="submit" className="btn-primary" disabled={!date || saving}>Mark me as away</button>
        </form>
      )}
    </section>
  );
}
