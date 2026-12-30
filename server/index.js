require("dotenv").config();
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const { Pool, types } = require("pg");
const { hashPassword, verifyPassword } = require("./auth");
const { FEATURES } = require("./houseOptions");

// Return DATE columns (type id 1082) as plain "YYYY-MM-DD" strings
types.setTypeParser(1082, (value) => value);

const app = express();

// ---------- Security basics ----------

// Don't advertise the framework
app.disable("x-powered-by");

// How many proxies sit in front of the server (none when running locally), so req.ip is the visitor's address.
// Never `true`: visitors could then fake their address and get around the rate limits.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 0));

// The site calls the API at /api/..., but the routes below don't have that prefix, so take it off.
// (In development Vite's proxy has already done this.)
app.use((req, res, next) => {
  if (req.url.startsWith("/api/")) req.url = req.url.slice("/api".length);
  next();
});

// The built React site. It comes before the API's headers below, whose "default-src 'none'" would leave
// the page blank, and sends its own instead: only this site's own files may load, plus data: images
// (the dropdown arrows). Anything that isn't a file in client/dist carries on to the API.
app.use(
  express.static(path.join(__dirname, "../client/dist"), {
    setHeaders: (res) => {
      res.set({
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      });
    },
  })
);

// Headers for every API response: no MIME sniffing, no framing (clickjacking), no caching of private data,
// and nothing in these JSON responses may load or run anything
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  next();
});

// Requests that change something must come from the app itself, not another website (CSRF defence on top of
// the SameSite cookie). Requests with no Origin header (not from a browser page) are let through.
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173").split(",").map((o) => o.trim())
);
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return res.status(403).json({ error: "Requests from other sites aren't allowed" });
  }
  if (req.get("sec-fetch-site") === "cross-site") {
    return res.status(403).json({ error: "Requests from other sites aren't allowed" });
  }
  next();
});

// JSON bodies only, and small ones (the biggest real request, house setup, is a few KB)
app.use(express.json({ limit: "20kb" }));

// No hidden control characters in any text sent to us. PostgreSQL can't store a null byte (\u0000) in text,
// so one would make the query fail; the others have no place in names or passwords either.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
app.use((req, res, next) => {
  const stack = [req.body];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === "string") {
      if (CONTROL_CHARS.test(v)) return res.status(400).json({ error: "Text can't contain hidden control characters" });
    } else if (v && typeof v === "object") {
      for (const [key, value] of Object.entries(v)) stack.push(key, value);
    }
  }
  next();
});

// Every :id in a URL must be a whole number that fits a database id; anything else can't exist
app.param("id", (req, res, next, id) => {
  if (!/^\d{1,9}$/.test(id)) return res.status(404).json({ error: "Not found" });
  next();
});

// Ids sent in a request body: a positive whole number that fits a database id, or null
const asId = (v) => (Number.isInteger(v) && v > 0 && v <= 2147483647 ? v : null);

// A real calendar date written as YYYY-MM-DD (so not Feb 31)
function isRealDate(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}

// ---------- Rate limiting ----------
// Simple in-memory counters: at most `max` hits per key in each `windowMs` window.
// (In memory means they reset when the server restarts, and aren't shared between several servers.)
// Behind a proxy in production, set app's "trust proxy" so req.ip is the visitor's address, not the proxy's.
const RATE_LIMITS_ON = process.env.DISABLE_RATE_LIMITS !== "1";
if (!RATE_LIMITS_ON) console.warn("WARNING: rate limits are OFF (DISABLE_RATE_LIMITS=1). Only use this for tests.");

function rateLimiter(windowMs, max) {
  const hits = new Map(); // key -> { count, resetAt }
  setInterval(() => {
    const now = Date.now();
    for (const [key, h] of hits) if (h.resetAt <= now) hits.delete(key);
  }, windowMs).unref();
  return {
    // Seconds until this key may try again, or 0 if it isn't blocked
    retryAfter(key) {
      const h = hits.get(key);
      if (!RATE_LIMITS_ON || !h || h.resetAt <= Date.now() || h.count < max) return 0;
      return Math.ceil((h.resetAt - Date.now()) / 1000);
    },
    hit(key) {
      const now = Date.now();
      let h = hits.get(key);
      if (!h || h.resetAt <= now) hits.set(key, (h = { count: 0, resetAt: now + windowMs }));
      h.count++;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

const MINUTE = 60 * 1000;
const loginFailsPerAccount = rateLimiter(15 * MINUTE, 5); // 5 wrong passwords for one user ID, then wait
const loginFailsPerIp = rateLimiter(15 * MINUTE, 20); // 20 wrong passwords from one address, then wait
const householdLookups = rateLimiter(MINUTE, 30); // looking up household IDs one after another
const signUps = rateLimiter(15 * MINUTE, 10); // new households and join requests from one address
const passwordChangeFails = rateLimiter(15 * MINUTE, 5); // 5 wrong current passwords from one user, then wait
const resetFailsPerAccount = rateLimiter(15 * MINUTE, 5); // 5 wrong reset codes for one user ID, then wait

function tooMany(res, seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  res.set("Retry-After", String(seconds));
  return res.status(429).json({
    error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  });
}

// The hosted database when DATABASE_URL is set, otherwise the local one
const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: "localhost",
        port: 5432,
        database: "Chore_app",
        user: "postgres",
        password: process.env.DB_PASSWORD,
      }
);
// A dropped idle connection is replaced by the pool when it's next needed; without this it would crash the server
pool.on("error", (err) => console.error("Database connection lost:", err.message));

// ---------- Sessions ----------
// Logging in creates a session that lasts 8 hours from creation (it isn't extended by activity).
// The browser holds a random token in an httpOnly cookie; the database keeps only its SHA-256 hash.
// Every route except the login/sign-up ones works out who the user is from that cookie,
// so a request can't act as someone else by sending a different user ID.

const SESSION_COOKIE = "session";
const SESSION_MS = 8 * 60 * 60 * 1000;
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const cookieOptions = {
  httpOnly: true, // page scripts can't read it
  sameSite: "strict", // not sent on requests started by other sites
  secure: process.env.NODE_ENV === "production", // HTTPS only once deployed
  path: "/",
};

// Start a session for this user, set its cookie, and return when it expires
async function startSession(db, res, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  await db.query("DELETE FROM sessions WHERE expires_at <= now()"); // tidy up old ones
  const r = await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(secs => $3))
     RETURNING expires_at`,
    [hashToken(token), userId, SESSION_MS / 1000]
  );
  const expiresAt = r.rows[0].expires_at;
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
  return expiresAt.toISOString();
}

function sessionToken(req) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== SESSION_COOKIE) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null; // malformed %-encoding: not a token we ever issued
    }
  }
  return null;
}

// Routes anyone can use without logging in
const PUBLIC_ROUTES = [
  ["GET", /^\/house-options$/],
  ["GET", /^\/households\/\d+$/],
  ["POST", /^\/households$/],
  ["POST", /^\/signup$/],
  ["POST", /^\/login$/],
  ["POST", /^\/logout$/],
  ["POST", /^\/reset-password$/],
];

// Everything else needs a live session; the logged-in user is put on req.user
app.use(async (req, res, next) => {
  if (PUBLIC_ROUTES.some(([method, path]) => req.method === method && path.test(req.path))) return next();
  const token = sessionToken(req);
  const result = token
    ? await pool.query(
        `SELECT u.id, u.name, u.role, u.household_id
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now() AND u.removed_at IS NULL`,
        [hashToken(token)]
      )
    : { rows: [] };
  const user = result.rows[0];
  if (!user) {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    return res.status(401).json({ error: "Your session has expired. Please log in again.", sessionExpired: true });
  }
  req.user = { id: user.id, name: user.name, role: user.role, householdId: user.household_id };
  next();
});

// End this session (log out)
app.post("/logout", async (req, res) => {
  const token = sessionToken(req);
  if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.json({ ok: true });
});

// The logged-in user as they are now. Their role can change while they're logged in (see make-admin),
// so the app checks this instead of trusting what it saved at login.
app.get("/me", async (req, res) => {
  const { id, name, role, householdId } = req.user;
  const household = await pool.query("SELECT setup_done FROM households WHERE id = $1", [householdId]);
  res.json({ id, name, role, setupDone: household.rows[0].setup_done });
});

app.get("/chores", async (req, res) => {
  const { householdId } = req.user;
  const result = await pool.query(
    `SELECT id, name, points, frequency, (repeat_next IS NOT NULL) AS repeating
     FROM chores WHERE household_id = $1 AND removed_at IS NULL ORDER BY points DESC, name`,
    [householdId]
  );
  res.json(result.rows);
});

// Effort levels: Quick = 1, Medium = 2, Big = 3 points
function isEffort(points) {
  return [1, 2, 3].includes(points);
}

// How often a chore is done, and the gap that must separate two of its due dates
const FREQUENCIES = {
  daily: { label: "daily", gap: "1 day", span: "a day" },
  weekly: { label: "weekly", gap: "7 days", span: "a week" },
  biweekly: { label: "every 2 weeks", gap: "14 days", span: "2 weeks" },
  monthly: { label: "monthly", gap: "1 month", span: "a month" },
};
const isFrequency = (f) => typeof f === "string" && Object.hasOwn(FREQUENCIES, f);

// Admin changes a chore's name, effort and/or frequency. Past assignments keep the points they were worth;
// a new name shows everywhere, including in the history. { repeat: false } stops the chore repeating
// (assigning it again starts a new schedule).
app.patch("/chores/:id", async (req, res) => {
  const { householdId, role } = req.user;
  if (role !== "admin") return res.status(403).json({ error: "Only this household's admin can change its chores" });
  const { name, points, frequency, repeat } = req.body ?? {};
  const newName = name === undefined ? null : cleanChoreName(name);
  if (name !== undefined && !newName) return res.status(400).json({ error: CHORE_NAME_REJECTED });
  if (points !== undefined && !isEffort(points)) {
    return res.status(400).json({ error: "Effort must be Quick, Medium or Big" });
  }
  if (frequency !== undefined && !isFrequency(frequency)) {
    return res.status(400).json({ error: "How often must be daily, weekly, every 2 weeks or monthly" });
  }
  if (repeat !== undefined && repeat !== false) {
    return res.status(400).json({ error: "Assign the chore to start it repeating" });
  }

  await inTransaction(res, async (db) => {
    if (newName) {
      // Lock the household, as adding a chore does, so two chores can't end up with the same name
      await db.query("SELECT 1 FROM households WHERE id = $1 FOR UPDATE", [householdId]);
      const same = await db.query(
        `SELECT name FROM chores
         WHERE household_id = $1 AND id <> $2 AND lower(name) = lower($3) AND removed_at IS NULL`,
        [householdId, req.params.id, newName]
      );
      if (same.rows.length) return fail(409, `There's already a chore called ${same.rows[0].name}`);
    }
    const found = await db.query(
      `SELECT id, frequency, repeat_from, repeat_next FROM chores
       WHERE id = $1 AND household_id = $2 AND removed_at IS NULL FOR UPDATE`,
      [req.params.id, householdId]
    );
    const chore = found.rows[0];
    if (!chore) return fail(404, "No such chore");

    let { repeat_from: from, repeat_next: next } = chore;
    if (repeat === false) {
      from = next = null;
    } else if (next && frequency && frequency !== chore.frequency) {
      // A new frequency counts on from the last one that was due
      const last = await db.query(
        `SELECT COALESCE(MAX(due_date), $2::date) AS due FROM assignments
         WHERE chore_id = $1 AND due_date < $3 AND dismissed_at IS NULL`,
        [chore.id, from, next]
      );
      from = last.rows[0].due;
      next = await nextOnSchedule(db, from, frequency, from);
    }
    const result = await db.query(
      `UPDATE chores
       SET name = COALESCE($1, name), points = COALESCE($2, points), frequency = COALESCE($3, frequency),
           repeat_from = $5, repeat_next = $6
       WHERE id = $4
       RETURNING id, name, points, frequency, (repeat_next IS NOT NULL) AS repeating`,
      [newName, points ?? null, frequency ?? null, chore.id, from, next]
    );
    return { body: result.rows[0] };
  });
});

