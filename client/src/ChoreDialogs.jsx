import { useState } from "react";
import { Dialog } from "./Bounty.jsx";
import { LIMITS } from "./limits.js";

// Rename a chore (admin). Used in house setup and in the House chores card.
//   otherNames: the household's other chores, so a repeated name is caught before it's sent
//   onRename(name): may be async; returns an error message to show, or nothing if it worked
export function RenameChoreDialog({ chore, otherNames, onRename, onClose }) {
  const [name, setName] = useState(chore.name);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const trimmed = name.trim();
  const sameName = otherNames.find((n) => n.toLowerCase() === trimmed.toLowerCase());
  const problem = sameName ? `There's already a chore called ${sameName}.` : error;

  async function submit(e) {
    e.preventDefault();
    if (!trimmed || sameName || saving) return;
    if (trimmed === chore.name) return onClose();
    setSaving(true);
    try {
      const refused = await onRename(trimmed);
      if (refused) setError(refused);
      else onClose();
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog title="Rename chore" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="rename-chore">Chore name</label>
          <input
            id="rename-chore"
            value={name}
            maxLength={LIMITS.choreName.max}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "rename-chore-error" : undefined}
            autoFocus
          />
          {problem && <p className="field-error" id="rename-chore-error" role="alert">{problem}</p>}
        </div>
        <div className="dialog-actions rename-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary dialog-primary" disabled={!trimmed || !!sameName || saving}>
            {saving ? "Saving…" : "Save name"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// Confirm deleting a chore (admin). openCount: how many unfinished assignments of it will go too
export function DeleteChoreDialog({ chore, openCount, onConfirm, onClose }) {
  return (
    <Dialog title={`Delete ${chore.name}?`} onClose={onClose}>
      <p className="dialog-text">
        {openCount > 0 && (
          <>
            <strong>
              {openCount === 1 ? "1 unfinished assignment" : `${openCount} unfinished assignments`} of it will be
              removed too
            </strong>
            , including any on the bounty board.{" "}
          </>
        )}
        It can't be assigned any more. Times it's already been done stay in the history, and everyone keeps their
        points. This can't be undone.
      </p>
      <div className="dialog-actions">
        <button className="btn-ghost" onClick={onClose}>Keep it</button>
        <button className="btn-primary dialog-primary btn-danger-solid" onClick={onConfirm}>Delete chore</button>
      </div>
    </Dialog>
  );
}
