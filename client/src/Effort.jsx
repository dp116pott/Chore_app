// Effort levels people pick instead of typing points. The app stores the number.
export const EFFORTS = [
  { points: 1, label: "Quick", hint: "Under 10 min" },
  { points: 2, label: "Medium", hint: "10–30 min" },
  { points: 3, label: "Big", hint: "Over 30 min or unpleasant" },
];

export const DEFAULT_EFFORT = 2;

export function effortLabel(points) {
  return EFFORTS.find((e) => e.points === points)?.label ?? "Big";
}

export const EFFORT_NOTE = "Bigger chores count for more, so the work evens out.";

// Three-way segmented picker: Quick / Medium / Big
export function EffortPicker({ value, onChange, disabled, label }) {
  return (
    <div className="effort" role="radiogroup" aria-label={label ?? "Effort"}>
      {EFFORTS.map((e) => (
        <button
          key={e.points}
          type="button"
          role="radio"
          aria-checked={value === e.points}
          className={value === e.points ? "is-on" : ""}
          onClick={() => onChange(e.points)}
          disabled={disabled}
          title={e.hint}
        >
          {e.label}
        </button>
      ))}
    </div>
  );
}

// How often a chore is done. Two copies of a chore can't be due within one period of each other.
export const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
];

export const DEFAULT_FREQUENCY = "weekly";

export function frequencyLabel(value) {
  return FREQUENCIES.find((f) => f.value === value)?.label ?? "Weekly";
}

// Small pill-shaped dropdown: Daily / Weekly / Every 2 weeks / Monthly
export function FrequencyPicker({ id, value, onChange, disabled, label }) {
  return (
    <select
      id={id}
      className="frequency"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={label ?? "How often"}
      title="How often this chore is done"
    >
      {FREQUENCIES.map((f) => (
        <option key={f.value} value={f.value}>{f.label}</option>
      ))}
    </select>
  );
}
