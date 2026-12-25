import { useEffect, useMemo, useRef, useState } from "react";
import { fromISO, prettyDate, toISO, todayISO } from "./dates.js";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

// Calendar pop-up for picking a due date.
// blockedReason(iso) returns why a day can't be picked (it's greyed out), or null if it's free.
// markedDates are days to show a small dot on (e.g. when this chore is already due).
// label names the pop-up; legend={false} hides the key to the chore markings. Past days can never be picked.
export default function DatePicker({
  value, onChange, blockedReason = () => null, markedDates = new Set(), id, label = "Choose a due date", legend = true,
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => {
    const base = fromISO(value || todayISO());
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const wrapRef = useRef(null);
  const today = todayISO();

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => wrapRef.current && !wrapRef.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    if (!open && value) {
      const v = fromISO(value);
      setMonth(new Date(v.getFullYear(), v.getMonth(), 1));
    }
    setOpen((o) => !o);
  }

  // 6 weeks starting on the Monday on or before the 1st
  const days = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - ((start.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [month]);

  const shiftMonth = (n) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const atCurrentMonth =
    month.getFullYear() === new Date().getFullYear() && month.getMonth() === new Date().getMonth();

  return (
    <div className="datepicker" ref={wrapRef}>
      <button
        type="button"
        id={id}
        className={`datepicker-trigger${value ? "" : " is-empty"}${open ? " is-open" : ""}`}
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
          <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
        </svg>
        <span>{value ? prettyDate(value, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "Pick a date"}</span>
      </button>

      {open && (
        <div className="datepicker-pop" role="dialog" aria-label={label}>
          <div className="datepicker-head">
            <button type="button" className="datepicker-nav" onClick={() => shiftMonth(-1)}
                    disabled={atCurrentMonth} aria-label="Previous month">‹</button>
            <span className="datepicker-month">
              {month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            </span>
            <button type="button" className="datepicker-nav" onClick={() => shiftMonth(1)} aria-label="Next month">›</button>
          </div>

          <div className="datepicker-grid" role="grid">
            {WEEKDAYS.map((w) => (
              <span key={w} className="datepicker-weekday" aria-hidden="true">{w}</span>
            ))}
            {days.map((d) => {
              const iso = toISO(d);
              const outside = d.getMonth() !== month.getMonth();
              const past = iso < today;
              const reason = past ? "In the past" : blockedReason(iso);
              const classes = [
                "datepicker-day",
                outside && "is-outside",
                iso === today && "is-today",
                iso === value && "is-selected",
                reason && "is-blocked",
                !past && reason && "is-conflict",
                markedDates.has(iso) && "is-marked",
              ].filter(Boolean).join(" ");
              return (
                <button
                  key={iso}
                  type="button"
                  className={classes}
                  disabled={Boolean(reason)}
                  title={reason ?? undefined}
                  aria-label={`${prettyDate(iso, { weekday: "long", month: "long", day: "numeric" })}${reason ? `, unavailable: ${reason}` : ""}`}
                  aria-pressed={iso === value}
                  onClick={() => {
                    onChange(iso);
                    setOpen(false);
                  }}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>

          <div className="datepicker-legend">
            {legend && (
              <>
                <span><i className="legend-swatch is-conflict" /> Unavailable</span>
                <span><i className="legend-dot" /> Already due</span>
              </>
            )}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
              }}
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
