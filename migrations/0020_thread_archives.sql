/* Per-principal thread archive. Archiving hides a thread from that
   principal's daily list only; messages, deliveries and membership are
   untouched, and another principal (e.g. an agent in the same group)
   still sees the thread unless they archive it too. The web UI filters
   archived threads out unless "Show archived conversations" is on. */
CREATE TABLE thread_archives (
  thread_id TEXT NOT NULL REFERENCES threads(id),
  principal_id TEXT NOT NULL REFERENCES principals(id),
  archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (thread_id, principal_id)
);
CREATE INDEX thread_archives_principal ON thread_archives(principal_id);
