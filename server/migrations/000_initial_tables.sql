BEGIN;
CREATE TABLE users (id SERIAL PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE chores (id SERIAL PRIMARY KEY, name TEXT NOT NULL, points INT NOT NULL CHECK (points > 0));
CREATE TABLE assignments (
  id SERIAL PRIMARY KEY,
  chore_id INT NOT NULL REFERENCES chores(id),
  assigned_to INT NOT NULL REFERENCES users(id),
  due_date DATE NOT NULL,
  completed_by INT REFERENCES users(id)
);
COMMIT;
