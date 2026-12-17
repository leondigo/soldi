-- Dismissable "Looks recurring" suggestions.
--
-- The scan is a derived view over imports, so there is nothing to delete: a
-- suggestion the owner does not want back has to be remembered somewhere. One
-- row per dismissed payee, keyed by the same string the scan groups on
-- (COALESCE(payee, raw_description)).
--
-- Deliberately NOT permanent: `POST /api/recurring/run` (the "Run engine now"
-- button) clears the table, so re-running the scan brings every suggestion back.
-- The daily cron calls runRecurringEngine() directly and does not touch it —
-- otherwise every dismissal would evaporate overnight.
CREATE TABLE recurring_suggestion_dismissals (
  payee        TEXT PRIMARY KEY,
  dismissed_at TEXT NOT NULL
);
