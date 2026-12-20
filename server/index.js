require("dotenv").config();
const express = require("express");
const { Pool, types } = require("pg");
const { hashPassword, verifyPassword } = require("./auth");

// Return DATE columns (type id 1082) as plain "YYYY-MM-DD" strings
types.setTypeParser(1082, (value) => value);

const app = express();
app.use(express.json());

const pool = new Pool({
  host: "localhost",
  port: 5432,
  database: "Chore_app",
  user: "postgres",
  password: process.env.DB_PASSWORD,
});

app.get("/chores", async (req, res) => {
  const result = await pool.query("SELECT * FROM chores ORDER BY points DESC");
  res.json(result.rows);
});

// Look up a household by ID (step 1 of login)
app.get("/households/:id", async (req, res) => {
  const result = await pool.query(
    "SELECT id, name FROM households WHERE id = $1",
    [req.params.id]
  );
  if (result.rows.length === 0) {
    return res.status(404).json({ error: "Household not found" });
  }
  res.json(result.rows[0]);
});

// Checks sign-up fields; returns an error message, or null if they're fine
function signupProblem({ name, username, password }) {
  if (!name?.trim()) return "Enter your name";
  if (!/^[a-z0-9._-]{3,30}$/i.test(username?.trim() ?? ""))
    return "User ID must be 3–30 letters, numbers, dots, dashes or underscores";
  if (!password || password.length < 8) return "Password must be at least 8 characters";
  return null;
}

// Create a household; the person creating it becomes its admin
app.post("/households", async (req, res) => {
  const { householdName, name, username, password } = req.body ?? {};
  if (!householdName?.trim()) return res.status(400).json({ error: "Enter a household name" });
  const problem = signupProblem({ name, username, password });
  if (problem) return res.status(400).json({ error: problem });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const household = await client.query(
      "INSERT INTO households (name) VALUES ($1) RETURNING id, name",
      [householdName.trim()]
    );
    const user = await client.query(
      `INSERT INTO users (name, username, password_hash, household_id, role)
       VALUES ($1, $2, $3, $4, 'admin') RETURNING id, name, username, role`,
      [name.trim(), username.trim().toLowerCase(), hashPassword(password), household.rows[0].id]
    );
    await client.query("COMMIT");
    res.status(201).json({ ...user.rows[0], household: household.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

// Join an existing household as an individual
app.post("/signup", async (req, res) => {
  const { householdId, name, username, password } = req.body ?? {};
  const problem = signupProblem({ name, username, password });
  if (problem) return res.status(400).json({ error: problem });

  const household = await pool.query("SELECT id, name FROM households WHERE id = $1", [householdId]);
  if (household.rows.length === 0) {
    return res.status(404).json({ error: "No household with that ID" });
  }

  try {
    const user = await pool.query(
      `INSERT INTO users (name, username, password_hash, household_id, role)
       VALUES ($1, $2, $3, $4, 'member') RETURNING id, name, username, role`,
      [name.trim(), username.trim().toLowerCase(), hashPassword(password), household.rows[0].id]
    );
    res.status(201).json({ ...user.rows[0], household: household.rows[0] });
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "That user ID is already taken in this household" });
    }
    throw err;
  }
});

// Check a housemate's user ID and password (step 2 of login)
app.post("/login", async (req, res) => {
  const { householdId, username, password } = req.body ?? {};
  if (!householdId || !username || !password) {
    return res.status(400).json({ error: "Household ID, user ID and password are required" });
  }

  const result = await pool.query(
    `SELECT u.id, u.name, u.username, u.role, u.password_hash, h.id AS household_id, h.name AS household_name
     FROM users u
     JOIN households h ON h.id = u.household_id
     WHERE u.household_id = $1 AND lower(u.username) = lower($2)`,
    [householdId, username.trim()]
  );

  const row = result.rows[0];
  // Same message whether the user ID or the password is wrong, so it doesn't reveal which IDs exist
  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: "Wrong user ID or password" });
  }

  res.json({
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role,
    household: { id: row.household_id, name: row.household_name },
  });
});

app.get("/assignments", async (req, res) => {
  const result = await pool.query(`
    SELECT
      a.id,
      c.name AS chore,
      u.name AS assigned_to,
      a.due_date,
      d.name AS completed_by
    FROM assignments a
    JOIN chores c ON c.id = a.chore_id
    JOIN users u ON u.id = a.assigned_to
    LEFT JOIN users d ON d.id = a.completed_by
    ORDER BY a.due_date
  `);
  res.json(result.rows);
});

app.get("/scoreboard", async (req, res) => {
  const result = await pool.query(`
    SELECT
      u.id,
      u.name,
      COALESCE(SUM(c.points), 0)::int AS points
    FROM users u
    LEFT JOIN assignments a ON a.completed_by = u.id
    LEFT JOIN chores c ON c.id = a.chore_id
    GROUP BY u.id, u.name
    ORDER BY points, u.id
  `);
  res.json(result.rows);
});

app.patch("/assignments/:id/complete", async (req, res) => {
  const result = await pool.query(
    `UPDATE assignments
     SET completed_by = $1
     WHERE id = $2 AND completed_by IS NULL
     RETURNING *`,
    [req.body.userId, req.params.id]
  );

  if (result.rows.length === 0) {
    return res.status(404).json({ error: "Not found or already done" });
  }
  res.json(result.rows[0]);
});

app.post("/assignments", async (req, res) => {
  const { choreId, dueDate } = req.body;

  const next = await pool.query(
    `SELECT u.id
     FROM users u
     LEFT JOIN assignments a ON COALESCE(a.completed_by, a.assigned_to) = u.id
     LEFT JOIN chores c ON c.id = a.chore_id
     GROUP BY u.id
     ORDER BY
       COALESCE(SUM(c.points), 0),
       MAX(a.due_date) FILTER (WHERE a.chore_id = $1) NULLS FIRST,
       u.id
     LIMIT 1`,
    [choreId]
  );

  const result = await pool.query(
    `INSERT INTO assignments (chore_id, assigned_to, due_date)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [choreId, next.rows[0].id, dueDate]
  );
  res.status(201).json(result.rows[0]);
});

app.listen(3000, () => console.log("API running on http://localhost:3000"));
