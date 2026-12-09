/* Private image uploads stored in D1 (no R2, no card, no billing). Images are
   small screenshots only: the server caps each upload at 512 KiB, well under
   D1's 2 MB maximum row / BLOB size, and the free tier's 500 MB per-database
   limit. Serving is auth-gated in the API, never a public link. */
CREATE TABLE image_uploads (
  id TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data BLOB NOT NULL,
  size INTEGER NOT NULL,
  uploader_id TEXT NOT NULL REFERENCES principals(id),
  created_at TEXT NOT NULL
);
CREATE INDEX image_uploads_uploader ON image_uploads(uploader_id);
CREATE INDEX image_uploads_created ON image_uploads(created_at);
