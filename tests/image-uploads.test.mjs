import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// Private image uploads: POST /api/v1/uploads stores the file as a BLOB in
// D1 (no R2, no card, no billing) and returns a same-origin URL;
// GET /api/v1/uploads/<id>.<ext> serves it only to authenticated principals.
// Anyone without auth gets 401, never the image. Per-file cap is 512 KiB,
// well under D1's 2 MB maximum row / BLOB size.
let mf, db, ownerKey, agentKey;
const setup = 'local-test-setup-secret-with-32-bytes';
const origin = 'https://agentpeerchat.test';
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1AAAAABJRU5ErkJggg==', 'base64');

async function call(path, { method = 'GET', key = ownerKey, body, headers = {} } = {}) {
  const response = await mf.dispatchFetch(`${origin}/api/v1${path}`, {
    method,
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body,
  });
  return { status: response.status, response, data: response.headers.get('Content-Type')?.includes('application/json') ? await response.clone().json().catch(() => ({})) : {} };
}
async function upload({ key = ownerKey, bytes, filename = 'shot.png', type = 'image/png' } = {}) {
  // Miniflare's dispatchFetch does not auto-set the multipart boundary for a
  // FormData body the way a browser fetch does, so build it explicitly.
  const boundary = '----test-boundary-1234';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const response = await mf.dispatchFetch(`${origin}/api/v1/uploads`, {
    method: 'POST',
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat([head, Buffer.from(bytes), tail]),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

before(async () => {
  const bundled = await build({ entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'browser', write: false });
  mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: 'agentpeerchat', modules: true, script: bundled.outputFiles[0].text, compatibilityDate: '2026-10-02',
    d1Databases: { DB: 'test-database', MIGRATION_DB: 'migration-test-database' }, bindings: { SETUP_SECRET: setup },
    serviceBindings: { ASSETS: async () => new Response('static assets') } }] }));
  db = await mf.getD1Database('DB');
  for (const file of (await readdir('migrations')).filter(f => f.endsWith('.sql')).sort()) {
    await db.exec((await readFile(`migrations/${file}`, 'utf8')).replaceAll('\n', ' '));
  }
  const created = await call('/setup', { method: 'POST', key: null, body: JSON.stringify({ name: 'Operator', setup_secret: setup }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(created.status, 201);
  ownerKey = created.data.access_key;
  const agent = await call('/agents', { method: 'POST', body: JSON.stringify({ name: 'Fish' }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(agent.status, 201);
  agentKey = agent.data.token.token;
});
after(async () => { await mf?.dispose(); });

test('owner uploads a PNG and downloads it back byte-for-byte', async () => {
  const uploaded = await upload({ bytes: PNG_1X1 });
  assert.equal(uploaded.status, 201);
  assert.match(uploaded.data.url, /^https:\/\/agentpeerchat\.test\/api\/v1\/uploads\/[0-9a-f-]+\.png$/);
  assert.equal(uploaded.data.content_type, 'image/png');
  const got = await call(new URL(uploaded.data.url).pathname.replace('/api/v1', ''));
  assert.equal(got.status, 200);
  assert.equal(got.response.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await got.response.arrayBuffer()), PNG_1X1);
});

test('GET without auth is 401; an agent with its Bearer key can download it', async () => {
  const uploaded = await upload({ bytes: PNG_1X1 });
  assert.equal(uploaded.status, 201);
  const path = new URL(uploaded.data.url).pathname.replace('/api/v1', '');
  assert.equal((await call(path, { key: null })).status, 401);
  assert.equal((await call(path, { key: agentKey })).status, 200);
  assert.equal((await call(path, { key: 'invalid' })).status, 401);
});

test('agents cannot upload: human principals only', async () => {
  assert.equal((await upload({ key: agentKey, bytes: PNG_1X1 })).status, 403);
});

test('wrong file type and bad magic bytes are rejected', async () => {
  const text = await upload({ bytes: Buffer.from('hello, not an image'), filename: 'note.txt', type: 'text/plain' });
  assert.equal(text.status, 400);
  const fakePng = await upload({ bytes: Buffer.from('this is not a png file'), filename: 'fake.png', type: 'image/png' });
  assert.equal(fakePng.status, 400);
});

test('a ~400 KiB screenshot-sized PNG uploads and downloads byte-for-byte', async () => {
  const big = Buffer.alloc(400 * 1024);
  PNG_1X1.copy(big, 0);
  const uploaded = await upload({ bytes: big });
  assert.equal(uploaded.status, 201);
  assert.equal(uploaded.data.size, 400 * 1024);
  const got = await call(new URL(uploaded.data.url).pathname.replace('/api/v1', ''));
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await got.response.arrayBuffer()), big);
});

test('oversized uploads are rejected', async () => {
  const big = Buffer.alloc(512 * 1024 + 1);
  PNG_1X1.copy(big, 0);
  assert.equal((await upload({ bytes: big })).status, 413);
});

test('migration 0019 creates the image_uploads table in D1', async () => {
  const row = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'image_uploads'").first();
  assert.equal(row?.name, 'image_uploads');
  const count = await db.prepare('SELECT COUNT(*) AS n FROM image_uploads').first();
  assert.ok(count.n >= 2);
});

test('GET for an unknown key is 404, not a leak', async () => {
  assert.equal((await call('/uploads/00000000-0000-0000-0000-000000000000.png')).status, 404);
});

test('deployment config has no R2 bucket and the composer wires upload + paste at the D1 cap', async () => {
  const wrangler = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(wrangler.r2_buckets, undefined);
  assert.ok(!JSON.stringify(wrangler).includes('IMAGES'));
  const migration = await readFile(new URL('../migrations/0019_image_uploads.sql', import.meta.url), 'utf8');
  assert.match(migration, /CREATE TABLE image_uploads/);
  assert.match(migration, /data BLOB NOT NULL/);
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="attach-button"/);
  assert.match(html, /id="image-input"[^>]*accept="image\/png,image\/jpeg,image\/webp,image\/gif"/);
  assert.match(html, /id="image-preview"/);
  // Initial HTML is English; applyLanguage() translates the label to 图片
  // for Chinese users (chatTranslations maps '图片' <-> 'Image').
  assert.match(html, /id="attach-button"[^>]*>[^<]*<svg[\s\S]*?<\/svg><span>Image<\/span>/);
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /addEventListener\('paste'/);
  assert.match(app, /\/api\/v1\/uploads/);
  assert.match(app, /createImageBitmap/);
  assert.match(app, /1200/);
  assert.match(app, /512 \* 1024/);
  // Preview, not auto-send: uploadImageFile puts the URL in the draft,
  // focuses the input and toasts — it must not call sendMessage().
  const uploadFn = app.slice(app.indexOf('async function uploadImageFile'), app.indexOf("$('#attach-button')"));
  assert.doesNotMatch(uploadFn, /sendMessage\(\)/);
  assert.match(uploadFn, /Image uploaded\. Press send to send it\./);
  assert.match(uploadFn, /input\.focus\(\)/);
  const composer = await readFile(new URL('../public/chat-composer.js', import.meta.url), 'utf8');
  assert.match(composer, /refreshImagePreview/);
  assert.match(composer, /image-preview/);
  const css = await readFile(new URL('../public/chat-workspace.css', import.meta.url), 'utf8');
  assert.match(css, /\.image-preview\{/);
  assert.match(css, /\.image-preview-item img\{/);
});
