import { useEffect, useRef, useState } from "react";
import "./App.css";
import { EFFORT_NOTE, EffortPicker, FrequencyPicker, effortLabel, frequencyLabel } from "./Effort.jsx";
import { BountyBoard, Dialog, DropDialog, SwapDialog, TakeBackFirstDialog, formatDue, initials } from "./Bounty.jsx";
import Inbox from "./Inbox.jsx";
import DatePicker from "./DatePicker.jsx";
import PointsReset from "./PointsReset.jsx";
import { AwayCard, AwayChip } from "./Away.jsx";
import { apiFetch } from "./api.js";
import { datesClash, prettyDate, todayISO } from "./dates.js";
import ScrollList from "./ScrollList.jsx";
import NewChoreForm from "./NewChoreForm.jsx";
import { DeleteChoreDialog, RenameChoreDialog } from "./ChoreDialogs.jsx";
import { ChangePasswordDialog, ResetCodeDialog } from "./PasswordDialogs.jsx";

const TABS = [
  { key: "home", label: "Home" },
  { key: "bounty", label: "Bounty board" },
  { key: "history", label: "History" },
  { key: "inbox", label: "Inbox" },
];

const withinADay = (time) => Date.now() - new Date(time) < 24 * 60 * 60 * 1000;
const isOverdue = (assignment) => assignment.due_date < todayISO();

// The open tab lives in the URL (#bounty, #inbox…) so refreshing keeps it
function tabFromHash() {
  const key = window.location.hash.slice(1);
  return TABS.some((t) => t.key === key) ? key : "home";
}

