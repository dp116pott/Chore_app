import { useEffect, useState } from "react";
import { effortLabel } from "./Effort.jsx";
import ScrollList from "./ScrollList.jsx";

export function formatDue(dueDate) {
  const due = new Date(dueDate + "T00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due - today) / 86400000);
  if (days === 0) return { label: "Due today", tone: "soon" };
  if (days === 1) return { label: "Due tomorrow", tone: "soon" };
  if (days < 0) return { label: `Overdue · ${due.toLocaleDateString()}`, tone: "late" };
  return { label: `Due ${due.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`, tone: "" };
}

// Chores up for grabs: dropped by a housemate, or posted open with nobody assigned
export function BountyBoard({ items, user, onClaim, onTakeBack }) {
  return (
    <section className="card bounty-card">
      <div className="card-head">
        <h2>
          <span aria-hidden="true">📌</span> Bounty board
        </h2>
        <span className={`count${items.length ? " count-bounty" : ""}`}>{items.length} up for grabs</span>
      </div>
      {items.length === 0 ? (
        <div className="empty">Nothing up for grabs. Dropped chores show up here.</div>
      ) : (
        <ScrollList className="bounty-list" label="Bounty board">
          {items.map((a) => {
            const due = formatDue(a.due_date);
            const mine = a.assigned_to_id === user.id;
            return (
              <li key={a.id} className="bounty">
                <span className="bounty-points" title={`${effortLabel(a.points)} chore`}>
                  +{a.points}
                  <small>pts</small>
                </span>
                <div className="chore-main">
                  <span className="chore-name">{a.chore}</span>
                  <span className="chore-meta">
                    <span className={`chore-due ${due.tone}`}>{due.label}</span>
                    <span>
                      {a.dropped_by ? (a.dropped_by_id === user.id ? "You dropped this" : `Dropped by ${a.dropped_by}`) : "Open to anyone"}
                    </span>
                  </span>
                </div>
                {mine ? (
                  <button className="btn-ghost btn-small" onClick={() => onTakeBack(a)}>Take back</button>
                ) : (
                  <button className="btn-primary btn-small" onClick={() => onClaim(a)}>Pick up</button>
                )}
              </li>
            );
          })}
        </ScrollList>
      )}
    </section>
  );
}

// Pop-up shell, using the same modal styles as sign up
export function Dialog({ title, onClose, onBack, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <div className="modal-header">
          {onBack && (
            <button type="button" className="modal-back" onClick={onBack} aria-label="Back">←</button>
          )}
          <h2 id="dialog-title">{title}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DropDialog({ assignment, onConfirm, onClose }) {
  return (
    <Dialog title="Drop this chore?" onClose={onClose}>
      <div className="dialog-chore">
        <strong>{assignment.chore}</strong>
        <span>{formatDue(assignment.due_date).label}</span>
      </div>
      <p className="dialog-text">
        It goes on the bounty board for a housemate to pick up. Until someone does, it's still
        yours, and you can take it back.
      </p>
      <div className="dialog-actions">
        <button className="btn-ghost" onClick={onClose}>Keep it</button>
        <button className="btn-primary dialog-primary" onClick={onConfirm}>Drop to bounty board</button>
      </div>
    </Dialog>
  );
}

// Shown when someone ticks a chore they've dropped: it has to come off the bounty board first
export function TakeBackFirstDialog({ assignment, onTakeBack, onClose }) {
  return (
    <Dialog title="Take it back first" onClose={onClose}>
      <div className="dialog-chore">
        <strong>{assignment.chore}</strong>
        <span>📌 On the bounty board · {formatDue(assignment.due_date).label}</span>
      </div>
      <p className="dialog-text">
        You dropped this chore, so it can't be marked done. If you want to do it yourself,
        take it back from the bounty board first.
      </p>
      <div className="dialog-actions">
        <button className="btn-ghost" onClick={onClose}>Leave it on the board</button>
        <button className="btn-primary dialog-primary" onClick={onTakeBack}>Take it back</button>
      </div>
    </Dialog>
  );
}

// Swap in three steps: pick a housemate, pick one of their chores, then send the request
export function SwapDialog({ assignment, members, options, onSend, onClose }) {
  const [personId, setPersonId] = useState(null);
  const [want, setWant] = useState(null);

  const person = members.find((m) => m.id === personId);
  const theirChores = options.filter((o) => o.assigned_to_id === personId);
  const step = !person ? 1 : !want ? 2 : 3;

  function back() {
    if (want) setWant(null);
    else setPersonId(null);
  }

  return (
    <Dialog
      title={step === 1 ? "Swap with who?" : step === 2 ? `${person.name}'s chores` : "Send swap request"}
      onClose={onClose}
      onBack={step > 1 ? back : null}
    >
      <ol className="swap-steps" aria-label="Swap steps">
        <li className={step === 1 ? "is-current" : "is-done"}>Housemate</li>
        <li className={step === 2 ? "is-current" : step > 2 ? "is-done" : ""}>Their chore</li>
        <li className={step === 3 ? "is-current" : ""}>Send</li>
      </ol>

      {step === 1 && (
        <>
          <p className="dialog-text">Who do you want to trade your <strong>{assignment.chore}</strong> with?</p>
          {members.length === 0 ? (
            <div className="empty">You don't have any housemates yet.</div>
          ) : (
            <ScrollList className="swap-options" label="Housemates">
              {members.map((m) => {
                const count = options.filter((o) => o.assigned_to_id === m.id).length;
                return (
                  <li key={m.id}>
                    <button type="button" className="swap-option" onClick={() => setPersonId(m.id)} disabled={!count}>
                      <span className="avatar" aria-hidden="true">{initials(m.name)}</span>
                      <span className="chore-main">
                        <span className="chore-name">{m.name}</span>
                        <span className="chore-meta">
                          {count ? `${count} chore${count > 1 ? "s" : ""} to swap for` : "No chores to swap for"}
                        </span>
                      </span>
                      {count > 0 && <span className="swap-option-cta">→</span>}
                    </button>
                  </li>
                );
              })}
            </ScrollList>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <p className="dialog-text">Which of {person.name}'s chores would you take instead?</p>
          <ScrollList className="swap-options" label={`${person.name}'s chores`}>
            {theirChores.map((o) => (
              <li key={o.id}>
                <button type="button" className="swap-option" onClick={() => setWant(o)}>
                  <span className="chore-main">
                    <span className="chore-name">{o.chore}</span>
                    <span className="chore-meta">
                      <span>{formatDue(o.due_date).label}</span>
                      <span>· {effortLabel(o.points)}</span>
                    </span>
                  </span>
                  <span className="swap-option-cta">→</span>
                </button>
              </li>
            ))}
          </ScrollList>
        </>
      )}

      {step === 3 && (
        <>
          <div className="swap-summary">
            <div className="dialog-chore">
              <span className="dialog-kicker">You give</span>
              <strong>{assignment.chore}</strong>
              <span>{formatDue(assignment.due_date).label} · {effortLabel(assignment.points)}</span>
            </div>
            <span className="swap-arrow" aria-hidden="true">⇄</span>
            <div className="dialog-chore">
              <span className="dialog-kicker">You get</span>
              <strong>{want.chore}</strong>
              <span>{formatDue(want.due_date).label} · {effortLabel(want.points)}</span>
            </div>
          </div>
          <p className="dialog-text">
            {person.name} gets this request in their inbox. Nothing changes until they accept.
          </p>
          <div className="dialog-actions">
            <button className="btn-ghost" onClick={back}>Back</button>
            <button className="btn-primary dialog-primary" onClick={() => onSend(want)}>
              Send request to {person.name}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function initials(name) {
  return name
    .replace(/ \([^)]*\)$/, "") // leave out a login ID added to a repeated name, as in "Sam (sam2)"
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