// Admin deletes a chore. Its unfinished assignments go too (with their swap requests and reminders).
// Finished and dismissed ones stay in the history with their points, so the chore itself is only marked removed.
app.delete("/chores/:id", async (req, res) => {
  const { householdId, role } = req.user;
  if (role !== "admin") return res.status(403).json({ error: "Only the household admin can delete chores" });
  await inTransaction(res, async (db) => {
    // Updating the chore locks it, so nobody can assign it while it's being deleted
    const removed = await db.query(
      `UPDATE chores SET removed_at = now(), repeat_from = NULL, repeat_next = NULL
       WHERE id = $1 AND household_id = $2 AND removed_at IS NULL
       RETURNING id, name`,
      [req.params.id, householdId]
    );
    if (removed.rows.length === 0) return fail(404, "No such chore");
    const open = await db.query(
      "DELETE FROM assignments WHERE chore_id = $1 AND completed_by IS NULL AND dismissed_at IS NULL",
      [removed.rows[0].id]
    );
    return { body: { ok: true, name: removed.rows[0].name, removedAssignments: open.rowCount } };
  });
});

// The most chores one household can have
const MAX_CHORES = 100;

// A chore name with the spaces around it trimmed, or null if it isn't 1–60 characters of text
function cleanChoreName(v) {
  const name = typeof v === "string" ? v.trim() : "";
  return name && name.length <= LIMITS.choreName.max ? name : null;
}
const CHORE_NAME_REJECTED = "Chore names must be 1–60 characters";

// Checks one chore an admin made or picked: its name, effort and how often it's done.
// Returns { chore } with the name trimmed, or { error }.
function readChore(c) {
  // Exact types only: a name must be text and effort a whole number (no "2" or "0x1" turned into numbers)
  const name = cleanChoreName(c?.name);
  const points = c?.points;
  const frequency = c?.frequency ?? "weekly";
  if (!name) return { error: CHORE_NAME_REJECTED };
  if (!isEffort(points)) return { error: "Effort must be Quick, Medium or Big" };
  if (!isFrequency(frequency)) return { error: "How often must be daily, weekly, every 2 weeks or monthly" };
  return { chore: { name, points, frequency } };
}

// Admin adds a new chore to their household after setup (during setup, all its chores are saved at once).
// Names are unique within a household, ignoring capitals.
app.post("/chores", async (req, res) => {
  const { householdId, role } = req.user;
  if (role !== "admin") return res.status(403).json({ error: "Only the household admin can add chores" });
  const { chore, error } = readChore(req.body);
  if (error) return res.status(400).json({ error });

  await inTransaction(res, async (db) => {
    // Lock the household so two chores with the same name can't be added at once
    const household = await db.query("SELECT setup_done FROM households WHERE id = $1 FOR UPDATE", [householdId]);
    if (!household.rows[0].setup_done) return fail(409, "Finish setting up your house first");
    const existing = await db.query(
      `SELECT COUNT(*)::int AS total, MIN(name) FILTER (WHERE lower(name) = lower($2)) AS same_name
       FROM chores WHERE household_id = $1 AND removed_at IS NULL`,
      [householdId, chore.name]
    );
    const { total, same_name: sameName } = existing.rows[0];
    if (sameName) return fail(409, `There's already a chore called ${sameName}`);
    if (total >= MAX_CHORES) return fail(409, `A household can have at most ${MAX_CHORES} chores`);
    const created = await db.query(
      `INSERT INTO chores (household_id, name, points, frequency) VALUES ($1, $2, $3, $4)
       RETURNING id, name, points, frequency`,
      [householdId, chore.name, chore.points, chore.frequency]
    );
    return { status: 201, body: created.rows[0] };
  });
});

// Suggest bumping up the effort of chores that are often late.
// Looks at the last 8 weeks of assignments that were due: one counts as late if it was
// finished after its due date, or is still not done and the due date has passed.
// Needs at least 3 such assignments, half or more of them late, and room to go up a level.
const EFFORT_NAMES = { 1: "Quick", 2: "Medium", 3: "Big" };

app.get("/chores/suggestions", async (req, res) => {
  const { householdId, id: userId } = req.user;
  const admin = await pool.query(
    "SELECT 1 FROM users WHERE id = $1 AND household_id = $2 AND role = 'admin'",
    [userId, householdId]
  );
  if (admin.rows.length === 0) {
    return res.status(403).json({ error: "Only this household's admin can see suggestions" });
  }

  const result = await pool.query(
    `SELECT c.id, c.name, c.points,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (
              WHERE (a.completed_at IS NOT NULL AND a.completed_at::date > a.due_date)
                 OR (a.completed_by IS NULL AND a.due_date < CURRENT_DATE)
            )::int AS late
     FROM chores c
     JOIN assignments a ON a.chore_id = c.id
     WHERE c.household_id = $1
       AND c.removed_at IS NULL
       AND c.points < 3
       AND a.due_date < CURRENT_DATE
       AND a.due_date >= CURRENT_DATE - 56
       -- Skip ones finished before completion times were recorded
       AND NOT (a.completed_by IS NOT NULL AND a.completed_at IS NULL)
     GROUP BY c.id
     HAVING COUNT(*) >= 3
        AND COUNT(*) FILTER (
              WHERE (a.completed_at IS NOT NULL AND a.completed_at::date > a.due_date)
                 OR (a.completed_by IS NULL AND a.due_date < CURRENT_DATE)
            ) * 2 >= COUNT(*)
     ORDER BY late DESC, c.name`,
    [householdId]
  );

  res.json(
    result.rows.map((c) => ({
      choreId: c.id,
      name: c.name,
      points: c.points,
      suggestedPoints: c.points + 1,
      late: c.late,
      total: c.total,
      message: `${c.name} is often late. Change it to ${EFFORT_NAMES[c.points + 1]}?`,
    }))
  );
});

// Preset rooms/features and the chores each one suggests, for house setup
app.get("/house-options", (req, res) => {
  res.json(FEATURES);
});

// Admin finishes house setup: save the household's chores and mark setup done
app.post("/households/:id/setup", async (req, res) => {
  const householdId = Number(req.params.id);
  const userId = req.user.id;
  const { chores } = req.body ?? {};

  const admin = await pool.query(
    "SELECT 1 FROM users WHERE id = $1 AND household_id = $2 AND role = 'admin'",
    [userId, householdId]
  );
  if (admin.rows.length === 0) {
    return res.status(403).json({ error: "Only this household's admin can set it up" });
  }

  if (!Array.isArray(chores) || chores.length === 0) {
    return res.status(400).json({ error: "Pick at least one chore" });
  }
  if (chores.length > MAX_CHORES) return res.status(400).json({ error: `Pick at most ${MAX_CHORES} chores` });

  const cleaned = [];
  const seen = new Set();
  for (const c of chores) {
    const { chore, error } = readChore(c);
    if (error) return res.status(400).json({ error });
    // The same name twice is saved once
    const key = chore.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(chore);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const household = await client.query(
      "SELECT id, name, setup_done FROM households WHERE id = $1 FOR UPDATE",
      [householdId]
    );
    if (household.rows[0].setup_done) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "This household is already set up" });
    }
    await client.query(
      `INSERT INTO chores (household_id, name, points, frequency)
       SELECT $1, n, p, f FROM unnest($2::text[], $3::int[], $4::text[]) AS t(n, p, f)`,
      [householdId, cleaned.map((c) => c.name), cleaned.map((c) => c.points), cleaned.map((c) => c.frequency)]
    );
    await client.query("UPDATE households SET setup_done = TRUE WHERE id = $1", [householdId]);
    await client.query("COMMIT");
    res.json({ id: householdId, name: household.rows[0].name, setupDone: true });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

// Look up a household by ID (step 1 of login)
app.get("/households/:id", async (req, res) => {
  const wait = householdLookups.retryAfter(req.ip);
  if (wait) return tooMany(res, wait);
  householdLookups.hit(req.ip);
  const id = asHouseholdId(req.params.id);
  if (!id) return res.status(404).json({ error: "Household not found" });
  const result = await pool.query(
    "SELECT id, name FROM households WHERE id = $1",
    [id]
  );
  if (result.rows.length === 0) {
    return res.status(404).json({ error: "Household not found" });
  }
  res.json(result.rows[0]);
});