export default function App({ user, onAccountChange, onLogout }) {
  const [tab, setTab] = useState(tabFromHash);
  const [assignments, setAssignments] = useState([]);
  const [scores, setScores] = useState([]);
  const [chores, setChores] = useState([]);
  const [newChoreId, setNewChoreId] = useState("");
  const [newDueDate, setNewDueDate] = useState("");
  const [pickedBoard, setPickedBoard] = useState(false); // admin chose "Bounty board" for the new assignment
  // Only the admin can assign chores; everyone else can only post to the bounty board
  const newToBoard = user.role !== "admin" || pickedBoard;
  const [suggestions, setSuggestions] = useState([]);
  const [addingChore, setAddingChore] = useState(false); // admin has the new-chore form open
  const [pointsReset, setPointsReset] = useState(null); // { frequency, next, since }: when points go back to 0
  const [renaming, setRenaming] = useState(null); // chore the admin is renaming
  const [deleting, setDeleting] = useState(null); // chore the admin is about to delete
  const [swaps, setSwaps] = useState([]);
  const [joinRequests, setJoinRequests] = useState([]); // admin only
  const [members, setMembers] = useState([]); // admin only: everyone in the household, with roles
  const [removing, setRemoving] = useState(null); // member the admin is about to remove
  const [promoting, setPromoting] = useState(null); // member the admin is about to hand the admin role to
  const [resetting, setResetting] = useState(null); // member the admin is making a password reset code for
  const [changingPassword, setChangingPassword] = useState(false); // the change-password form is open
  const [dismissing, setDismissing] = useState(null); // overdue-chore alert the admin is about to dismiss
  const [dropping, setDropping] = useState(null); // assignment being dropped
  const [swapping, setSwapping] = useState(null); // assignment being offered in a swap
  const [blockedDone, setBlockedDone] = useState(null); // dropped chore someone tried to tick off
  const [notifications, setNotifications] = useState([]);
  const [freshIds, setFreshIds] = useState(new Set()); // notifications that were unread when the inbox opened
  const [notice, setNotice] = useState(null); // { text, tone, action?: { label, run } }
  const noticeTimer = useRef();
  // Suggestions the admin said "Not now" to, as "choreId:points" (a new effort level brings it back)
  const [dismissed, setDismissed] = useState(
    () => new Set(JSON.parse(localStorage.getItem("dismissedSuggestions") ?? "[]"))
  );

  async function loadData() {
    const responses = await Promise.all(
      ["assignments", "scoreboard", "chores", "swaps", "notifications", "me"].map((path) => apiFetch(`/api/${path}`))
    );
    // Session over: the app is already heading back to the login page
    if (responses.some((r) => !r.ok)) return;
    const [a, s, c, sw, n, me] = await Promise.all(responses.map((r) => r.json()));
    setNotifications(n);
    setAssignments(a);
    setScores(s);
    setChores(c);
    setSwaps(sw);
    const pr = await apiFetch("/api/points-reset");
    setPointsReset(pr.ok ? await pr.json() : null);
    // The admin role may have been handed over since this page last checked
    if (me.role !== user.role) onAccountChange(me);
    if (me.role === "admin") {
      const [sg, jr, mb] = await Promise.all(
        ["chores/suggestions", "join-requests", "members"].map((path) => apiFetch(`/api/${path}`))
      );
      setSuggestions(sg.ok ? await sg.json() : []);
      setJoinRequests(jr.ok ? await jr.json() : []);
      setMembers(mb.ok ? await mb.json() : []);
    } else {
      setSuggestions([]);
      setJoinRequests([]);
      setMembers([]);
    }
  }

  useEffect(() => {
    loadData();
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Opening the inbox marks notifications read; they stay highlighted until you leave it
  useEffect(() => {
    if (tab !== "inbox") {
      setFreshIds(new Set());
      return;
    }
    const unread = notifications.filter((x) => !x.read_at);
    if (!unread.length) return;
    setFreshIds((prev) => new Set([...prev, ...unread.map((x) => x.id)]));
    setNotifications((list) => list.map((x) => (x.read_at ? x : { ...x, read_at: new Date().toISOString() })));
    apiFetch("/api/notifications/read", { method: "POST" });
  }, [tab, notifications]);

  function openTab(key) {
    window.location.hash = key === "home" ? "" : key;
    setTab(key);
  }

  // Show a message at the bottom; one with a button (like Undo) stays up longer
  function flash(text, tone = "ok", action = null) {
    setNotice({ text, tone, action });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), action ? 10000 : 4000);
  }

  // Send an action for this user, then refresh; shows the server's error if it refuses
  async function act(url, body, success, method = "POST") {
    const r = await apiFetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) flash(data.error ?? "Something went wrong. Try again.", "error");
    else if (success) flash(success);
    loadData();
  }

  function dismissSuggestion(sg) {
    const next = new Set(dismissed).add(`${sg.choreId}:${sg.points}`);
    localStorage.setItem("dismissedSuggestions", JSON.stringify([...next]));
    setDismissed(next);
  }

  async function acceptSuggestion(sg) {
    await changeChore(sg.choreId, { points: sg.suggestedPoints });
    loadData();
  }

  // Stop a chore repeating. Ones already assigned stay; assigning it again starts a new schedule.
  function stopRepeating(c) {
    act(`/api/chores/${c.id}`, { repeat: false }, `${c.name} won't repeat any more. Assign it to start again.`, "PATCH");
  }

  // Admin changes when everyone's points go back to 0
  async function savePointsReset(schedule) {
    const r = await apiFetch("/api/points-reset", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(schedule),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      flash(data.error ?? "Something went wrong. Try again.", "error");
      return false;
    }
    setPointsReset(data);
    flash(data.frequency ? `Points will next reset ${prettyDate(data.next)}.` : "Points won't reset.");
    return true;
  }

  function setAway(from) {
    return act("/api/away", { from },
      from <= todayISO() ? "You're marked as away." : `You'll be away from ${prettyDate(from)}.`);
  }

  function clearAway() {
    return act("/api/away", {}, "Away marker removed. You can be given chores again.", "DELETE");
  }

  // Admin changes a chore's effort or how often it's done; past scores keep their old points
  async function changeChore(choreId, patch) {
    setChores((list) => list.map((c) => (c.id === choreId ? { ...c, ...patch } : c)));
    const r = await apiFetch(`/api/chores/${choreId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!r.ok) loadData();
  }

  // Admin creates a new chore for the household. The form stays open, so several can be added in a row.
  async function addChore(chore) {
    const r = await apiFetch("/api/chores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chore),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      flash(data.error ?? "Something went wrong. Try again.", "error");
      return false;
    }
    flash(`${data.name} added. You can assign it now.`);
    // Not awaited: the form clears first, so the new name doesn't flash up as "already a chore"
    loadData();
    return true;
  }

  // Admin renames a chore; returns the server's error, if any, for the dialog to show
  async function renameChore(name) {
    const r = await apiFetch(`/api/chores/${renaming.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return data.error ?? "Something went wrong. Try again.";
    flash(`${renaming.name} is now called ${data.name}.`);
    loadData();
  }

  // Admin deletes a chore, along with its unfinished assignments
  async function confirmDelete() {
    const c = deleting;
    setDeleting(null);
    if (Number(newChoreId) === c.id) setNewChoreId("");
    await act(`/api/chores/${c.id}`, {}, `${c.name} was deleted.`, "DELETE");
  }

  async function addAssignment(e) {
    e.preventDefault();
    const r = await apiFetch("/api/assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choreId: Number(newChoreId), dueDate: newDueDate, toBoard: newToBoard }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      flash(data.error ?? "Something went wrong. Try again.", "error");
    } else {
      setNewChoreId("");
      setNewDueDate("");
      const repeats = user.role === "admin" && selectedChore
        ? ` It'll repeat ${frequencyLabel(selectedChore.frequency).toLowerCase()}.` : "";
      flash((newToBoard ? "Posted to the bounty board." : "Chore assigned.") + repeats);
    }
    loadData();
  }

  // Tick off a chore, with a few seconds to undo it (after that, for a day, from the History tab)
  async function markDone(a) {
    const r = await apiFetch(`/api/assignments/${a.id}/complete`, { method: "PATCH" });
    const data = await r.json().catch(() => ({}));
    if (r.ok) flash(`${a.chore} done. +${a.points} pts`, "ok", { label: "Undo", run: () => undoDone(a) });
    else flash(data.error ?? "Something went wrong. Try again.", "error");
    loadData();
  }

  function undoDone(a) {
    setNotice(null);
    return act(`/api/assignments/${a.id}/undo-complete`, {}, `${a.chore} isn't done any more. It's back on your list.`);
  }

  async function takeBackBlocked() {
    const a = blockedDone;
    setBlockedDone(null);
    await act(`/api/assignments/${a.id}/take-back`, {}, `${a.chore} is back on your list. You can mark it done now.`);
  }

  async function confirmDrop() {
    const a = dropping;
    setDropping(null);
    await act(`/api/assignments/${a.id}/drop`, {}, `${a.chore} is on the bounty board.`);
  }

  async function sendSwap(want) {
    const offer = swapping;
    setSwapping(null);
    await act("/api/swaps", { offerId: offer.id, wantId: want.id },
      `Request sent to ${want.assigned_to}. You'll see the answer in your inbox.`);
  }

  // Admin removes a member; their unfinished chores go to the bounty board
  async function confirmRemove() {
    const m = removing;
    setRemoving(null);
    await act(`/api/members/${m.id}`, {}, `${m.display_name} was removed from the household.`, "DELETE");
  }

  // Admin hands the role to a housemate and becomes a regular member; loadData then picks up the change
  async function confirmPromote() {
    const m = promoting;
    setPromoting(null);
    await act(`/api/members/${m.id}/make-admin`, {}, `${m.display_name} is the admin now. You're a regular member.`);
  }

  // Admin makes a one-time code for a member who forgot their password; returns { code, expiresAt } or { error }
  async function createResetCode() {
    const r = await apiFetch(`/api/members/${resetting.id}/reset-code`, { method: "POST" });
    const data = await r.json().catch(() => ({}));
    return r.ok ? data : { error: data.error ?? "Something went wrong. Try again." };
  }

  // Change your own password; returns the server's error, if any, for the dialog to show
  async function changePassword(currentPassword, newPassword) {
    const r = await apiFetch("/api/me/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return data.error ?? "Something went wrong. Try again.";
    flash("Password changed. Your other devices have been logged out.");
  }

  // Admin closes an overdue chore: worth 0 points, no longer due
  async function confirmDismiss() {
    const n = dismissing;
    setDismissing(null);
    const r = await apiFetch(`/api/assignments/${n.assignment_id}/dismiss`, { method: "POST" });
    const data = await r.json().catch(() => ({}));
    if (r.ok) {
      flash(`${n.chore} was dismissed. Nobody gets points for it.`, "ok", {
        label: "Undo",
        run: () => restoreChore(n.assignment_id, n.chore),
      });
    } else {
      flash(data.error ?? "Something went wrong. Try again.", "error");
    }
    loadData();
  }

  // Undo a dismissal: the chore is open and due again, worth what it was before
  function restoreChore(assignmentId, name) {
    setNotice(null);
    act(`/api/assignments/${assignmentId}/undismiss`, {}, `${name} is back and due again.`);
  }

  // Admin lets someone into the household, or turns them away
  function answerJoin(request, action) {
    act(`/api/join-requests/${request.id}/${action}`, {},
      action === "approve" ? `${request.name} can log in now.` : `Request from ${request.name} denied.`);
  }

  function respondToSwap(swap, action) {
    const messages = { accept: "Swapped! Check your chores.", decline: "Swap declined.", cancel: "Request cancelled." };
    act(`/api/swaps/${swap.id}/${action}`, {}, messages[action]);
  }

  // One open chore. Only the person it's assigned to can tick it off.
  function renderChore(a, { showAssignee }) {
    const due = formatDue(a.due_date);
    const mine = a.assigned_to_id === user.id;
    return (
      <li key={a.id} className="chore-row">
        {mine ? (
          <button
            className={`check${a.on_board ? " is-dropped" : ""}`}
            onClick={() => (a.on_board ? setBlockedDone(a) : markDone(a))}
            aria-label={`Mark ${a.chore} done`}
            title={a.on_board ? "Take it back from the bounty board to mark it done" : "Mark done"}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 12 5 5 9-10" />
            </svg>
          </button>
        ) : (
          <span className="check is-locked" title={`Only ${a.assigned_to} can mark this done`} aria-hidden="true" />
        )}
        <div className="chore-main">
          <span className="chore-name">{a.chore}</span>
          <span className="chore-meta">
            {showAssignee && <span className="chip">{mine ? "You" : a.assigned_to}</span>}
            <span className={`chore-due ${due.tone}`}>{due.label}</span>
            <span>· {effortLabel(a.points)}</span>
            {a.on_board && <span className="chip chip-bounty">📌 On bounty board</span>}
          </span>
        </div>
        {mine && !showAssignee && (
          <div className="row-actions">
            {a.on_board ? (
              <button
                className="btn-ghost btn-small"
                onClick={() => act(`/api/assignments/${a.id}/take-back`, {}, `${a.chore} is back on your list.`)}
              >
                Take back
              </button>
            ) : (
              <>
                {/* Overdue chores can be dropped but not swapped (the server checks this too) */}
                {!isOverdue(a) && (
                  <button className="btn-ghost btn-small" onClick={() => setSwapping(a)}>Swap</button>
                )}
                <button className="btn-ghost btn-small" onClick={() => setDropping(a)}>Drop</button>
              </>
            )}
          </div>
        )}
      </li>
    );
  }

  const firstName = user.name.split(" ")[0];
  const selectedChore = chores.find((c) => c.id === Number(newChoreId));
  // Days this chore is already due; the calendar greys out anything within one period of them
  const choreDueDates = new Set(
    // Dismissed chores no longer hold their date
    selectedChore
      ? assignments.filter((a) => a.chore_id === selectedChore.id && !a.dismissed_at).map((a) => a.due_date)
      : []
  );
  function blockedReason(iso) {
    if (!selectedChore) return null;
    // Same check as the server: two dates clash when each is less than one period after the other
    for (const due of choreDueDates) {
      if (datesClash(iso, due, selectedChore.frequency)) {
        return `${selectedChore.name} is already due ${prettyDate(due)}`;
      }
    }
    return null;
  }
  // Picking a different chore clears a date that's no longer free for it
  function pickChore(id) {
    setNewChoreId(id);
    const chore = chores.find((c) => c.id === Number(id));
    if (!chore || !newDueDate) return;
    const clash = assignments.some(
      (a) => a.chore_id === chore.id && !a.dismissed_at && datesClash(newDueDate, a.due_date, chore.frequency)
    );
    if (clash) setNewDueDate("");
  }
  // Always tell people apart by id, never by name: housemates can share a name
  const open = assignments.filter((a) => !a.completed_by_id && !a.dismissed_at);
  const myTodo = open.filter((a) => a.assigned_to_id === user.id);
  const bounty = open.filter((a) => a.on_board);
  // Everyone else's open chores (not on the bounty board, which has its own tab)
  const household = open.filter((a) => a.assigned_to_id && a.assigned_to_id !== user.id && !a.on_board);
  // Finished and dismissed chores, newest first
  const closedAt = (a) => a.completed_at ?? a.dismissed_at ?? a.due_date;
  const history = assignments
    .filter((a) => a.completed_by_id || a.dismissed_at)
    .sort((x, y) => closedAt(y).localeCompare(closedAt(x)));
  // Your own chores can be un-ticked for a day (the server checks this too)
  const canUndoDone = (a) =>
    a.completed_by_id === user.id && !a.chore_removed && withinADay(a.completed_at);
  const housemates = scores.filter((s) => s.id !== user.id);
  const incomingCount = swaps.filter((s) => s.status === "pending" && s.requested_to_id === user.id).length;
  const me = scores.find((s) => s.id === user.id);
  const myPoints = me?.points ?? 0;
  const myRank = scores.findIndex((s) => s.id === user.id) + 1;
  const visibleSuggestions = suggestions.filter((sg) => !dismissed.has(`${sg.choreId}:${sg.points}`));
  const topPoints = Math.max(1, ...scores.map((s) => s.points));
  const unreadCount = notifications.filter((x) => !x.read_at).length;
  const joinCount = joinRequests.filter((r) => r.status === "pending").length;
  const badges = { bounty: bounty.length, inbox: incomingCount + unreadCount + joinCount };

  return (
    <div className="dash">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                   strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 10.5 12 3l9 7.5" />
                <path d="M5 9.5V21h14V9.5" />
                <path d="m9 14 2 2 4-4" />
              </svg>
            </span>
            <span className="brand-text">
              House Chores
              {/* Needed to log in, and by anyone who wants to join */}
              <span className="brand-household">Household ID {user.household.id}</span>
            </span>
          </div>
          <div className="user-menu">
            {user.role === "admin" && <span className="admin-badge">Admin</span>}
            <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
            <button className="btn-ghost" onClick={() => setChangingPassword(true)}>Change password</button>
            <button className="btn-ghost" onClick={onLogout}>Log out</button>
          </div>
        </div>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={`tab${tab === t.key ? " is-active" : ""}`}
              onClick={() => openTab(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
            >
              {t.label}
              {badges[t.key] > 0 && (
                <span className={`tab-badge${t.key === "inbox" ? " is-alert" : ""}`}>{badges[t.key]}</span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <main className="content">
        {tab === "home" && (
          <>
            <section className="greeting">
              <h1>Hi, {firstName} 👋</h1>
              <p>
                {myTodo.length
                  ? `You have ${myTodo.length} chore${myTodo.length === 1 ? "" : "s"} waiting.`
                  : "You're all caught up."}
                {joinCount > 0 && (
                  <>
                    {" "}
                    <button className="link-button" onClick={() => openTab("inbox")}>
                      {joinCount} request{joinCount > 1 ? "s" : ""} to join →
                    </button>
                  </>
                )}
                {incomingCount > 0 && (
                  <>
                    {" "}
                    <button className="link-button" onClick={() => openTab("inbox")}>
                      {incomingCount} swap request{incomingCount > 1 ? "s" : ""} waiting →
                    </button>
                  </>
                )}
              </p>
            </section>

            <section className="stats">
              <div className="stat">
                <span className="stat-label">Your points</span>
                <span className="stat-value accent-green">{myPoints}</span>
              </div>
              <div className="stat">
                <span className="stat-label">Your chores</span>
                <span className="stat-value">{myTodo.length}</span>
              </div>
              <div className="stat">
                <span className="stat-label">Household rank</span>
                <span className="stat-value accent-blue">
                  {myRank ? `#${myRank}` : "—"}
                  <small> of {scores.length}</small>
                </span>
              </div>
            </section>

            <div className="grid">
              <div className="col">
                <section className="card">
                  <div className="card-head">
                    <h2>Your chores</h2>
                    <span className="count">{myTodo.length}</span>
                  </div>
                  {myTodo.length ? (
                    <ScrollList className="chore-list" label="Your chores">{myTodo.map((a) => renderChore(a, { showAssignee: false }))}</ScrollList>
                  ) : (
                    <div className="empty">
                      <span className="empty-icon">🎉</span>
                      Nothing to do. Enjoy the free time.
                    </div>
                  )}
                </section>

                <section className="card">
                  <div className="card-head">
                    <h2>Housemates' chores</h2>
                    <span className="count">{household.length} open</span>
                  </div>
                  {household.length ? (
                    <ScrollList className="chore-list" label="Housemates' chores">{household.map((a) => renderChore(a, { showAssignee: true }))}</ScrollList>
                  ) : (
                    <div className="empty">Your housemates are all caught up.</div>
                  )}
                </section>

                {me && (
                  <AwayCard awayFrom={me.away_from} openCount={myTodo.length} onSet={setAway} onClear={clearAway} />
                )}
              </div>

              <div className="col">
                <section className="card">
                  <div className="card-head">
                    <h2>{user.role === "admin" ? "New assignment" : "Post a chore"}</h2>
                  </div>
                  {user.role !== "admin" && (
                    <p className="effort-note form-note">
                      Spot something that needs doing? Post it to the bounty board for anyone to pick up.
                    </p>
                  )}
                  <form className="assign-form" onSubmit={addAssignment}>
                    <label className="field">
                      <span>Chore</span>
                      <select value={newChoreId} onChange={(e) => pickChore(e.target.value)} required>
                        <option value="">Pick a chore</option>
                        {chores.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {effortLabel(c.points)} · {frequencyLabel(c.frequency)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selectedChore && (
                      <p className="effort-note form-hint">
                        {selectedChore.name} is done {frequencyLabel(selectedChore.frequency).toLowerCase()}, so{" "}
                        {selectedChore.frequency === "daily"
                          ? "only one can be due each day."
                          : `two can't be due within ${
                              { weekly: "a week", biweekly: "2 weeks", monthly: "a month" }[selectedChore.frequency]
                            } of each other.`}
                        {user.role === "admin" &&
                          " It repeats on that schedule from the date you pick, until you stop it under House chores."}
                      </p>
                    )}
                    <div className="field">
                      <label htmlFor="new-due-date">Due date</label>
                      <DatePicker
                        id="new-due-date"
                        value={newDueDate}
                        onChange={setNewDueDate}
                        blockedReason={blockedReason}
                        markedDates={choreDueDates}
                      />
                    </div>
                    {user.role === "admin" && (
                    <div className="field">
                      <span>Who does it</span>
                      <div className="effort segmented" role="radiogroup" aria-label="Who does it">
                        <button type="button" role="radio" aria-checked={!newToBoard}
                                className={!newToBoard ? "is-on" : ""} onClick={() => setPickedBoard(false)}>
                          Assign fairly
                        </button>
                        <button type="button" role="radio" aria-checked={newToBoard}
                                className={newToBoard ? "is-on" : ""} onClick={() => setPickedBoard(true)}>
                          Bounty board
                        </button>
                      </div>
                    </div>
                    )}
                    <button type="submit" className="btn-primary" disabled={!newChoreId || !newDueDate}>
                      {newToBoard ? "Post to bounty board" : "Assign chore"}
                    </button>
                  </form>
                </section>

                {user.role === "admin" && (
                  <section className="card">
                    <div className="card-head">
                      <h2>House chores</h2>
                      <div className="card-head-side">
                        {visibleSuggestions.length > 0 && (
                          <span className="count count-alert">
                            {visibleSuggestions.length} suggestion{visibleSuggestions.length > 1 ? "s" : ""}
                          </span>
                        )}
                        {!addingChore && (
                          <button className="btn-ghost btn-small" onClick={() => setAddingChore(true)}>
                            + Add chore
                          </button>
                        )}
                      </div>
                    </div>
                    {addingChore && (
                      <NewChoreForm
                        className="new-chore-panel"
                        existingNames={chores.map((c) => c.name)}
                        onAdd={addChore}
                        onClose={() => setAddingChore(false)}
                        autoFocus
                      />
                    )}
                    {visibleSuggestions.map((sg) => (
                      <div key={sg.choreId} className="suggestion" role="status">
                        <p>
                          <strong>{sg.message}</strong>
                          <span>Late {sg.late} of the last {sg.total} times.</span>
                        </p>
                        <div className="suggestion-actions">
                          <button className="btn-primary btn-small" onClick={() => acceptSuggestion(sg)}>
                            Change it
                          </button>
                          <button className="btn-ghost btn-small" onClick={() => dismissSuggestion(sg)}>
                            Not now
                          </button>
                        </div>
                      </div>
                    ))}
                    {chores.length === 0 && !addingChore && (
                      <div className="empty">Your household has no chores yet. Add one to get started.</div>
                    )}
                    {chores.length > 0 && <p className="effort-note">{EFFORT_NOTE}</p>}
                    <ScrollList className="effort-list" label="House chores">
                      {chores.map((c) => (
                        <li key={c.id}>
                          <div className="effort-head">
                            <span className="effort-name">{c.name}</span>
                            <button className="chore-edit" onClick={() => setRenaming(c)} aria-label={`Rename ${c.name}`}>
                              Rename
                            </button>
                            <button
                              className="chore-edit is-danger"
                              onClick={() => setDeleting(c)}
                              aria-label={`Delete ${c.name}`}
                            >
                              Delete
                            </button>
                          </div>
                          {c.repeating && (
                            <div className="repeat-line">
                              <span>↻ Repeating {frequencyLabel(c.frequency).toLowerCase()}</span>
                              <button
                                className="chore-edit"
                                onClick={() => stopRepeating(c)}
                                aria-label={`Stop repeating ${c.name}`}
                              >
                                Stop repeating
                              </button>
                            </div>
                          )}
                          <div className="chore-controls">
                            <FrequencyPicker
                              value={c.frequency}
                              onChange={(frequency) => changeChore(c.id, { frequency })}
                              label={`How often for ${c.name}`}
                            />
                            <EffortPicker
                              value={c.points}
                              onChange={(points) => changeChore(c.id, { points })}
                              label={`Effort for ${c.name}`}
                            />
                          </div>
                        </li>
                      ))}
                    </ScrollList>
                  </section>
                )}

                {user.role === "admin" && members.length > 0 && (
                  <section className="card">
                    <div className="card-head">
                      <h2>Members</h2>
                      <span className="count">{members.length}</span>
                    </div>
                    <ScrollList className="member-list" label="Members">
                      {members.map((m) => (
                        <li key={m.id}>
                          <span className="avatar" aria-hidden="true">{initials(m.name)}</span>
                          <span className="member-main">
                            <strong>{m.id === user.id ? `${m.name} (you)` : m.name}</strong>
                            <span className="muted">User ID {m.username}</span>
                          </span>
                          <AwayChip from={m.away_from} />
                          {m.role === "admin" ? (
                            <span className="admin-badge">Admin</span>
                          ) : (
                            <span className="member-actions">
                              <button className="btn-ghost btn-small" onClick={() => setPromoting(m)}>
                                Make admin
                              </button>
                              <button className="btn-ghost btn-small" onClick={() => setResetting(m)}>
                                Reset password
                              </button>
                              <button className="btn-ghost btn-small btn-danger" onClick={() => setRemoving(m)}>
                                Remove
                              </button>
                            </span>
                          )}
                        </li>
                      ))}
                    </ScrollList>
                  </section>
                )}

                <section className="card">
                  <div className="card-head">
                    <h2>Scoreboard</h2>
                  </div>
                  {pointsReset && (
                    <PointsReset schedule={pointsReset} isAdmin={user.role === "admin"} onSave={savePointsReset} />
                  )}
                  <ScrollList as="ol" className="board" label="Scoreboard">
                    {scores.map((s, i) => (
                      <li key={s.id} className={s.id === user.id ? "is-me" : ""}>
                        <span className={`rank rank-${i + 1}`}>{i + 1}</span>
                        <div className="board-main">
                          <div className="board-line">
                            <span className="board-name">{s.name} <AwayChip from={s.away_from} /></span>
                            <span className="board-points">{s.points}</span>
                          </div>
                          <div className="bar">
                            <span style={{ width: `${(s.points / topPoints) * 100}%` }} />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ScrollList>
                </section>
              </div>
            </div>
          </>
        )}

        {tab === "bounty" && (
          <div className="page">
            <section className="page-head">
              <h1>Bounty board</h1>
              <p>Chores up for grabs. Pick one up and its points are yours when it's done.</p>
            </section>
            <BountyBoard
              items={bounty}
              user={user}
              onClaim={(a) => act(`/api/assignments/${a.id}/claim`, {}, `${a.chore} is yours now. +${a.points} pts when it's done.`)}
              onTakeBack={(a) => act(`/api/assignments/${a.id}/take-back`, {}, `${a.chore} is back on your list.`)}
            />
          </div>
        )}

        {tab === "history" && (
          <div className="page">
            <section className="page-head">
              <h1>Chore history</h1>
              <p>Everything your household has finished or dismissed, newest first.</p>
            </section>
            <section className="card">
              {history.length === 0 ? (
                <div className="empty">Nothing finished yet.</div>
              ) : (
                <ScrollList className="history-list" label="Chore history">
                  {history.map((a) => {
                    if (a.dismissed_at) {
                      return (
                        <li key={a.id} className="history-row is-dismissed">
                          <span className="check is-dismissed-static" aria-hidden="true">–</span>
                          <div className="chore-main">
                            <span className="chore-name">{a.chore}</span>
                            <span className="chore-meta">
                              {a.assigned_to && <span className="chip">{a.assigned_to_id === user.id ? "You" : a.assigned_to}</span>}
                              <span>
                                Dismissed {new Date(a.dismissed_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                                {a.dismissed_by && ` by ${a.dismissed_by}`} · was due {new Date(a.due_date + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                              </span>
                            </span>
                          </div>
                          {user.role === "admin" && !a.chore_removed && (
                            <button className="btn-ghost btn-small" onClick={() => restoreChore(a.id, a.chore)}>
                              Restore
                            </button>
                          )}
                          <span className="history-points is-zero">0</span>
                        </li>
                      );
                    }
                    const doneDay = a.completed_at ? a.completed_at.slice(0, 10) : null;
                    const late = doneDay && new Date(a.completed_at) > new Date(a.due_date + "T23:59:59");
                    return (
                      <li key={a.id} className="history-row">
                        <span className="check is-done-static" aria-hidden="true">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                               strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m5 12 5 5 9-10" />
                          </svg>
                        </span>
                        <div className="chore-main">
                          <span className="chore-name">{a.chore}</span>
                          <span className="chore-meta">
                            <span className="chip">{a.completed_by_id === user.id ? "You" : a.completed_by}</span>
                            <span>
                              {a.completed_at
                                ? `Done ${new Date(a.completed_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
                                : `Was due ${new Date(a.due_date + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}
                            </span>
                            {late && <span className="chore-due late">Late</span>}
                          </span>
                        </div>
                        {canUndoDone(a) && (
                          <button
                            className="btn-ghost btn-small"
                            onClick={() => undoDone(a)}
                            aria-label={`Undo marking ${a.chore} done`}
                          >
                            Undo
                          </button>
                        )}
                        <span className="history-points">+{a.points}</span>
                      </li>
                    );
                  })}
                </ScrollList>
              )}
            </section>
          </div>
        )}

        {tab === "inbox" && (
          <div className="page">
            <section className="page-head">
              <h1>Inbox</h1>
              <p>{user.role === "admin" ? "Requests to join, swap requests" : "Swap requests"}, chore reminders, and news about chores you've dropped.</p>
            </section>
            <Inbox
              swaps={swaps}
              notifications={notifications}
              freshIds={freshIds}
              user={user}
              onRespond={respondToSwap}
              joinRequests={joinRequests}
              onAnswerJoin={answerJoin}
              onDismiss={setDismissing}
            />
          </div>
        )}
      </main>

      {dropping && <DropDialog assignment={dropping} onConfirm={confirmDrop} onClose={() => setDropping(null)} />}
      {blockedDone && (
        <TakeBackFirstDialog assignment={blockedDone} onTakeBack={takeBackBlocked} onClose={() => setBlockedDone(null)} />
      )}
      {swapping && (
        <SwapDialog
          assignment={swapping}
          members={housemates}
          options={household.filter((a) => !isOverdue(a))}
          onSend={sendSwap}
          onClose={() => setSwapping(null)}
        />
      )}
      {renaming && (
        <RenameChoreDialog
          chore={renaming}
          otherNames={chores.filter((c) => c.id !== renaming.id).map((c) => c.name)}
          onRename={renameChore}
          onClose={() => setRenaming(null)}
        />
      )}
      {deleting && (
        <DeleteChoreDialog
          chore={deleting}
          openCount={open.filter((a) => a.chore_id === deleting.id).length}
          onConfirm={confirmDelete}
          onClose={() => setDeleting(null)}
        />
      )}
      {removing && (
        <Dialog title={`Remove ${removing.display_name}?`} onClose={() => setRemoving(null)}>
          <p className="dialog-text">
            They'll be logged out and won't be able to log back in. Any chores they haven't finished go to the
            bounty board for someone else to pick up, and their swap requests are cancelled. Chores they've
            already done stay in the history.
          </p>
          <div className="dialog-actions">
            <button className="btn-ghost" onClick={() => setRemoving(null)}>Keep them</button>
            <button className="btn-primary dialog-primary btn-danger-solid" onClick={confirmRemove}>
              Remove {removing.display_name}
            </button>
          </div>
        </Dialog>
      )}
      {promoting && (
        <Dialog title={`Make ${promoting.display_name} the admin?`} onClose={() => setPromoting(null)}>
          <p className="dialog-text">
            <strong>Are you sure?</strong> There's only one admin per household, so you'll stop being the admin
            right away. {promoting.display_name} will manage chores, points resets, join requests and members,
            including being able to remove you.
          </p>
          <p className="dialog-text">You can't take the role back yourself. Only the new admin can return it.</p>
          <div className="dialog-actions">
            <button className="btn-ghost" onClick={() => setPromoting(null)}>Stay admin</button>
            <button className="btn-primary dialog-primary btn-danger-solid" onClick={confirmPromote}>
              Make {promoting.display_name} admin
            </button>
          </div>
        </Dialog>
      )}
      {resetting && (
        <ResetCodeDialog member={resetting} onCreate={createResetCode} onClose={() => setResetting(null)} />
      )}
      {changingPassword && (
        <ChangePasswordDialog
          username={user.username}
          onChange={changePassword}
          onClose={() => setChangingPassword(false)}
        />
      )}
      {dismissing && (
        <Dialog title="Dismiss this chore?" onClose={() => setDismissing(null)}>
          <div className="dialog-chore">
            <strong>{dismissing.chore}</strong>
            <span>
              {dismissing.assigned_to ? `${dismissing.assigned_to}'s · ` : "Unclaimed · "}
              {formatDue(dismissing.due_date).label}
            </span>
          </div>
          <p className="dialog-text">
            It'll be closed as not done. It's worth 0 points, so nobody gets credit for it, and it's no longer due.
          </p>
          <div className="dialog-actions">
            <button className="btn-ghost" onClick={() => setDismissing(null)}>Keep it</button>
            <button className="btn-primary dialog-primary" onClick={confirmDismiss}>Dismiss chore</button>
          </div>
        </Dialog>
      )}
      {notice && (
        <div className={`toast${notice.tone === "error" ? " is-error" : ""}`} role="status">
          {notice.text}
          {notice.action && (
            <button type="button" className="toast-action" onClick={notice.action.run}>
              {notice.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
