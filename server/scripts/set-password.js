// Set (or reset) a housemate's password.
// Usage, from the server folder:
//   node scripts/set-password.js <householdId> <userId>
// e.g. node scripts/set-password.js 1 dylan
// You'll be asked to type the password; it isn't shown on screen.
// Anyone logged in as that user is logged out, and any reset code they have stops working.
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const readline = require("readline");
const { Pool } = require("pg");
const { hashPassword } = require("../auth");

const [householdId, username] = process.argv.slice(2);
if (!householdId || !username) {
  console.log("Usage: node scripts/set-password.js <householdId> <userId>");
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = (s) => {
      if (!rl.stdoutMuted || s.includes(question)) rl.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });
}

(async () => {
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

  try {
    const found = await pool.query(
      // Not removed members: their old user ID may belong to someone else now
      "SELECT id, name FROM users WHERE household_id = $1 AND lower(username) = lower($2) AND removed_at IS NULL",
      [householdId, username]
    );
    if (found.rows.length === 0) {
      console.log(`No user "${username}" in household ${householdId}.`);
      process.exitCode = 1;
      return;
    }

    const pw = await askHidden(`New password for ${found.rows[0].name}: `);
    const again = await askHidden("Type it again: ");
    if (pw !== again) {
      console.log("Passwords don't match. Nothing changed.");
      process.exitCode = 1;
      return;
    }
    if (pw.length < 8) {
      console.log("Use at least 8 characters. Nothing changed.");
      process.exitCode = 1;
      return;
    }

    // Change the password, end existing logins and cancel any reset code together, so none happens without the others
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
        hashPassword(pw),
        found.rows[0].id,
      ]);
      await client.query("DELETE FROM password_resets WHERE user_id = $1", [found.rows[0].id]);
      await client.query("DELETE FROM sessions WHERE user_id = $1", [found.rows[0].id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    console.log(`Password set for ${found.rows[0].name}.`);
  } finally {
    await pool.end();
  }
})();