// ---------- Limits on what people can type ----------
// Kept in step with client/src/limits.js. The password maximum is deliberately not shown to users:
// a password that's too long is just "not valid".
const LIMITS = {
  name: { min: 1, max: 30 },
  householdName: { min: 1, max: 40 },
  username: { min: 3, max: 30 },
  password: { min: 8, max: 40 },
  choreName: { min: 1, max: 60 },
};
// Logging in allows longer passwords than signing up, so nobody who signed up before the 40-character
// limit is locked out, but still caps them so a huge "password" can't tie up the server hashing it.
const LOGIN_PASSWORD_MAX = 256;
const PASSWORD_REJECTED = "Password not valid. Password not accepted.";
// Checked against when a login names no real account, so it takes as long as a real check
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

const isText = (v) => typeof v === "string";
// Household IDs are Postgres integers: anything else can't be a real household
const asHouseholdId = (v) => {
  const n = typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Checks a password someone is choosing; returns an error message, or null if it's fine
function newPasswordProblem(password) {
  if (!isText(password) || password.length < LIMITS.password.min) return "Password must be at least 8 characters";
  if (password.length > LIMITS.password.max) return PASSWORD_REJECTED;
  return null;
}

// Checks sign-up fields; returns an error message, or null if they're fine
function signupProblem({ name, username, password }) {
  const n = isText(name) ? name.trim() : "";
  if (!n) return "Enter your name";
  if (n.length > LIMITS.name.max) return `Name must be ${LIMITS.name.max} characters or fewer`;
  if (!isText(username) || !/^[a-z0-9._-]{3,30}$/i.test(username.trim()))
    return "User ID must be 3–30 letters, numbers, dots, dashes or underscores";
  return newPasswordProblem(password);
}

// Create a household; the person creating it becomes its admin
app.post("/households", async (req, res) => {
  const wait = signUps.retryAfter(req.ip);
  if (wait) return tooMany(res, wait);
  signUps.hit(req.ip);
  const { householdName, name, username, password } = req.body ?? {};
  if (!isText(householdName) || !householdName.trim()) return res.status(400).json({ error: "Enter a household name" });
  if (householdName.trim().length > LIMITS.householdName.max) {
    return res.status(400).json({ error: `Household name must be ${LIMITS.householdName.max} characters or fewer` });
  }
  const problem = signupProblem({ name, username, password });
  if (problem) return res.status(400).json({ error: problem });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const household = await client.query(
      `INSERT INTO households (name) VALUES ($1)
       RETURNING id, name, setup_done AS "setupDone"`,
      [householdName.trim()]
    );
    const user = await client.query(
      `INSERT INTO users (name, username, password_hash, household_id, role)
       VALUES ($1, $2, $3, $4, 'admin') RETURNING id, name, username, role`,
      [name.trim(), username.trim().toLowerCase(), hashPassword(password), household.rows[0].id]
    );
    const expiresAt = await startSession(client, res, user.rows[0].id);
    await client.query("COMMIT");
    res.status(201).json({ ...user.rows[0], household: household.rows[0], expiresAt });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

// Ask to join an existing household. Nothing is created until the household's admin approves it
// from their inbox; then the person can log in with the user ID and password they chose here.
app.post("/signup", async (req, res) => {
  const wait = signUps.retryAfter(req.ip);
  if (wait) return tooMany(res, wait);
  signUps.hit(req.ip);
  const { name, username, password } = req.body ?? {};
  const problem = signupProblem({ name, username, password });
  if (problem) return res.status(400).json({ error: problem });
  const householdId = asHouseholdId(req.body?.householdId);
  if (!householdId) return res.status(404).json({ error: "No household with that ID" });

  const household = await pool.query(
    `SELECT id, name, setup_done AS "setupDone" FROM households WHERE id = $1`,
    [householdId]
  );
  if (household.rows.length === 0) {
    return res.status(404).json({ error: "No household with that ID" });
  }

  const cleanUsername = username.trim().toLowerCase();
  const taken = await pool.query(
    "SELECT 1 FROM users WHERE household_id = $1 AND lower(username) = $2 AND removed_at IS NULL",
    [householdId, cleanUsername]
  );
  if (taken.rows.length) {
    return res.status(409).json({ error: "That user ID is already taken in this household" });
  }

  try {
    await pool.query(
      `INSERT INTO join_requests (household_id, name, username, password_hash)
       VALUES ($1, $2, $3, $4)`,
      [householdId, name.trim(), cleanUsername, hashPassword(password)]
    );
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({
        error: "Someone has already asked to join with that user ID. Wait for the admin to answer, or pick another.",
      });
    }
    throw err;
  }
  res.status(202).json({ status: "pending", username: cleanUsername, household: { id: household.rows[0].id, name: household.rows[0].name } });
});

// Check a housemate's user ID and password (step 2 of login)
app.post("/login", async (req, res) => {
  const { username, password } = req.body ?? {};
  const householdId = asHouseholdId(req.body?.householdId);
  if (!householdId || !isText(username) || !username.trim() || !isText(password) || !password) {
    return res.status(400).json({ error: "Household ID, user ID and password are required" });
  }
  // Too many wrong passwords for this user ID, or from this address: make them wait
  const accountKey = `${householdId}:${username.trim().toLowerCase()}`;
  const wait = Math.max(loginFailsPerAccount.retryAfter(accountKey), loginFailsPerIp.retryAfter(req.ip));
  if (wait) return tooMany(res, wait);
  const wrong = () => {
    loginFailsPerAccount.hit(accountKey);
    loginFailsPerIp.hit(req.ip);
    return res.status(401).json({ error: "Wrong user ID or password" });
  };

  // Can't be anyone's user ID or password: same answer as a wrong one
  if (username.length > LIMITS.username.max || password.length > LOGIN_PASSWORD_MAX) {
    verifyPassword(password.slice(0, LIMITS.password.max), DUMMY_HASH); // same time as a real check
    return wrong();
  }

  const result = await pool.query(
    `SELECT u.id, u.name, u.username, u.role, u.password_hash,
            h.id AS household_id, h.name AS household_name, h.setup_done
     FROM users u
     JOIN households h ON h.id = u.household_id
     WHERE u.household_id = $1 AND lower(u.username) = lower($2) AND u.removed_at IS NULL`,
    [householdId, username.trim()]
  );

  const row = result.rows[0];
  // Exactly one password check happens on every path below, so a wrong password takes the same time
  // whether or not the user ID exists (otherwise response times would reveal which IDs are real).
  if (!row) {
    // No account yet: maybe they asked to join and the admin hasn't said yes.
    // Only say so if the password matches their request, so this doesn't reveal who has asked.
    const request = await pool.query(
      `SELECT r.status, r.password_hash, h.name AS household
       FROM join_requests r JOIN households h ON h.id = r.household_id
       WHERE r.household_id = $1 AND lower(r.username) = lower($2) AND r.status <> 'approved'
       ORDER BY r.created_at DESC LIMIT 1`,
      [householdId, username.trim()]
    );
    const r = request.rows[0];
    // Or the admin removed them (again, only said if the password is theirs)
    const removed = await pool.query(
      `SELECT u.password_hash, h.name AS household
       FROM users u JOIN households h ON h.id = u.household_id
       WHERE u.household_id = $1 AND lower(u.username) = lower($2) AND u.removed_at IS NOT NULL
       ORDER BY u.removed_at DESC LIMIT 1`,
      [householdId, username.trim()]
    );
    const gone = removed.rows[0];
    // A waiting/declined request is the most recent thing, so it's checked first
    if (r) {
      if (verifyPassword(password, r.password_hash)) {
        return res.status(403).json({
          error: r.status === "pending"
            ? `Your request to join ${r.household} is waiting for the admin's approval. Try again once they've accepted it.`
            : `The admin of ${r.household} declined your request to join.`,
          joinStatus: r.status,
        });
      }
    } else if (gone) {
      if (verifyPassword(password, gone.password_hash)) {
        return res.status(403).json({ error: `You've been removed from ${gone.household}.`, removed: true });
      }
    } else {
      verifyPassword(password, DUMMY_HASH); // no such user ID: still do the same work
    }
    return wrong();
  }
  // Same message whether the user ID or the password is wrong, so it doesn't reveal which IDs exist
  if (!verifyPassword(password, row.password_hash)) return wrong();
  loginFailsPerAccount.reset(accountKey);

  const expiresAt = await startSession(pool, res, row.id);
  res.json({
    id: row.id,
    name: row.name,
    username: row.username,
    role: row.role,
    household: { id: row.household_id, name: row.household_name, setupDone: row.setup_done },
    expiresAt,
  });
});

// ---------- Changing and resetting passwords ----------

// A household anyone can try out. Its passwords can't be changed, or one visitor could lock out the rest.
const DEMO_HOUSEHOLD_ID = asHouseholdId((process.env.DEMO_HOUSEHOLD_ID ?? "").trim()); // null if there isn't one
const isDemo = (householdId) => DEMO_HOUSEHOLD_ID !== null && householdId === DEMO_HOUSEHOLD_ID;
const DEMO_REFUSED = "Passwords can't be changed in the demo household.";

// Reset codes: 12 letters and digits, leaving out ones that are hard to tell apart (0/O, 1/I/L)
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 12;
const CODE_MS = 60 * MINUTE;
const RESET_REFUSED = "That code isn't right or has expired. Ask your household's admin for a new one.";

function newResetCode() {
  return Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join("");
}
// The database keeps only this hash of a code. Capitals, spaces and dashes don't matter.
const hashResetCode = (code) => hashToken(code.replace(/[\s-]/g, "").toUpperCase());

// Change your own password. Your other logins end; this one carries on.
app.post("/me/password", async (req, res) => {
  const { id: userId, householdId } = req.user;
  if (isDemo(householdId)) return res.status(403).json({ error: DEMO_REFUSED });
  const { currentPassword, newPassword } = req.body ?? {};
  if (!isText(currentPassword) || !currentPassword) return res.status(400).json({ error: "Enter your current password" });
  const problem = newPasswordProblem(newPassword);
  if (problem) return res.status(400).json({ error: problem });

  const found = await pool.query("SELECT password_hash FROM users WHERE id = $1", [userId]);
  const oldHash = found.rows[0].password_hash;
  // Nothing is awaited from this check to the count below, so guesses sent all at once can't get past the limit
  const wait = passwordChangeFails.retryAfter(userId);
  if (wait) return tooMany(res, wait);
  // 403, not 401: the app takes 401 to mean the session is over, and would log them out
  const wrong = "Your current password isn't right";
  if (currentPassword.length > LOGIN_PASSWORD_MAX || !verifyPassword(currentPassword, oldHash)) {
    passwordChangeFails.hit(userId);
    return res.status(403).json({ error: wrong });
  }
  passwordChangeFails.reset(userId);

  await inTransaction(res, async (db) => {
    // Only if it's still the password checked above (it may have just been reset)
    const changed = await db.query("UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3", [
      hashPassword(newPassword),
      userId,
      oldHash,
    ]);
    if (!changed.rowCount) return fail(403, wrong);
    await db.query("DELETE FROM password_resets WHERE user_id = $1", [userId]);
    await db.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [userId, hashToken(sessionToken(req))]);
    return { body: { ok: true } };
  });
});

// Set a new password with a code from the household's admin (see reset-code). Doesn't log them in.
app.post("/reset-password", async (req, res) => {
  const { username, code, newPassword } = req.body ?? {};
  const householdId = asHouseholdId(req.body?.householdId);
  if (householdId && isDemo(householdId)) return res.status(403).json({ error: DEMO_REFUSED });
  const problem = newPasswordProblem(newPassword);
  if (problem) return res.status(400).json({ error: problem });
  if (!householdId || !isText(username) || !username.trim() || !isText(code) || !code.trim()) {
    return res.status(400).json({ error: "Household ID, user ID and reset code are required" });
  }
  // Too many wrong codes for this user ID, or wrong codes and passwords from this address: make them wait
  const accountKey = `${householdId}:${username.trim().toLowerCase()}`;
  const wait = Math.max(resetFailsPerAccount.retryAfter(accountKey), loginFailsPerIp.retryAfter(req.ip));
  if (wait) return tooMany(res, wait);

  await inTransaction(res, async (db) => {
    // Lock the person first, the same order as the other routes that change their code
    const found = await db.query(
      `SELECT id FROM users
       WHERE household_id = $1 AND lower(username) = lower($2) AND removed_at IS NULL FOR UPDATE`,
      [householdId, username.trim()]
    );
    // Deleting the code is what uses it up, so of two requests sent at once only one gets it.
    // Still runs if there's no such user, so an unknown user ID is answered the same way as a wrong code.
    const used = await db.query(
      "DELETE FROM password_resets WHERE user_id = $1 AND code_hash = $2 AND expires_at > now() RETURNING user_id",
      [found.rows[0]?.id ?? null, hashResetCode(code)]
    );
    if (!used.rows.length) {
      resetFailsPerAccount.hit(accountKey);
      loginFailsPerIp.hit(req.ip);
      return fail(400, RESET_REFUSED);
    }
    const userId = used.rows[0].user_id;
    await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hashPassword(newPassword), userId]);
    await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    // They can log in right away, even if they were locked out for guessing
    loginFailsPerAccount.reset(accountKey);
    resetFailsPerAccount.reset(accountKey);
    return { body: { ok: true } };
  });
});

