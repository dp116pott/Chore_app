import { useEffect, useState } from "react";

export default function App({ user, onLogout }) {
  const [assignments, setAssignments] = useState([]);
  const [scores, setScores] = useState([]);
  const [chores, setChores] = useState([]);
  const [newChoreId, setNewChoreId] = useState("");
  const [newDueDate, setNewDueDate] = useState("");

  async function loadData() {
    const [a, s, c] = await Promise.all([
      fetch("/api/assignments").then((r) => r.json()),
      fetch("/api/scoreboard").then((r) => r.json()),
      fetch("/api/chores").then((r) => r.json()),
    ]);
    setAssignments(a);
    setScores(s);
    setChores(c);
  }

  async function addAssignment(e) {
    e.preventDefault();
    await fetch("/api/assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choreId: Number(newChoreId), dueDate: newDueDate }),
    });
    setNewChoreId("");
    setNewDueDate("");
    loadData();
  }

  useEffect(() => {
    loadData();
  }, []);

  async function markDone(id) {
    await fetch(`/api/assignments/${id}/complete`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id }),
    });
    loadData();
  }

  function renderAssignment(a) {
    return (
      <li key={a.id}>
        {a.chore}: {a.assigned_to}, due {new Date(a.due_date + "T00:00").toLocaleDateString()}{" "}
        {a.completed_by ? (
          <span>✅ {a.completed_by}</span>
        ) : (
          <button onClick={() => markDone(a.id)}>Done</button>
        )}
      </li>
    );
  }

  const myTodo = assignments.filter((a) => a.assigned_to === user.name && !a.completed_by);
  const myPoints = scores.find((s) => s.id === user.id)?.points ?? 0;

  return (
    <main>
      <h1>House Chores</h1>
      <p>
        Hi, {user.name.split(" ")[0]}!{" "}
        {user.role === "admin" && <span className="admin-badge">Admin</span>}{" "}
        You have {myPoints} points.{" "}
        <button onClick={onLogout}>Log out</button>
      </p>

      <h2>Your chores</h2>
      {myTodo.length ? <ul>{myTodo.map(renderAssignment)}</ul> : <p>Nothing to do. 🎉</p>}

      <h2>All chores</h2>
      <ul>{assignments.map(renderAssignment)}</ul>

      <h2>New assignment</h2>
      <form onSubmit={addAssignment}>
        <select value={newChoreId} onChange={(e) => setNewChoreId(e.target.value)} required>
          <option value="">Pick a chore</option>
          {chores.map((c) => (
            <option key={c.id} value={c.id}>{c.name} ({c.points} pts)</option>
          ))}
        </select>{" "}
        <input
          type="date"
          value={newDueDate}
          onChange={(e) => setNewDueDate(e.target.value)}
          required
        />{" "}
        <button type="submit">Assign</button>
      </form>

      <h2>Scoreboard</h2>
      <ol>
        {scores.map((s) => (
          <li key={s.id}>{s.name}: {s.points}</li>
        ))}
      </ol>
    </main>
  );
}
