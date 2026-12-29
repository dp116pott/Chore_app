# House Chores

This is a web app that helps people sharing a house split chores fairly. It decides whose turn it is, repeats chores on a schedule, and lets housemates trade or pick up each other's work.

I built it for student houses, where a group chat buries reminders and nobody is sure whose turn it is.

**Stack:** React, Vite, Node.js, Express, PostgreSQL

![Dashboard showing a member's chores, their housemates' chores and the form for assigning a new one](docs/dashboard.png)

## Key terms

- **Household:** one shared house in the app. Each household sees only its own members, chores and history.
- **Admin:** the member who runs the household. They choose its rooms to get suggested chores, assign chores and approve new members. Each household has one admin, who can hand the role to someone else.
- **Effort:** how big a chore is: Quick (1 point), Medium (2) or Big (3).
- **Points:** what you earn for finishing a chore. The scoreboard ranks members by points, which can reset on a schedule.
- **Assignment:** one chore, due on one date. The same chore can have many assignments over time.
- **Workload:** the points a member has earned plus the points for chores they still have to do.
- **Fair rotation:** how the app picks who does a chore. It goes to the member with the lightest workload, skipping anyone who is away.
- **Repeating chore:** a chore the admin assigns once, which then comes back daily, weekly, every two weeks or monthly.
- **Bounty board:** chores anyone in the household can pick up for the points. You can drop a chore there if you can't do it.
- **Swap:** an offer to trade chores with a housemate, who can accept or decline.
- **Away:** a status for members who are leaving for a while. They get no new chores, and on the day they leave, their unfinished ones move to the bounty board.
- **Inbox:** where reminders appear. Members see chores that are due soon or overdue, and the admin sees every overdue chore.

## How it works

```
React (client)  →  Express API (server)  →  PostgreSQL
```

The API enforces the rules, including who you are and which household you belong to. The browser repeats some of its checks, so you see a problem before you send anything:

- **Sign-up details:** names, user IDs and passwords have to be the right length, and user IDs can only use certain characters.
- **Chore names:** a name can't be blank, too long or already used by another chore in the household.
- **Due dates:** the calendar blocks dates too close to another assignment of the same chore. A weekly chore, for example, can't have two due dates less than seven days apart.
- **Admin controls:** members don't see buttons that only the admin can use.

These checks are only for convenience. Anyone can skip the browser and send a request straight to the API, so the API runs them again.

| Table | What it holds |
|---|---|
| `households` | Each house and its points reset schedule |
| `users` | Members, their role and when they're away |
| `chores` | What needs doing, how much effort it takes and how often it repeats |
| `assignments` | One chore, due on one date, for one person. Most of the app centers on this table. |
| `swap_requests`, `join_requests` | Requests waiting for an answer |
| `notifications` | Inbox messages |
| `sessions` | Who is logged in |

## Design decisions

**Workload decides whose turn it is, not score.** The rotation adds up the points a member has earned and the points for chores they still have to do. Without the second part, assigning several chores in a row would give them all to the same person. The downside is that someone who ignores their chores looks busy, so they get fewer new ones.

**Row locks prevent double claims.** Checking that a chore is free and then claiming it are two steps, so two people could both see it as free. The API locks the row with `SELECT ... FOR UPDATE` inside a transaction. The second request waits, sees that the chore is taken, and gets a `409`.

**Points are copied onto each assignment.** Changing a chore's effort affects future assignments, not points already earned. The value is stored twice, but that keeps the history accurate.

**A dropped chore stays yours until someone claims it.** Otherwise, dropping a chore would be a free way out of it. Chores belonging to someone who is away or has left are the exception, and have no owner while they're on the board.

**Sessions are stored in the database.** Removing a member or logging out takes effect immediately. The browser holds a random token in an `httpOnly` cookie, and the database keeps only its hash. The cost is a database lookup on every private request.

**I wrote the SQL by hand instead of using an ORM.** The rotation and scheduling queries depend on PostgreSQL features such as `FILTER` and `FOR UPDATE`, which are clearer written directly. The downside is more code for simple queries.

## Run it locally

You'll need Node.js 22.12 or newer, and PostgreSQL with its command-line tools (`psql` and `createdb`) on your PATH.

**1. Get the code and create the database**

```
git clone https://github.com/dp116pott/Chore_app.git
cd Chore_app/server
createdb -h localhost -U postgres Chore_app
```

The app connects to a database called `Chore_app` on `localhost:5432` as the user `postgres`.

**2. Create the tables**

Run the migrations in order from the `server` folder.

PowerShell:

```powershell
$env:PGPASSWORD = "your_postgres_password"
Get-ChildItem migrations\*.sql | Sort-Object Name | ForEach-Object { psql -h localhost -U postgres -d Chore_app -f $_.FullName }
```

Mac or Linux:

```bash
export PGPASSWORD="your_postgres_password"
for f in migrations/*.sql; do psql -h localhost -U postgres -d Chore_app -f "$f"; done
```

**3. Start the API**

Create `server/.env`:

```
DB_PASSWORD="your_postgres_password"
```

Then, still in `server`:

```
npm install
node --watch index.js
```

**4. Start the site**

In a second terminal, from the `Chore_app` folder:

```
cd client
npm install
npm run dev
```

Open http://localhost:5173, choose **Sign up**, and create a household.

## What's next

- Deploy it and launch it with my housemates
- Automated tests for the rotation, simultaneous claims and access control
- Push notifications, so reminders reach people outside the app
- Split `server/index.js` into smaller files