// Everyone in a household with the name to show for them, to put in a query's WITH and join to by id.
// Usually that's just their name. If someone else there has the same one, their login ID is added: "Sam (sam2)".
// Removed members only matter in the history, so they get the longer label: "Sam (sam1, removed)".
// It's only for showing: people are always told apart by id.
const people = (householdParam) => `people AS MATERIALIZED (
  SELECT u.id, u.name || CASE WHEN EXISTS (
           SELECT 1 FROM users o
           WHERE o.household_id = u.household_id AND o.id <> u.id AND lower(o.name) = lower(u.name)
             AND (o.removed_at IS NULL OR u.removed_at IS NOT NULL)
         ) THEN ' (' || u.username || CASE WHEN u.removed_at IS NULL THEN '' ELSE ', removed' END || ')'
         ELSE '' END AS name
  FROM users u WHERE u.household_id = ${householdParam}
)`;

app.get("/assignments", async (req, res) => {
  const { householdId } = req.user;
  // Bring the household up to date first, so repeats and away drops show right away
  await dropAwayChores(householdId);
  await resetPoints(householdId);
  await repeatChores(householdId);
  const result = await pool.query(`
    WITH ${people("$1")}
    SELECT
      a.id,
      a.chore_id,
      c.name AS chore,
      (c.removed_at IS NOT NULL) AS chore_removed,
      a.assigned_to AS assigned_to_id,
      u.name AS assigned_to,
      a.due_date,
      a.points,
      d.name AS completed_by,
      a.completed_by AS completed_by_id,
      a.completed_at,
      a.on_board,
      a.dropped_by AS dropped_by_id,
      db.name AS dropped_by,
      a.posted_at,
      a.dismissed_at,
      dm.name AS dismissed_by
    FROM assignments a
    JOIN chores c ON c.id = a.chore_id
    LEFT JOIN people u ON u.id = a.assigned_to
    LEFT JOIN people d ON d.id = a.completed_by
    LEFT JOIN people db ON db.id = a.dropped_by
    LEFT JOIN people dm ON dm.id = a.dismissed_by
    WHERE c.household_id = $1
    ORDER BY a.due_date, a.id
  `, [householdId]);
  res.json(result.rows);
});

// Points each person has earned since the household's last reset (or ever, if there hasn't been one)
app.get("/scoreboard", async (req, res) => {
  const { householdId } = req.user;
  await resetPoints(householdId);
  const result = await pool.query(`
    WITH ${people("$1")}
    SELECT
      u.id,
      p.name,
      u.away_from,
      COALESCE(SUM(a.points), 0)::int AS points
    FROM users u
    JOIN people p ON p.id = u.id
    JOIN households h ON h.id = u.household_id
    LEFT JOIN assignments a ON a.completed_by = u.id AND ${COUNTS_NOW}
    WHERE u.household_id = $1 AND u.removed_at IS NULL
    GROUP BY u.id, p.name
    ORDER BY points DESC, u.id
  `, [householdId]);
  res.json(result.rows);
});

// ---------- Resetting points ----------
// The admin can have everyone's points go back to 0 daily, weekly, every 2 weeks or monthly, or never.
// A reset doesn't change any assignments: points are just counted from the reset date on.

// Whether a finished assignment (a) counts towards the current points of its household (h)
const COUNTS_NOW = "(h.points_since IS NULL OR a.completed_at >= h.points_since)";

// Carry out resets whose date has come, in one household or (null) all of them. Safe to run often.
// If several were missed while the server was off, this goes straight to the latest.
async function resetPoints(householdId = null) {
  const dates = `SELECT (h.points_reset_from + n * ${periodOf("h.points_reset")})::date AS day
                 FROM generate_series(0, ${SCHEDULE_STEPS}) n`;
  await pool.query(
    `UPDATE households h
     SET points_since = (SELECT MAX(day) FROM (${dates}) d WHERE day <= CURRENT_DATE),
         points_reset_next = (SELECT MIN(day) FROM (${dates}) d WHERE day > CURRENT_DATE)
     WHERE h.points_reset_next <= CURRENT_DATE AND ($1::int IS NULL OR h.id = $1)`,
    [householdId]
  );
}

const RESET_COLUMNS = `points_reset AS frequency, points_reset_next AS next, points_since AS since`;

// When this household's points reset (frequency is null for never)
app.get("/points-reset", async (req, res) => {
  await resetPoints(req.user.householdId);
  const r = await pool.query(`SELECT ${RESET_COLUMNS} FROM households WHERE id = $1`, [req.user.householdId]);
  res.json(r.rows[0]);
});

// Admin sets how often points reset and the date of the next one, or { frequency: null } for never.
// Going back to never keeps the points people have now; it doesn't bring back ones from before a reset.
app.put("/points-reset", async (req, res) => {
  const { householdId, role } = req.user;
  if (role !== "admin") return res.status(403).json({ error: "Only the household admin can change when points reset" });
  const { frequency, next } = req.body ?? {};
  if (frequency !== null && !isFrequency(frequency)) {
    return res.status(400).json({ error: "Points can reset daily, weekly, every 2 weeks, monthly or never" });
  }
  if (frequency !== null && !isRealDate(next)) return res.status(400).json({ error: "Pick the date of the next reset" });

  await resetPoints(householdId); // one that's due today still happens
  const r = await pool.query(
    `UPDATE households
     SET points_reset = $2::text, points_reset_from = $3::date, points_reset_next = $3::date
     WHERE id = $1 AND ($3::date IS NULL OR $3::date > CURRENT_DATE)
     RETURNING ${RESET_COLUMNS}`,
    [householdId, frequency, frequency === null ? null : next]
  );
  if (!r.rows.length) return res.status(400).json({ error: "The next reset has to be tomorrow or later" });
  res.json(r.rows[0]);
});

// Cancel pending swap requests that involve any of these assignments
// (after one is done, dropped, picked up or swapped, those requests no longer make sense)
function cancelSwapsFor(db, assignmentIds) {
  return db.query(
    `UPDATE swap_requests SET status = 'cancelled', responded_at = now()
     WHERE status = 'pending' AND (offer_id = ANY($1) OR want_id = ANY($1))`,
    [assignmentIds]
  );
}

