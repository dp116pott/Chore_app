import { formatDue } from "./Bounty.jsx";
import ScrollList from "./ScrollList.jsx";

function when(ts) {
  const d = new Date(ts);
  const mins = Math.round((Date.now() - d) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const STATUS = {
  accepted: { label: "Accepted", tone: "ok" },
  declined: { label: "Declined", tone: "no" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

function SwapPair({ s, incoming }) {
  // From this user's point of view: what they give and what they get
  const give = incoming
    ? { chore: s.want_chore, due: s.want_due }
    : { chore: s.offer_chore, due: s.offer_due };
  const get = incoming
    ? { chore: s.offer_chore, due: s.offer_due }
    : { chore: s.want_chore, due: s.want_due };
  return (
    <div className="swap-summary is-compact">
      <div className="dialog-chore">
        <span className="dialog-kicker">You give</span>
        <strong>{give.chore}</strong>
        <span>{formatDue(give.due).label}</span>
      </div>
      <span className="swap-arrow" aria-hidden="true">⇄</span>
      <div className="dialog-chore">
        <span className="dialog-kicker">You get</span>
        <strong>{get.chore}</strong>
        <span>{formatDue(get.due).label}</span>
      </div>
    </div>
  );
}

const shortDay = (iso) =>
  new Date(iso + "T00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });

// Where the chore stands now, shown next to an older reminder so it doesn't look like it still needs doing
function choreState(n) {
  if (n.done) return { label: "Done", tone: "ok" };
  if (n.dismissed_at) return { label: "Dismissed", tone: "muted" };
  if (n.still_yours === false && n.kind !== "overdue_admin") return { label: "No longer yours", tone: "muted" };
  return null;
}

// One line in the Activity list. Kinds: pickup, due_soon, overdue, overdue_admin (admin), dismissed, made_admin
function ActivityItem({ n, fresh, isAdmin, onDismiss }) {
  const chore = <strong>{n.chore ?? "chore"}</strong>;
  const state = ["pickup", "dismissed", "made_admin"].includes(n.kind) ? null : choreState(n);
  let icon, text, action = null;

  if (n.kind === "due_soon") {
    icon = "⏰";
    text = <>Reminder: your {chore} is {formatDue(n.due_date).label.toLowerCase()}.</>;
  } else if (n.kind === "overdue") {
    icon = "⚠️";
    text = <>Your {chore} is overdue. It was due {shortDay(n.due_date)}, so get to it as soon as you can.</>;
  } else if (n.kind === "overdue_admin") {
    icon = "🚩";
    text = n.actor
      ? <><strong>{n.actor}</strong>'s {chore} is overdue. It was due {shortDay(n.due_date)}.</>
      : <>The unclaimed {chore} on the bounty board is overdue. It was due {shortDay(n.due_date)}.</>;
    if (!state && isAdmin) { // someone who's handed over the admin role keeps old alerts, but can't dismiss
      action = (
        <button className="btn-ghost btn-small" onClick={() => onDismiss(n)}>Dismiss task</button>
      );
    }
  } else if (n.kind === "dismissed") {
    icon = "🧹";
    text = <><strong>{n.actor ?? "The admin"}</strong> dismissed your {chore} (due {shortDay(n.due_date)}). It's off your list, and nobody gets points for it.</>;
  } else if (n.kind === "made_admin") {
    icon = "👑";
    text = <><strong>{n.actor ?? "The previous admin"}</strong> made you the household admin. You can now manage chores, points resets, join requests and members.</>;
  } else {
    icon = "🙌";
    text = (
      <>
        <strong>{n.actor ?? "A housemate"}</strong> picked up the {chore} you dropped
        {n.due_date && <span className="muted"> · {formatDue(n.due_date).label.toLowerCase()}</span>}.
        It's off your list.
      </>
    );
  }

  return (
    <li className={`activity-${n.kind}${fresh ? " is-fresh" : ""}`}>
      <span className="activity-icon" aria-hidden="true">{icon}</span>
      <span className="inbox-past-text">{text}</span>
      {state && <span className={`status status-${state.tone}`}>{state.label}</span>}
      {action}
      <span className="muted">{when(n.created_at)}</span>
    </li>
  );
}

// Admin only: people asking to join the household (approve / deny), and recent answers
function JoinRequests({ requests, onAnswer }) {
  const waiting = requests.filter((r) => r.status === "pending");
  const answered = requests.filter((r) => r.status !== "pending");
  return (
    <section className="card">
      <div className="card-head">
        <h2>Requests to join</h2>
        <span className={`count${waiting.length ? " count-bounty" : ""}`}>{waiting.length}</span>
      </div>
      {waiting.length === 0 ? (
        <div className="empty">
          Nobody's waiting. When someone signs up with your household ID, you'll approve them here.
        </div>
      ) : (
        <ScrollList className="inbox-list" label="Requests to join">
          {waiting.map((r) => (
            <li key={r.id} className="inbox-item is-new">
              <div className="inbox-head">
                <span className="join-who">
                  <span className="avatar" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</span>
                  <span><strong>{r.name}</strong> wants to join · user ID <strong>{r.username}</strong></span>
                </span>
                <span className="muted">{when(r.created_at)}</span>
              </div>
              <div className="suggestion-actions">
                <button className="btn-primary btn-small" onClick={() => onAnswer(r, "approve")}>Approve</button>
                <button className="btn-ghost btn-small" onClick={() => onAnswer(r, "deny")}>Deny</button>
              </div>
            </li>
          ))}
        </ScrollList>
      )}
      {answered.length > 0 && (
        <ScrollList className="inbox-past join-answered" label="Answered join requests">
          {answered.map((r) => (
            <li key={r.id}>
              <span className={`status status-${r.status === "approved" ? "ok" : "no"}`}>
                {r.status === "approved" ? "Approved" : "Denied"}
              </span>
              <span className="inbox-past-text">{r.name} ({r.username})</span>
              <span className="muted">{when(r.responded_at)}</span>
            </li>
          ))}
        </ScrollList>
      )}
    </section>
  );
}

// Swap requests sent to you (accept / decline), ones you sent (cancel), and recent outcomes
export default function Inbox({ swaps, notifications, freshIds, user, onRespond, joinRequests, onAnswerJoin, onDismiss }) {
  const incoming = swaps.filter((s) => s.status === "pending" && s.requested_to_id === user.id);
  const sent = swaps.filter((s) => s.status === "pending" && s.requested_by_id === user.id);
  const past = swaps.filter((s) => s.status !== "pending");

  return (
    <div className="inbox">
      {user.role === "admin" && <JoinRequests requests={joinRequests} onAnswer={onAnswerJoin} />}
      <section className="card">
        <div className="card-head">
          <h2>Requests for you</h2>
          <span className={`count${incoming.length ? " count-bounty" : ""}`}>{incoming.length}</span>
        </div>
        {incoming.length === 0 ? (
          <div className="empty">
            <span className="empty-icon">📭</span>
            No requests right now. When a housemate asks to swap, it shows up here.
          </div>
        ) : (
          <ScrollList className="inbox-list" label="Requests for you">
            {incoming.map((s) => (
              <li key={s.id} className="inbox-item is-new">
                <div className="inbox-head">
                  <span><strong>{s.requested_by}</strong> wants to swap</span>
                  <span className="muted">{when(s.created_at)}</span>
                </div>
                <SwapPair s={s} incoming />
                <div className="suggestion-actions">
                  <button className="btn-primary btn-small" onClick={() => onRespond(s, "accept")}>Accept swap</button>
                  <button className="btn-ghost btn-small" onClick={() => onRespond(s, "decline")}>Decline</button>
                </div>
              </li>
            ))}
          </ScrollList>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Activity</h2>
          {freshIds.size > 0 && <span className="count count-bounty">{freshIds.size} new</span>}
        </div>
        {notifications.length === 0 ? (
          <div className="empty">
            Reminders for chores that are due soon or overdue show up here, along with chores you dropped that someone picked up.
          </div>
        ) : (
          <ScrollList className="inbox-past" label="Activity">
            {notifications.map((n) => (
              <ActivityItem key={n.id} n={n} fresh={freshIds.has(n.id)} isAdmin={user.role === "admin"} onDismiss={onDismiss} />
            ))}
          </ScrollList>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Sent</h2>
          <span className="count">{sent.length}</span>
        </div>
        {sent.length === 0 ? (
          <div className="empty">You haven't asked anyone to swap. Use Swap on one of your chores.</div>
        ) : (
          <ScrollList className="inbox-list" label="Sent">
            {sent.map((s) => (
              <li key={s.id} className="inbox-item">
                <div className="inbox-head">
                  <span>To <strong>{s.requested_to}</strong> · waiting for an answer</span>
                  <span className="muted">{when(s.created_at)}</span>
                </div>
                <SwapPair s={s} incoming={false} />
                <div className="suggestion-actions">
                  <button className="btn-ghost btn-small" onClick={() => onRespond(s, "cancel")}>Cancel request</button>
                </div>
              </li>
            ))}
          </ScrollList>
        )}
      </section>

      {past.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Earlier</h2>
            <span className="muted inbox-note">Last 30 days</span>
          </div>
          <ScrollList className="inbox-past" label="Earlier">
            {past.map((s) => {
              const mine = s.requested_by_id === user.id;
              const st = STATUS[s.status];
              return (
                <li key={s.id}>
                  <span className={`status status-${st.tone}`}>{st.label}</span>
                  <span className="inbox-past-text">
                    {mine
                      ? <>Your {s.offer_chore} for {s.requested_to}'s {s.want_chore}</>
                      : <>{s.requested_by}'s {s.offer_chore} for your {s.want_chore}</>}
                  </span>
                  <span className="muted">{when(s.responded_at ?? s.created_at)}</span>
                </li>
              );
            })}
          </ScrollList>
        </section>
      )}
    </div>
  );
}
