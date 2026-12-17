-- Wrong setup-code attempts, for throttling the login (AUTH_MODE=code, DECISIONS § 26).
--
-- One row per wrong code, nothing else: no IP, no typed text. The login route
-- writes each attempt first, counts the rows of the last 15 minutes in the same
-- batch, and keeps the row only if the code was wrong. It refuses every attempt
-- (right or wrong) once there are too many, so the total guessing rate is capped no matter
-- how many addresses an attacker uses. Rows older than a day are deleted as new
-- ones arrive. Single user: a global cap only ever delays the owner on a NEW
-- device; devices already signed in are unaffected.
CREATE TABLE login_failures (
  at TEXT NOT NULL  -- ISO 8601 timestamp (UTC), compared as text
);
CREATE INDEX idx_login_failures_at ON login_failures(at);