// Runs fn inside a transaction of its own and returns what it returns
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Runs fn inside a transaction; fn may return { status, body } to answer the request
async function inTransaction(res, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { status = 200, body } = await fn(client);
    await client.query(status < 400 ? "COMMIT" : "ROLLBACK");
    res.status(status).json(body);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Lock an assignment and return it with its household
async function lockAssignment(db, id) {
  const r = await db.query(
    `SELECT a.*, c.household_id, c.name AS chore, (a.due_date < CURRENT_DATE) AS overdue
     FROM assignments a JOIN chores c ON c.id = a.chore_id
     WHERE a.id = $1
     FOR UPDATE OF a`,
    [id]
  );
  return r.rows[0];
}

const fail = (status, error) => ({ status, body: { error } });

app.patch("/assignments/:id/complete", async (req, res) => {
  const userId = req.user.id;
  await inTransaction(res, async (db) => {
    const a = await lockAssignment(db, req.params.id);
    if (!a || a.completed_by) return fail(404, "Not found or already done");
    if (a.dismissed_at) return fail(409, "The admin dismissed this chore, so it's no longer due");
    if (a.assigned_to !== userId) return fail(403, "Only the person this chore is assigned to can mark it done");
    if (a.on_board) {
      return fail(409, "You dropped this chore. Take it back from the bounty board before marking it done.");
    }
    const updated = await db.query(
      `UPDATE assignments
       SET completed_by = $1, completed_at = now(), on_board = FALSE
       WHERE id = $2
       RETURNING *`,
      [userId, a.id]
    );
    await cancelSwapsFor(db, [a.id]);
    return { body: updated.rows[0] };
  });
});

// Undo ticking off a chore: it's open again on the same person's list, and its points are taken back.
// Only the person who did it, within a day. Swap requests cancelled when it was ticked off stay cancelled.
app.post("/assignments/:id/undo-complete", async (req, res) => {
  await inTransaction(res, async (db) => {
    // Lock the chore first, so it can't be deleted while this brings one of its assignments back
    const own = await db.query(
      `SELECT c.removed_at FROM chores c
       WHERE c.id = (SELECT chore_id FROM assignments WHERE id = $1) AND c.household_id = $2
       FOR SHARE`,
      [req.params.id, req.user.householdId]
    );
    if (!own.rows.length) return fail(404, "No such chore");
    const a = await lockAssignment(db, req.params.id);
    if (!a) return fail(404, "No such chore");
    if (!a.completed_by) return fail(409, `${a.chore} isn't marked done`);
    if (a.completed_by !== req.user.id) return fail(403, "Only the person who did this chore can undo it");
    if (own.rows[0].removed_at) return fail(409, `Can't undo ${a.chore}: that chore has been deleted`);
    const updated = await db.query(
      `UPDATE assignments SET completed_by = NULL, completed_at = NULL
       WHERE id = $1 AND completed_at > now() - interval '1 day'
       RETURNING *`,
      [a.id]
    );
    if (!updated.rows.length) return fail(409, "It's too late to undo that. You can only undo within a day.");
    return { body: updated.rows[0] };
  });
});

const shortDate = (d) =>
  new Date(d + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

// Is there another one of this chore due less than one period before or after this date?
// Two dates clash when each is less than one period after the other
// (measured the same way both ways, so "1 month" after Jan 31 is Feb 28 in both directions).
// Returns the clashing due dates, latest first, each with the first date after it that's a full period away.
async function clashesWith(db, choreId, dueDate, frequency) {
  const r = await db.query(
    `SELECT due_date, (due_date + $3::interval)::date AS next_free
     FROM assignments
     WHERE chore_id = $1 AND dismissed_at IS NULL
       AND $2::date < due_date + $3::interval
       AND due_date < $2::date + $3::interval
     ORDER BY due_date DESC`,
    [choreId, dueDate, FREQUENCIES[frequency].gap]
  );
  return r.rows;
}

// Whose turn it is: the member with the fewest points since the last reset (counting chores they still have to do), then whoever did this chore longest ago.
// Skips anyone who'll be away when it's due (or is away now). Null if that's everybody.
async function nextAssignee(db, choreId, householdId, dueDate) {
  const r = await db.query(
    `SELECT u.id
     FROM users u
     JOIN households h ON h.id = u.household_id
     LEFT JOIN assignments a ON COALESCE(a.completed_by, a.assigned_to) = u.id
     WHERE u.household_id = $2 AND u.removed_at IS NULL
       AND (u.away_from IS NULL OR u.away_from > GREATEST($3::date, CURRENT_DATE))
     GROUP BY u.id
     ORDER BY
       COALESCE(SUM(a.points) FILTER (WHERE a.completed_by IS NULL OR ${COUNTS_NOW}), 0),
       MAX(a.due_date) FILTER (WHERE a.chore_id = $1) NULLS FIRST,
       u.id
     LIMIT 1`,
    [choreId, householdId, dueDate]
  );
  return r.rows[0]?.id ?? null;
}

// Create an assignment: auto-assigned by fair rotation (admin only),
// or posted to the bounty board (any housemate).
// One made by the admin also starts the chore repeating on its schedule, counting from this due date.
// A chore can't have another assignment due within one period of its frequency (e.g. 7 days for weekly).
app.post("/assignments", async (req, res) => {
  const userId = req.user.id;
  const { dueDate } = req.body ?? {};
  const toBoard = req.body?.toBoard === true;
  const choreId = asId(req.body?.choreId);
  if (!choreId) return res.status(404).json({ error: "No such chore" });
  if (!isRealDate(dueDate)) {
    return res.status(400).json({ error: "Pick a due date" });
  }
  const past = await pool.query("SELECT $1::date < CURRENT_DATE AS past", [dueDate]);
  if (past.rows[0].past) {
    return res.status(400).json({ error: "That date is in the past. Pick today or later." });
  }
  await resetPoints(req.user.householdId); // so it goes to the right person

  await inTransaction(res, async (db) => {
    // Lock the chore so two people adding it at once are checked one after the other
    const chore = await db.query(
      `SELECT household_id, name, points, frequency, repeat_from, repeat_next
       FROM chores WHERE id = $1 AND removed_at IS NULL FOR UPDATE`,
      [choreId]
    );
    if (chore.rows.length === 0) return fail(404, "No such chore");
    const { household_id: householdId, name, points, frequency } = chore.rows[0];

    const member = await db.query(
      "SELECT role FROM users WHERE id = $1 AND household_id = $2",
      [userId, householdId]
    );
    if (member.rows.length === 0) return fail(403, "Only housemates can add chores");
    if (!toBoard && member.rows[0].role !== "admin") {
      return fail(403, "Only the household admin can assign chores. You can post it to the bounty board instead.");
    }

    const { label, span } = FREQUENCIES[frequency];
    const clashes = await clashesWith(db, choreId, dueDate, frequency);
    if (clashes.length) {
      const latest = clashes[0];
      if (frequency === "daily") {
        return fail(409, `There's already a ${name} due ${shortDate(latest.due_date)}. ${name} is done daily, so pick another day.`);
      }
      // Suggest the first date after the latest clash, but only if that date is really free
      let hint = `Pick a date at least ${span} away from it.`;
      if (dueDate > latest.due_date) {
        const taken = await clashesWith(db, choreId, latest.next_free, frequency);
        if (taken.length === 0) hint = `Pick a date on or after ${shortDate(latest.next_free)}.`;
      }
      return fail(409, `${name} is done ${label}, and one is already due ${shortDate(latest.due_date)}. ${hint}`);
    }

    const assignee = toBoard ? null : await nextAssignee(db, choreId, householdId, dueDate);
    if (!toBoard && !assignee) {
      return fail(409, "Everyone is away then. Pick another date, or post it to the bounty board.");
    }
    const created = await addAssignmentRow(db, choreId, assignee, dueDate, points);
    // A member posting a one-off to the board doesn't set the household's schedule
    if (member.rows[0].role === "admin") await startRepeating(db, { ...chore.rows[0], id: choreId }, dueDate, toBoard);
    return { status: 201, body: created };
  });
});

// Save a new assignment; with nobody to assign it to, it goes on the bounty board
async function addAssignmentRow(db, choreId, assignee, dueDate, points) {
  const r = await db.query(
    `INSERT INTO assignments (chore_id, assigned_to, due_date, points, on_board, posted_at)
     VALUES ($1, $2::int, $3, $4, $2::int IS NULL, CASE WHEN $2::int IS NULL THEN now() END)
     RETURNING *`,
    [choreId, assignee, dueDate, points]
  );
  return r.rows[0];
}

// ---------- Repeating chores ----------
// A chore's schedule is repeat_from plus a whole number of periods. Always counting from the start keeps
// monthly dates right: Jan 31, Feb 28, Mar 31 (not Mar 28).
// The next one is created once the one before it comes due, not when it's done, so there's one upcoming
// at a time and nobody can collect points by finishing future ones early.

const SCHEDULE_STEPS = 20000; // periods to look ahead: over 50 years of daily chores

// The first date on the schedule that's after `after` and not in the past, or null if there isn't one
async function nextOnSchedule(db, from, frequency, after) {
  const r = await db.query(
    `SELECT due FROM (
       SELECT ($1::date + n * $2::interval)::date AS due FROM generate_series(1, ${SCHEDULE_STEPS}) n
     ) s
     WHERE due > $3::date AND due >= CURRENT_DATE
     ORDER BY due LIMIT 1`,
    [from, FREQUENCIES[frequency].gap, after]
  );
  return r.rows[0]?.due ?? null;
}

// The admin has assigned this chore for this date: repeat it from there.
// If the date is a later one on the current schedule, the schedule carries on, so the ones before it still happen.
async function startRepeating(db, chore, dueDate, toBoard) {
  if (chore.repeat_next && dueDate >= chore.repeat_next) {
    const r = await db.query(
      `SELECT EXISTS (
         SELECT 1 FROM generate_series(1, ${SCHEDULE_STEPS}) n WHERE ($1::date + n * $2::interval)::date = $3::date
       ) AS on_schedule`,
      [chore.repeat_from, FREQUENCIES[chore.frequency].gap, dueDate]
    );
    if (r.rows[0].on_schedule) {
      await db.query("UPDATE chores SET repeat_to_board = $2 WHERE id = $1", [chore.id, toBoard]);
      return;
    }
  }
  const next = await nextOnSchedule(db, dueDate, chore.frequency, dueDate);
  await db.query(
    "UPDATE chores SET repeat_from = $2, repeat_next = $3, repeat_to_board = $4 WHERE id = $1",
    [chore.id, dueDate, next, toBoard]
  );
}

// One period of the frequency in this column, in SQL
function periodOf(column) {
  const cases = Object.entries(FREQUENCIES).map(([key, { gap }]) => `WHEN '${key}' THEN interval '${gap}'`);
  return `(CASE ${column} ${cases.join(" ")} END)`;
}
const REPEAT_IS_DUE = `c.removed_at IS NULL AND c.repeat_next <= CURRENT_DATE + ${periodOf("c.frequency")}`;

// Create the repeats that are due to appear, in one household or (null) all of them. Safe to run often.
async function repeatChores(householdId = null) {
  const due = await pool.query(
    `SELECT c.id FROM chores c WHERE ${REPEAT_IS_DUE} AND ($1::int IS NULL OR c.household_id = $1) ORDER BY c.id`,
    [householdId]
  );
  for (const { id } of due.rows) {
    try {
      await transaction((db) => repeatChore(db, id));
    } catch (err) {
      // One chore failing shouldn't stop the others, or the page that asked
      console.error(`Repeating chore ${id} failed:`, err);
    }
  }
}

async function repeatChore(db, choreId) {
  for (;;) {
    // Lock the chore and check again: another request may have just created it
    const r = await db.query(
      `SELECT c.*, (c.repeat_next < CURRENT_DATE) AS missed FROM chores c WHERE c.id = $1 AND ${REPEAT_IS_DUE} FOR UPDATE`,
      [choreId]
    );
    const c = r.rows[0];
    if (!c) return;
    const skip = async () =>
      db.query("UPDATE chores SET repeat_next = $2 WHERE id = $1", [
        c.id,
        await nextOnSchedule(db, c.repeat_from, c.frequency, c.repeat_next),
      ]);
    // Missed while the server was off, or too close to one that was added by hand: go on to the next
    if (c.missed || (await clashesWith(db, c.id, c.repeat_next, c.frequency)).length) {
      await skip();
      continue;
    }
    // If everyone's away, wait: it carries on when somebody is back
    const assignee = await nextAssignee(db, c.id, c.household_id, c.repeat_next);
    if (!assignee) return;
    await addAssignmentRow(db, c.id, c.repeat_to_board ? null : assignee, c.repeat_next, c.points);
    await skip();
  }
}

// ---------- Away ----------
// A member can say they're away from a date (today or later), with no end date: it lasts until they remove it.
// They aren't given chores due from then on, and on the day itself their unfinished chores go to the bounty board.

// Put away members' unfinished chores on the bounty board, in one household or (null) all of them.
// Runs regularly, so it takes effect on the start date and also catches anything given to them since.
async function dropAwayChores(householdId = null) {
  const away = await pool.query(
    `SELECT u.id FROM users u
     WHERE u.away_from <= CURRENT_DATE AND ($1::int IS NULL OR u.household_id = $1)
       AND EXISTS (SELECT 1 FROM assignments a
                   WHERE a.assigned_to = u.id AND a.completed_by IS NULL AND a.dismissed_at IS NULL)
     ORDER BY u.id`,
    [householdId]
  );
  for (const { id } of away.rows) {
    await transaction(async (db) => {
      // Lock the person and check again, in case they've just come back
      const still = await db.query(
        "SELECT 1 FROM users WHERE id = $1 AND away_from <= CURRENT_DATE FOR NO KEY UPDATE",
        [id]
      );
      if (!still.rows.length) return;
      const moved = await db.query(
        `UPDATE assignments
         SET assigned_to = NULL, on_board = TRUE, dropped_by = $1, posted_at = COALESCE(posted_at, now())
         WHERE assigned_to = $1 AND completed_by IS NULL AND dismissed_at IS NULL
         RETURNING id`,
        [id]
      );
      await cancelSwapsFor(db, moved.rows.map((r) => r.id));
    });
  }
}

// Mark yourself away from a date
app.post("/away", async (req, res) => {
  const { from } = req.body ?? {};
  if (!isRealDate(from)) return res.status(400).json({ error: "Pick the day you'll be away from" });
  const result = await pool.query(
    `UPDATE users SET away_from = $2
     WHERE id = $1 AND away_from IS NULL AND $2::date >= CURRENT_DATE
     RETURNING away_from`,
    [req.user.id, from]
  );
  if (!result.rows.length) {
    const past = await pool.query("SELECT $1::date < CURRENT_DATE AS past", [from]);
    return past.rows[0].past
      ? res.status(400).json({ error: "That date is in the past. Pick today or later." })
      : res.status(409).json({ error: "You're already marked as away. Remove that first to change the date." });
  }
  await dropAwayChores(req.user.householdId); // starts today: takes effect now
  res.json({ awayFrom: result.rows[0].away_from });
});

// Remove your away marker. Chores that went to the bounty board stay there; you can pick them up again.
app.delete("/away", async (req, res) => {
  await pool.query("UPDATE users SET away_from = NULL WHERE id = $1", [req.user.id]);
  res.json({ ok: true });
});

// ---------- Bounty board ----------

// Drop your chore onto the bounty board. You stay responsible for it until someone picks it up.
app.post("/assignments/:id/drop", async (req, res) => {
  const userId = req.user.id;
  await inTransaction(res, async (db) => {
    const a = await lockAssignment(db, req.params.id);
    if (!a) return fail(404, "No such chore");
    if (a.assigned_to !== userId) return fail(403, "You can only drop your own chores");
    if (a.completed_by) return fail(409, "That chore is already done");
    if (a.dismissed_at) return fail(409, "That chore was dismissed, so it's no longer due");
    if (a.on_board) return fail(409, "That chore is already on the bounty board");
    const updated = await db.query(
      `UPDATE assignments SET on_board = TRUE, dropped_by = $1, posted_at = now()
       WHERE id = $2 RETURNING *`,
      [userId, a.id]
    );
    await cancelSwapsFor(db, [a.id]);
    return { body: updated.rows[0] };
  });
});

// Take back a chore you dropped, if nobody has picked it up yet
app.post("/assignments/:id/take-back", async (req, res) => {
  const userId = req.user.id;
  await inTransaction(res, async (db) => {
    const a = await lockAssignment(db, req.params.id);
    if (!a) return fail(404, "No such chore");
    if (!a.on_board || a.dropped_by !== userId || a.assigned_to !== userId) {
      return fail(409, "That chore isn't yours to take back");
    }
    const updated = await db.query(
      `UPDATE assignments SET on_board = FALSE, dropped_by = NULL, posted_at = NULL
       WHERE id = $1 RETURNING *`,
      [a.id]
    );
    return { body: updated.rows[0] };
  });
});

// Pick up a chore from the bounty board; it becomes yours
app.post("/assignments/:id/claim", async (req, res) => {
  const userId = req.user.id;
  await inTransaction(res, async (db) => {
    const a = await lockAssignment(db, req.params.id);
    if (!a) return fail(404, "No such chore");
    if (!a.on_board || a.completed_by) return fail(409, "Someone already picked that one up");
    if (a.assigned_to === userId) return fail(409, "That's already your chore. Use Take back instead.");
    const member = await db.query(
      "SELECT (away_from <= CURRENT_DATE) AS away FROM users WHERE id = $1 AND household_id = $2",
      [userId, a.household_id]
    );
    if (member.rows.length === 0) return fail(403, "Only housemates can pick up this chore");
    if (member.rows[0].away) return fail(409, "You're marked as away. Remove your away marker to pick up chores.");
    const updated = await db.query(
      `UPDATE assignments SET assigned_to = $1, on_board = FALSE, dropped_by = NULL, posted_at = NULL
       WHERE id = $2 RETURNING *`,
      [userId, a.id]
    );
    await cancelSwapsFor(db, [a.id]);
    // Let the person who dropped it know it's been picked up (unless they've picked it up again themselves)
    if (a.dropped_by && a.dropped_by !== userId) {
      await db.query(
        `INSERT INTO notifications (user_id, kind, actor_id, assignment_id) VALUES ($1, 'pickup', $2, $3)`,
        [a.dropped_by, userId, a.id]
      );
    }
    return { body: updated.rows[0] };
  });
});

// ---------- Swaps ----------
// Overdue chores can't be swapped, by anyone (admins included). They can still be dropped or done.

// Cancel pending requests where either chore has become overdue, in one household or (null) all of them
function cancelOverdueSwaps(householdId = null) {
  return pool.query(
    `UPDATE swap_requests s SET status = 'cancelled', responded_at = now()
     FROM assignments o, assignments w, chores c
     WHERE s.status = 'pending' AND o.id = s.offer_id AND w.id = s.want_id AND c.id = o.chore_id
       AND (o.due_date < CURRENT_DATE OR w.due_date < CURRENT_DATE)
       AND ($1::int IS NULL OR c.household_id = $1)`,
    [householdId]
  );
}

// Inbox: swap requests to or from this user. All pending ones, plus outcomes from the last 30 days.
app.get("/swaps", async (req, res) => {
  const userId = req.user.id;
  await cancelOverdueSwaps(req.user.householdId);
  const result = await pool.query(
    `WITH ${people("$2")}
     SELECT s.id, s.requested_by AS requested_by_id, rb.name AS requested_by,
            s.requested_to AS requested_to_id, rt.name AS requested_to, s.created_at,
            s.status, s.responded_at,
            s.offer_id, oc.name AS offer_chore, o.due_date AS offer_due, o.points AS offer_points,
            s.want_id, wc.name AS want_chore, w.due_date AS want_due, w.points AS want_points
     FROM swap_requests s
     JOIN assignments o ON o.id = s.offer_id
     JOIN chores oc ON oc.id = o.chore_id
     JOIN assignments w ON w.id = s.want_id
     JOIN chores wc ON wc.id = w.chore_id
     JOIN people rb ON rb.id = s.requested_by
     JOIN people rt ON rt.id = s.requested_to
     WHERE (s.requested_by = $1 OR s.requested_to = $1)
       AND (s.status = 'pending' OR s.responded_at > now() - interval '30 days')
     ORDER BY (s.status = 'pending') DESC, COALESCE(s.responded_at, s.created_at) DESC
     LIMIT 100`,
    [userId, req.user.householdId]
  );
  res.json(result.rows);
});

// Offer one of your chores in exchange for a housemate's chore
app.post("/swaps", async (req, res) => {
  const userId = req.user.id;
  const offerId = asId(req.body?.offerId);
  const wantId = asId(req.body?.wantId);
  if (!offerId || !wantId) return res.status(404).json({ error: "No such chore" });
  await inTransaction(res, async (db) => {
    const offer = await lockAssignment(db, offerId);
    const want = await lockAssignment(db, wantId);
    if (!offer || !want) return fail(404, "No such chore");
    if (offer.assigned_to !== userId) return fail(403, "You can only offer your own chores");
    if (!want.assigned_to || want.assigned_to === userId) return fail(409, "Pick a housemate's chore");
    if (offer.household_id !== want.household_id) return fail(403, "Those chores are in different households");
    if (offer.completed_by || want.completed_by) return fail(409, "Done chores can't be swapped");
    if (offer.dismissed_at || want.dismissed_at) return fail(409, "Dismissed chores can't be swapped");
    if (offer.on_board || want.on_board) return fail(409, "Chores on the bounty board can't be swapped");
    if (offer.overdue) return fail(409, `${offer.chore} is overdue, so it can't be swapped. You can drop it instead.`);
    if (want.overdue) return fail(409, `${want.chore} is overdue, so it can't be swapped`);

    const created = await db.query(
      `INSERT INTO swap_requests (offer_id, want_id, requested_by, requested_to)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [offer.id, want.id, userId, want.assigned_to]
    );
    if (created.rows.length === 0) return fail(409, "You've already asked for that swap");
    return { status: 201, body: created.rows[0] };
  });
});

// Accept or decline a swap sent to you, or cancel one you sent
app.post("/swaps/:id/:action", async (req, res) => {
  const { action } = req.params;
  const userId = req.user.id;
  if (!["accept", "decline", "cancel"].includes(action)) return res.status(404).json({ error: "Unknown action" });

  await inTransaction(res, async (db) => {
    const r = await db.query("SELECT * FROM swap_requests WHERE id = $1 FOR UPDATE", [req.params.id]);
    const swap = r.rows[0];
    if (!swap || swap.status !== "pending") return fail(409, "That swap is no longer open");

    if (action === "cancel") {
      if (swap.requested_by !== userId) return fail(403, "Only the person who asked can cancel");
    } else if (swap.requested_to !== userId) {
      return fail(403, "This swap wasn't sent to you");
    }

    if (action !== "accept") {
      await db.query(
        "UPDATE swap_requests SET status = $1, responded_at = now() WHERE id = $2",
        [action === "cancel" ? "cancelled" : "declined", swap.id]
      );
      return { body: { ok: true } };
    }

    // Lock both chores in id order and check nothing changed since the request was sent
    const [first, second] = [swap.offer_id, swap.want_id].sort((x, y) => x - y);
    const a1 = await lockAssignment(db, first);
    const a2 = await lockAssignment(db, second);
    const offer = a1.id === swap.offer_id ? a1 : a2;
    const want = a1.id === swap.want_id ? a1 : a2;
    if (
      offer.assigned_to !== swap.requested_by || want.assigned_to !== swap.requested_to ||
      offer.completed_by || want.completed_by || offer.on_board || want.on_board ||
      offer.dismissed_at || want.dismissed_at || offer.overdue || want.overdue
    ) {
      await db.query(
        "UPDATE swap_requests SET status = 'cancelled', responded_at = now() WHERE id = $1",
        [swap.id]
      );
      // Commit the cancellation, but tell the user why it didn't go through
      const why = offer.overdue || want.overdue ? "is overdue" : "changed";
      return { status: 200, body: { ok: false, error: `One of those chores ${why}, so the swap was cancelled` } };
    }

    await db.query("UPDATE assignments SET assigned_to = $1 WHERE id = $2", [swap.requested_to, offer.id]);
    await db.query("UPDATE assignments SET assigned_to = $1 WHERE id = $2", [swap.requested_by, want.id]);
    await db.query(
      "UPDATE swap_requests SET status = 'accepted', responded_at = now() WHERE id = $1",
      [swap.id]
    );
    await cancelSwapsFor(db, [offer.id, want.id]);
    return { body: { ok: true } };
  });
});

// ---------- Inbox notifications ----------

// This user's notifications from the last 30 days, newest first.
// Checks this household's reminders first, so they show up right away rather than at the next timed check.
app.get("/notifications", async (req, res) => {
  await sendReminders(req.user.householdId);
  const result = await pool.query(
    `WITH ${people("$2")}
     SELECT n.id, n.kind, n.created_at, n.read_at,
            act.name AS actor, c.name AS chore, a.due_date, a.points,
            a.id AS assignment_id, cur.name AS assigned_to,
            (a.completed_by IS NOT NULL) AS done, a.dismissed_at,
            (a.assigned_to = n.user_id) AS still_yours
     FROM notifications n
     LEFT JOIN people act ON act.id = n.actor_id
     LEFT JOIN assignments a ON a.id = n.assignment_id
     LEFT JOIN chores c ON c.id = a.chore_id
     LEFT JOIN people cur ON cur.id = a.assigned_to
     WHERE n.user_id = $1 AND n.created_at > now() - interval '30 days'
     ORDER BY n.created_at DESC
     LIMIT 100`,
    [req.user.id, req.user.householdId]
  );
  res.json(result.rows);
});

// Mark all of this user's notifications as read (when they open the inbox)
app.post("/notifications/read", async (req, res) => {
  const userId = req.user.id;
  await pool.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [userId]);
  res.json({ ok: true });
});

// ---------- Join requests (admin) ----------

// Waiting requests to join the admin's household, plus ones answered in the last 30 days
app.get("/join-requests", async (req, res) => {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only the household admin can see join requests" });
  const result = await pool.query(
    `SELECT r.id, r.name, r.username, r.status, r.created_at, r.responded_at
     FROM join_requests r
     WHERE r.household_id = $1
       AND (r.status = 'pending' OR r.responded_at > now() - interval '30 days')
     ORDER BY (r.status = 'pending') DESC, COALESCE(r.responded_at, r.created_at) DESC
     LIMIT 100`,
    [req.user.householdId]
  );
  res.json(result.rows);
});

// Approve (creates the member's account) or deny a request to join
app.post("/join-requests/:id/:action", async (req, res) => {
  const { action } = req.params;
  if (!["approve", "deny"].includes(action)) return res.status(404).json({ error: "Unknown action" });
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only the household admin can answer join requests" });

  await inTransaction(res, async (db) => {
    const r = await db.query(
      "SELECT * FROM join_requests WHERE id = $1 AND household_id = $2 FOR UPDATE",
      [req.params.id, req.user.householdId]
    );
    const request = r.rows[0];
    if (!request) return fail(404, "No such request");
    if (request.status !== "pending") return fail(409, "That request has already been answered");

    if (action === "deny") {
      await db.query(
        "UPDATE join_requests SET status = 'denied', responded_at = now(), responded_by = $1 WHERE id = $2",
        [req.user.id, request.id]
      );
      return { body: { ok: true } };
    }

    const taken = await db.query(
      "SELECT 1 FROM users WHERE household_id = $1 AND lower(username) = lower($2) AND removed_at IS NULL",
      [request.household_id, request.username]
    );
    if (taken.rows.length) return fail(409, `The user ID ${request.username} is already taken here. Deny this request and ask them to pick another.`);

    const user = await db.query(
      `INSERT INTO users (name, username, password_hash, household_id, role)
       VALUES ($1, $2, $3, $4, 'member') RETURNING id, name`,
      [request.name, request.username, request.password_hash, request.household_id]
    );
    await db.query(
      "UPDATE join_requests SET status = 'approved', responded_at = now(), responded_by = $1, user_id = $2 WHERE id = $3",
      [req.user.id, user.rows[0].id, request.id]
    );
    return { body: { ok: true, user: user.rows[0] } };
  });
});

// ---------- Members (admin) ----------

// Current members of the logged-in user's household. display_name tells apart people with the same name.
app.get("/members", async (req, res) => {
  const result = await pool.query(
    `WITH ${people("$1")}
     SELECT u.id, u.name, p.name AS display_name, u.username, u.role, u.away_from
     FROM users u JOIN people p ON p.id = u.id
     WHERE u.household_id = $1 AND u.removed_at IS NULL
     ORDER BY u.role = 'admin' DESC, u.name, u.id`,
    [req.user.householdId]
  );
  res.json(result.rows);
});

// Admin removes a member. They're logged out and can't log back in; their unfinished chores go to the
// bounty board; their swap requests are cancelled. Their finished chores stay in the history.
app.delete("/members/:id", async (req, res) => {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only the household admin can remove members" });
  const memberId = Number(req.params.id);
  if (memberId === req.user.id) return res.status(409).json({ error: "You can't remove yourself" });

  await inTransaction(res, async (db) => {
    const m = await db.query(
      "SELECT id, name, role FROM users WHERE id = $1 AND household_id = $2 AND removed_at IS NULL FOR UPDATE",
      [memberId, req.user.householdId]
    );
    const member = m.rows[0];
    if (!member) return fail(404, "That person isn't in your household");
    if (member.role === "admin") return fail(403, "Admins can't be removed");

    await db.query("UPDATE users SET removed_at = now() WHERE id = $1", [member.id]);
    const moved = await db.query(
      `UPDATE assignments
       SET assigned_to = NULL, on_board = TRUE, dropped_by = NULL, posted_at = now()
       WHERE assigned_to = $1 AND completed_by IS NULL AND dismissed_at IS NULL
       RETURNING id`,
      [member.id]
    );
    await db.query(
      `UPDATE swap_requests SET status = 'cancelled', responded_at = now()
       WHERE status = 'pending' AND (requested_by = $1 OR requested_to = $1)`,
      [member.id]
    );
    await cancelSwapsFor(db, moved.rows.map((r) => r.id));
    await db.query("DELETE FROM sessions WHERE user_id = $1", [member.id]);
    return { body: { ok: true, name: member.name, movedToBoard: moved.rowCount } };
  });
});

// The admin hands the role to another member and becomes a regular member themselves.
// A household always has exactly one admin (a unique index makes sure there's never a second).
app.post("/members/:id/make-admin", async (req, res) => {
  const notAdmin = "Only the household admin can hand over the role";
  if (req.user.role !== "admin") return res.status(403).json({ error: notAdmin });
  const memberId = asId(Number(req.params.id));
  if (memberId === req.user.id) return res.status(409).json({ error: "You're already the admin" });

  await inTransaction(res, async (db) => {
    // Lock both people (in id order) and check again, in case either has just changed
    const found = await db.query(
      `SELECT id, name, role FROM users
       WHERE id = ANY($1::int[]) AND household_id = $2 AND removed_at IS NULL
       ORDER BY id FOR UPDATE`,
      [[req.user.id, memberId], req.user.householdId]
    );
    const me = found.rows.find((u) => u.id === req.user.id);
    const member = found.rows.find((u) => u.id === memberId);
    if (me?.role !== "admin") return fail(403, notAdmin);
    if (!member) return fail(404, "That person isn't in your household");

    await db.query("UPDATE users SET role = 'member' WHERE id = $1", [me.id]);
    await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [member.id]);
    // Cancel every reset code the old admin made, and any for the new admin, so the old one can't use them
    await db.query("DELETE FROM password_resets WHERE created_by = $1 OR user_id = $2", [me.id, member.id]);
    await db.query("INSERT INTO notifications (user_id, kind, actor_id) VALUES ($1, 'made_admin', $2)", [member.id, me.id]);
    return { body: { ok: true, id: member.id, name: member.name } };
  });
});

// Admin makes a one-time code for a member who has forgotten their password, to give them privately.
// It's only ever shown in this answer. Making another one replaces it.
app.post("/members/:id/reset-code", async (req, res) => {
  const notAdmin = "Only the household admin can reset passwords";
  if (req.user.role !== "admin") return res.status(403).json({ error: notAdmin });
  if (isDemo(req.user.householdId)) return res.status(403).json({ error: DEMO_REFUSED });
  const memberId = asId(Number(req.params.id));
  if (memberId === req.user.id) return res.status(409).json({ error: "Use Change password for your own account" });

  await inTransaction(res, async (db) => {
    // Lock both people (in id order) and check again, in case either has just changed
    const found = await db.query(
      `SELECT id, name, role FROM users
       WHERE id = ANY($1::int[]) AND household_id = $2 AND removed_at IS NULL
       ORDER BY id FOR UPDATE`,
      [[req.user.id, memberId], req.user.householdId]
    );
    const me = found.rows.find((u) => u.id === req.user.id);
    const member = found.rows.find((u) => u.id === memberId);
    if (me?.role !== "admin") return fail(403, notAdmin);
    if (!member) return fail(404, "That person isn't in your household");

    const code = newResetCode();
    const saved = await db.query(
      `INSERT INTO password_resets (user_id, code_hash, created_by, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(secs => $4))
       ON CONFLICT (user_id) DO UPDATE
       SET code_hash = EXCLUDED.code_hash, created_by = EXCLUDED.created_by,
           created_at = now(), expires_at = EXCLUDED.expires_at
       RETURNING expires_at`,
      [member.id, hashResetCode(code), me.id, CODE_MS / 1000]
    );
    // Shown as XXXX-XXXX-XXXX
    return { status: 201, body: { code: code.match(/.{4}/g).join("-"), expiresAt: saved.rows[0].expires_at } };
  });
});

// ---------- Dismissing overdue chores (admin) ----------

// Close an overdue chore without anyone doing it: it's worth 0, nobody gets points, and it's no longer due
app.post("/assignments/:id/dismiss", async (req, res) => {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only the household admin can dismiss chores" });
  await inTransaction(res, async (db) => {
    const a = await lockAssignment(db, req.params.id);
    if (!a || a.household_id !== req.user.householdId) return fail(404, "No such chore");
    if (a.completed_by) return fail(409, `${a.chore} is already done`);
    if (a.dismissed_at) return fail(409, `${a.chore} was already dismissed`);
    if (!a.overdue) return fail(409, `${a.chore} isn't overdue yet`);

    const updated = await db.query(
      `UPDATE assignments
       SET dismissed_at = now(), dismissed_by = $1, points = 0, on_board = FALSE,
           points_before_dismiss = points, on_board_before_dismiss = on_board
       WHERE id = $2 RETURNING *`,
      [req.user.id, a.id]
    );
    await cancelSwapsFor(db, [a.id]);
    // Let the person it was assigned to know it's off their list
    if (a.assigned_to && a.assigned_to !== req.user.id) {
      await db.query(
        "INSERT INTO notifications (user_id, kind, actor_id, assignment_id) VALUES ($1, 'dismissed', $2, $3)",
        [a.assigned_to, req.user.id, a.id]
      );
    }
    return { body: updated.rows[0] };
  });
});

// Undo a dismissal: the chore is open again with its old points, back on the bounty board if it was there.
// Refused if, since it was dismissed, another one of the same chore was scheduled too close to its date.
app.post("/assignments/:id/undismiss", async (req, res) => {
  if (req.user.role !== "admin") return res.status(403).json({ error: "Only the household admin can restore chores" });
  await inTransaction(res, async (db) => {
    // Lock the chore first, the same order as adding an assignment, so the date check can't race
    const own = await db.query(
      `SELECT c.id, c.frequency, c.points FROM assignments a JOIN chores c ON c.id = a.chore_id
       WHERE a.id = $1 AND c.household_id = $2`,
      [req.params.id, req.user.householdId]
    );
    if (!own.rows.length) return fail(404, "No such chore");
    const chore = (await db.query("SELECT frequency, points, removed_at FROM chores WHERE id = $1 FOR UPDATE", [own.rows[0].id])).rows[0];
    const a = await lockAssignment(db, req.params.id);
    if (!a.dismissed_at) return fail(409, `${a.chore} isn't dismissed`);
    if (chore.removed_at) return fail(409, `Can't restore ${a.chore}: that chore has been deleted`);

    const { gap } = FREQUENCIES[chore.frequency];
    const clash = await db.query(
      `SELECT due_date FROM assignments
       WHERE chore_id = $1 AND id <> $2 AND dismissed_at IS NULL
         AND $3::date < due_date + $4::interval AND due_date < $3::date + $4::interval
       ORDER BY due_date LIMIT 1`,
      [a.chore_id, a.id, a.due_date, gap]
    );
    if (clash.rows.length) {
      return fail(409, `Can't restore ${a.chore}: another one is now due ${shortDate(clash.rows[0].due_date)}, too close to this one's date.`);
    }

    // An unassigned chore has to go back on the board (it has no owner otherwise)
    const onBoard = a.assigned_to === null ? true : (a.on_board_before_dismiss ?? false);
    const updated = await db.query(
      `UPDATE assignments
       SET dismissed_at = NULL, dismissed_by = NULL,
           points = COALESCE(points_before_dismiss, $2), on_board = $3,
           points_before_dismiss = NULL, on_board_before_dismiss = NULL
       WHERE id = $1 RETURNING *`,
      [a.id, chore.points, onBoard]
    );
    // Take back the "your chore was dismissed" message; their overdue reminder shows it as open again
    await db.query("DELETE FROM notifications WHERE assignment_id = $1 AND kind = 'dismissed'", [a.id]);
    return { body: updated.rows[0] };
  });
});

// ---------- Reminders ----------
// Every few minutes, put reminders in people's inboxes. Each one is sent at most once per person per chore
// (a unique index makes repeats a no-op), so running this often is safe.
//   due_soon:      the chore is due today or tomorrow -> the person it's assigned to
//   overdue:       the due date has passed            -> the person it's assigned to (admins get the alert below instead)
//   overdue_admin: the due date has passed            -> the household's admin, who can dismiss it
// Open chores, optionally limited to one household ($1; NULL means every household)
const OPEN_CHORE = `a.completed_by IS NULL AND a.dismissed_at IS NULL
       AND ($1::int IS NULL OR c.household_id = $1)`;

async function sendReminders(householdId = null) {
  await pool.query(
    `INSERT INTO notifications (user_id, kind, assignment_id)
     SELECT a.assigned_to, 'due_soon', a.id
     FROM assignments a JOIN chores c ON c.id = a.chore_id
     WHERE ${OPEN_CHORE} AND a.assigned_to IS NOT NULL
       AND a.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 1
     ON CONFLICT DO NOTHING`,
    [householdId]
  );
  await pool.query(
    `INSERT INTO notifications (user_id, kind, assignment_id)
     SELECT a.assigned_to, 'overdue', a.id
     FROM assignments a JOIN chores c ON c.id = a.chore_id JOIN users u ON u.id = a.assigned_to
     WHERE ${OPEN_CHORE} AND a.due_date < CURRENT_DATE AND u.role <> 'admin'
     ON CONFLICT DO NOTHING`,
    [householdId]
  );
  await pool.query(
    `INSERT INTO notifications (user_id, kind, actor_id, assignment_id)
     SELECT adm.id, 'overdue_admin', a.assigned_to, a.id
     FROM assignments a
     JOIN chores c ON c.id = a.chore_id
     JOIN users adm ON adm.household_id = c.household_id AND adm.role = 'admin' AND adm.removed_at IS NULL
     WHERE ${OPEN_CHORE} AND a.due_date < CURRENT_DATE
     ON CONFLICT DO NOTHING`,
    [householdId]
  );
}

const REMINDER_EVERY_MS = 15 * 60 * 1000;
// Also when away members' chores are dropped and repeats are created, so reminders go to the right people
async function runReminders() {
  try {
    await dropAwayChores();
    await resetPoints();
    await repeatChores();
    await cancelOverdueSwaps();
    await sendReminders();
  } catch (err) {
    console.error("Reminder check failed:", err.message);
  }
}
runReminders();
setInterval(runReminders, REMINDER_EVERY_MS);

// ---------- Errors ----------
// Never send stack traces or internal messages to the browser; log them here instead
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "That request wasn't valid JSON" });
  if (err.type === "entity.too.large") return res.status(413).json({ error: "That request is too large" });
  console.error(`${req.method} ${req.path} failed:`, err);
  res.status(500).json({ error: "Something went wrong on the server. Try again." });
});

// Anything else: plain JSON 404, not Express's HTML page
app.use((req, res) => res.status(404).json({ error: "Not found" }));

// The host picks the port when deployed
const PORT = process.env.PORT ?? 3000;
app.listen(PORT, () => console.log(`API running on http://localhost:${PORT}`));
