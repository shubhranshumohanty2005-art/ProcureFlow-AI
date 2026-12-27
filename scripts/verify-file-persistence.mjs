/**
 * Automated end-to-end Cloudflare KV file persistence verification across a real Worker redeploy.
 *
 * Usage: node scripts/verify-file-persistence.mjs [--skip-redeploy]
 *
 * Requirements in local gitignored files:
 *   - .env:      VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID
 *   - .dev.vars: FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 *
 * Safety:
 *   - NEVER prints, logs, or writes tokens, private keys, or credentials to disk.
 *   - Uses two dedicated ephemeral test users and organizations (never touches existing data).
 *   - Always cleans up test files (KV), test orgs/users (D1), and test users (Firebase Auth) in finally{}.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { importPKCS8, SignJWT } from 'jose';

const APP_URL = 'https://procureflow-ai.codesentinel-app.workers.dev';
const D1_DB_NAME = 'procureflow-db';
const SKIP_REDEPLOY = process.argv.includes('--skip-redeploy');

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const envVars = parseEnvFile(path.resolve('.env'));
const devVars = parseEnvFile(path.resolve('.dev.vars'));

const firebaseApiKey = envVars.VITE_FIREBASE_API_KEY || '';
const firebaseProjectId = envVars.VITE_FIREBASE_PROJECT_ID || devVars.FIREBASE_PROJECT_ID || '';
const clientEmail = devVars.FIREBASE_CLIENT_EMAIL || '';
const privateKeyRaw = devVars.FIREBASE_PRIVATE_KEY || '';

const missing = [];
if (!firebaseApiKey || firebaseApiKey.startsWith('your-')) missing.push('VITE_FIREBASE_API_KEY (.env)');
if (!firebaseProjectId || firebaseProjectId.startsWith('your-')) missing.push('FIREBASE_PROJECT_ID (.dev.vars or .env)');
if (!clientEmail || clientEmail.includes('xxxxx')) missing.push('FIREBASE_CLIENT_EMAIL (.dev.vars)');
if (!privateKeyRaw || privateKeyRaw.includes('REPLACE_WITH_KEY')) missing.push('FIREBASE_PRIVATE_KEY (.dev.vars)');

if (missing.length > 0) {
  console.error('[MISSING] Required local environment variables not found:');
  for (const name of missing) {
    console.error(`  - ${name}`);
  }
  console.error('Add them to your local gitignored files and re-run: node scripts/verify-file-persistence.mjs');
  process.exit(2);
}

const targetUrl = APP_URL.replace(/\/$/, '');
const runId = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
const userAUid = `pf-persist-a-${runId}`;
const userBUid = `pf-persist-b-${runId}`;
const userAEmail = `persist-a-${runId}@example.invalid`;
const userBEmail = `persist-b-${runId}@example.invalid`;
const orgASlug = `pf-test-a-${runId}`.toLowerCase();
const orgBSlug = `pf-test-b-${runId}`.toLowerCase();

const steps = [];
function record(name, pass, detail = '') {
  steps.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

let cachedPrivateKey = null;
async function mintCustomToken(uid, email) {
  if (!cachedPrivateKey) {
    const pem = privateKeyRaw.replace(/\\n/g, '\n');
    cachedPrivateKey = await importPKCS8(pem, 'RS256');
  }
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    uid,
    claims: { email, email_verified: true },
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(cachedPrivateKey);
}

async function exchangeCustomTokenForIdToken(customToken) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    },
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firebase token exchange failed (${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  if (!data?.idToken) throw new Error('Firebase response missing idToken');
  return data.idToken;
}

async function deleteFirebaseUser(idToken) {
  if (!idToken) return false;
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  return res.ok;
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function safeSqlString(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

let idTokenA = null;
let idTokenB = null;
let orgAId = null;
let orgBId = null;
let fileId = null;
let expectedSha256 = null;
let fileBytes = null;

try {
  // 1. Mint & exchange tokens for User A and User B (kept strictly in memory)
  const customA = await mintCustomToken(userAUid, userAEmail);
  idTokenA = await exchangeCustomTokenForIdToken(customA);
  const customB = await mintCustomToken(userBUid, userBEmail);
  idTokenB = await exchangeCustomTokenForIdToken(customB);
  record('Create ephemeral Firebase users & ID tokens', true);

  // 2. Create two isolated test organizations
  const orgARes = await fetch(`${targetUrl}/api/auth/onboarding/org`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idTokenA}` },
    body: JSON.stringify({ name: `PF Persist Test A ${runId}`, slug: orgASlug }),
  });
  const orgAJson = await orgARes.json();
  if (!orgARes.ok || !orgAJson?.ok) throw new Error(`Create org A failed: ${orgARes.status} ${JSON.stringify(orgAJson)}`);
  orgAId = orgAJson.data.id;

  const orgBRes = await fetch(`${targetUrl}/api/auth/onboarding/org`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idTokenB}` },
    body: JSON.stringify({ name: `PF Persist Test B ${runId}`, slug: orgBSlug }),
  });
  const orgBJson = await orgBRes.json();
  if (!orgBRes.ok || !orgBJson?.ok) throw new Error(`Create org B failed: ${orgBRes.status} ${JSON.stringify(orgBJson)}`);
  orgBId = orgBJson.data.id;
  record('Create two isolated test organizations', true, `orgA=${orgASlug}, orgB=${orgBSlug}`);

  // 3. Upload a small text file as User A to live KV
  fileBytes = Buffer.from(`procureflow-kv-persistence-${runId}`, 'utf8');
  expectedSha256 = sha256Hex(fileBytes);
  const fd = new FormData();
  fd.append('file', new Blob([fileBytes], { type: 'text/plain' }), 'kv-persist-check.txt');
  fd.append('entityType', 'general');

  const upRes = await fetch(`${targetUrl}/api/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${idTokenA}`, 'X-Org-Id': orgAId },
    body: fd,
  });
  const upJson = await upRes.json();
  if (!upRes.ok || !upJson?.ok) throw new Error(`Upload failed: ${upRes.status} ${JSON.stringify(upJson)}`);
  fileId = upJson.data.id;
  const uploadBackendOk = upJson.data.backend === 'kv' && upJson.data.sha256 === expectedSha256;
  record(
    'Upload test file to live /api/files/upload',
    uploadBackendOk,
    `id=${fileId}, backend=${upJson.data.backend}, sha256Match=${upJson.data.sha256 === expectedSha256}`,
  );
  if (!uploadBackendOk) throw new Error('Uploaded file did not report backend=kv or sha256 mismatch');

  // 4. Verify unauthenticated download returns 401
  const unauthRes = await fetch(`${targetUrl}/api/files/${fileId}`);
  record('Unauthenticated download blocked (401)', unauthRes.status === 401, `status=${unauthRes.status}`);

  // 5. Verify cross-tenant download (User B in Org B) is denied
  const crossRes = await fetch(`${targetUrl}/api/files/${fileId}`, {
    headers: { Authorization: `Bearer ${idTokenB}`, 'X-Org-Id': orgBId },
  });
  const crossDenied = crossRes.status === 403 || crossRes.status === 404;
  record('Cross-organization download blocked', crossDenied, `status=${crossRes.status}`);

  // 6. Redeploy Worker
  if (SKIP_REDEPLOY) {
    record('Redeploy live Worker', true, 'skipped (--skip-redeploy)');
  } else {
    execSync('npx wrangler deploy', { stdio: 'inherit' });
    record('Redeploy live Worker', true, 'wrangler deploy succeeded');
  }

  // 7. Re-authenticate User A (fresh ID token) and verify file survived redeploy
  const freshCustomA = await mintCustomToken(userAUid, userAEmail);
  idTokenA = await exchangeCustomTokenForIdToken(freshCustomA);

  const dlRes = await fetch(`${targetUrl}/api/files/${fileId}`, {
    headers: { Authorization: `Bearer ${idTokenA}`, 'X-Org-Id': orgAId },
  });
  if (!dlRes.ok) {
    const errText = await dlRes.text().catch(() => '');
    throw new Error(`Post-redeploy download failed: ${dlRes.status} ${errText.slice(0, 160)}`);
  }
  const downloadedBuf = Buffer.from(await dlRes.arrayBuffer());
  const downloadedSha256 = sha256Hex(downloadedBuf);
  const persistOk =
    downloadedSha256 === expectedSha256 &&
    dlRes.headers.get('x-storage-backend') === 'kv' &&
    downloadedBuf.equals(fileBytes);
  record(
    'Post-redeploy download matches SHA-256 & bytes',
    persistOk,
    `status=${dlRes.status}, backend=${dlRes.headers.get('x-storage-backend')}, sha256Match=${downloadedSha256 === expectedSha256}`,
  );
} catch (err) {
  record('Unexpected test error', false, err instanceof Error ? err.message : String(err));
} finally {
  // Cleanup 1: Delete uploaded KV file via API
  if (fileId && idTokenA && orgAId) {
    try {
      const delRes = await fetch(`${targetUrl}/api/files/${fileId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idTokenA}`, 'X-Org-Id': orgAId },
      });
      record('Cleanup: delete test file from KV & D1', delRes.ok, `status=${delRes.status}`);
    } catch (e) {
      record('Cleanup: delete test file from KV & D1', false, e instanceof Error ? e.message : String(e));
    }
  }

  // Cleanup 2: Delete test organizations & test users from remote D1
  if (orgAId || orgBId) {
    const slugs = [orgASlug, orgBSlug].map(safeSqlString).join(',');
    const emails = [userAEmail, userBEmail].map(safeSqlString).join(',');
    const sql = `DELETE FROM organizations WHERE slug IN (${slugs}); DELETE FROM users WHERE email IN (${emails});`;
    try {
      execSync(`npx wrangler d1 execute ${D1_DB_NAME} --remote --command "${sql}"`, {
        stdio: 'pipe',
      });
      record('Cleanup: delete test orgs & users from remote D1', true);
    } catch (e) {
      record('Cleanup: delete test orgs & users from remote D1', false, e instanceof Error ? e.message : String(e));
    }
  }

  // Cleanup 3: Delete ephemeral users from Firebase Auth
  const delA = await deleteFirebaseUser(idTokenA).catch(() => false);
  const delB = await deleteFirebaseUser(idTokenB).catch(() => false);
  if (idTokenA || idTokenB) {
    record('Cleanup: delete test users from Firebase Auth', delA && delB, `userA=${delA}, userB=${delB}`);
  }
}

const failed = steps.filter((s) => !s.pass);
console.log(`\nSUMMARY: ${steps.length - failed.length}/${steps.length} steps passed, ${failed.length} failed.`);
process.exit(failed.length > 0 ? 1 : 0);
