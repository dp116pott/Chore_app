// Dates are "YYYY-MM-DD" strings throughout, in local time
export function toISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
export const fromISO = (s) => new Date(s + "T00:00");
export const todayISO = () => toISO(new Date());

export function prettyDate(iso, opts = { weekday: "short", month: "short", day: "numeric" }) {
  return fromISO(iso).toLocaleDateString(undefined, opts);
}

// Add one frequency period, the way the server does (a month after Jan 31 is Feb 28)
export function addPeriod(iso, frequency) {
  const d = fromISO(iso);
  if (frequency === "monthly") {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, lastDay));
  } else {
    d.setDate(d.getDate() + { daily: 1, weekly: 7, biweekly: 14 }[frequency]);
  }
  return toISO(d);
}

// Two due dates of the same chore clash when each is less than one period after the other
// (the same rule the server uses)
export function datesClash(a, b, frequency) {
  return a < addPeriod(b, frequency) && b < addPeriod(a, frequency);
}
