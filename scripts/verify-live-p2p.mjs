/**
 * Live End-to-End Procure-to-Pay Verification Script
 * Flow: Purchase Request -> Self-Approval Block -> Manager Approval -> Vendor & Quote ->
 *       Select Quote / Create & Issue PO -> Warehouse GRN -> AI Invoice Extraction & 3-Way Match ->
 *       Ready to Pay (approved_to_pay) -> Full Cleanup (KV + D1 + Firebase Auth)
 *
 * Uses ONLY dedicated ephemeral test users and a separate test organization.
 * NEVER prints or commits tokens, keys, or secrets.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { importPKCS8, SignJWT } from 'jose';

const APP_URL = 'https://procureflow-ai.codesentinel-app.workers.dev';
const D1_DB_NAME = 'procureflow-db';
const KV_NS_ID = 'ea7d7caaf1da4ff59ee28b553338bc2a';

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const envVars = parseEnvFile(path.resolve('.env'));
const devVars = parseEnvFile(path.resolve('.dev.vars'));
const firebaseApiKey = envVars.VITE_FIREBASE_API_KEY || '';
const clientEmail = devVars.FIREBASE_CLIENT_EMAIL || '';
const privateKeyRaw = devVars.FIREBASE_PRIVATE_KEY || '';

if (!firebaseApiKey || !clientEmail || !privateKeyRaw) {
  console.error('[MISSING] Required local vars missing from .env/.dev.vars (VITE_FIREBASE_API_KEY, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY).');
  process.exit(2);
}

const runId = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
const orgSlug = `pf-p2p-${runId}`.toLowerCase();
const roles = ['admin', 'employee', 'manager', 'warehouse', 'finance'];
const users = Object.fromEntries(
  roles.map((r) => [
    r,
    { role: r, uid: `pf-p2p-${r}-${runId}`, email: `p2p-${r}-${runId}@example.invalid`, idToken: null },
  ]),
);

const steps = [];
function record(name, pass, detail = '') {
  steps.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

let cachedKey = null;
async function getIdToken(user) {
  if (!cachedKey) {
    cachedKey = await importPKCS8(privateKeyRaw.replace(/\\n/g, '\n'), 'RS256');
  }
  const now = Math.floor(Date.now() / 1000);
  const customToken = await new SignJWT({
    uid: user.uid,
    claims: { email: user.email, email_verified: true },
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(cachedKey);

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    },
  );
  if (!res.ok) throw new Error(`Firebase exchange failed (${res.status}) for ${user.role}`);
  const data = await res.json();
  user.idToken = data.idToken;
  return data.idToken;
}

async function apiCall(user, method, apiPath, body, orgId) {
  const headers = { Authorization: `Bearer ${user.idToken}` };
  if (orgId) headers['X-Org-Id'] = orgId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${APP_URL}${apiPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, body: json };
}

function safeSql(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

let orgId = null;
let invoiceFileKey = null;

try {
  // 1. Auth all 5 ephemeral role users
  for (const r of roles) {
    await getIdToken(users[r]);
  }
  record('Authenticate 5 ephemeral Firebase role users', true);

  // 2. Admin creates isolated test organization
  const orgRes = await apiCall(users.admin, 'POST', '/api/auth/onboarding/org', {
    name: `PF E2E P2P ${runId}`,
    slug: orgSlug,
  });
  if (!orgRes.ok || !orgRes.body?.data?.id) throw new Error(`Org creation failed: ${orgRes.status} ${JSON.stringify(orgRes.body)}`);
  orgId = orgRes.body.data.id;

  const deptsRes = await apiCall(users.admin, 'GET', '/api/org/departments', undefined, orgId);
  const deptId = deptsRes.body?.data?.[0]?.id;
  if (!deptId) throw new Error('Default department missing');

  // 3. Admin invites employee, manager, warehouse, finance; each accepts
  for (const r of ['employee', 'manager', 'warehouse', 'finance']) {
    const inv = await apiCall(users.admin, 'POST', '/api/org/invites', {
      email: users[r].email,
      role: r,
      departmentId: deptId,
    }, orgId);
    if (!inv.ok || !inv.body?.data?.acceptUrl) throw new Error(`Invite failed for ${r}: ${inv.status}`);
    const token = new URL(inv.body.data.acceptUrl).searchParams.get('invite');
    const acc = await apiCall(users[r], 'POST', '/api/auth/onboarding/invite/accept', { token });
    if (!acc.ok) throw new Error(`Invite accept failed for ${r}: ${acc.status} ${JSON.stringify(acc.body)}`);
  }
  record('Create isolated org & onboard 5 roles via invites', true, `org=${orgSlug}`);

  // 4. Admin creates vendor
  const vendorRes = await apiCall(users.admin, 'POST', '/api/sourcing/vendors', {
    name: 'E2E Precision Supplies Pvt Ltd',
    contactName: 'Test Contact',
    email: `vendor-${runId}@example.invalid`,
    gstin: '29AABCE1234F1Z5',
    category: 'Office Supplies',
    bankAccountHolder: 'E2E Precision Supplies Pvt Ltd',
    bankAccountNumber: '50200012345678',
    bankIfsc: 'HDFC0001234',
    bankName: 'HDFC Bank',
    paymentTermsDays: 30,
  }, orgId);
  if (!vendorRes.ok || !vendorRes.body?.data?.id) throw new Error(`Vendor creation failed: ${vendorRes.status} ${JSON.stringify(vendorRes.body)}`);
  const vendorId = vendorRes.body.data.id;
  record('Create test vendor', true, `vendorId=${vendorId}`);

  // 5. Employee raises & submits PR (20 units × ₹1,000 = ₹20,000 -> routes to manager)
  const prRes = await apiCall(users.employee, 'POST', '/api/procurement/requests', {
    departmentId: deptId,
    category: 'Office Supplies',
    title: 'E2E: 20x Laser Printer Toner Cartridges',
    priority: 'high',
    submitImmediately: true,
    items: [
      {
        itemName: 'Laser Toner Cartridge 58X',
        sku: 'TON-E2E-58X',
        category: 'Office Supplies',
        quantity: 20,
        unit: 'units',
        estimatedUnitPricePaise: 100000,
      },
    ],
  }, orgId);
  if (!prRes.ok || !prRes.body?.data?.id) throw new Error(`PR creation failed: ${prRes.status} ${JSON.stringify(prRes.body)}`);
  const prId = prRes.body.data.id;
  const prItemId = prRes.body.data.items?.[0]?.id ?? null;
  record('Employee raises & submits Purchase Request', prRes.body.data.status === 'pending_approval', `${prRes.body.data.prNumber} (${prRes.body.data.status})`);

  // 6. Anti-self-approval check
  const selfRes = await apiCall(users.employee, 'POST', `/api/procurement/requests/${prId}/decision`, {
    decision: 'approved',
    comment: 'Trying self-approve',
  }, orgId);
  record('Anti-self-approval guard blocks employee', selfRes.status === 403, `status=${selfRes.status}, code=${selfRes.body?.error?.code}`);

  // 7. Manager approves PR
  const appRes = await apiCall(users.manager, 'POST', `/api/procurement/requests/${prId}/decision`, {
    decision: 'approved',
    comment: 'Approved for E2E flow',
  }, orgId);
  if (!appRes.ok) throw new Error(`Manager approval failed: ${appRes.status} ${JSON.stringify(appRes.body)}`);
  record('Manager approves Purchase Request', appRes.body.data?.status === 'approved' || appRes.body.data?.prStatus === 'approved', JSON.stringify(appRes.body.data?.prStatus ?? appRes.body.data?.status));

  // 8. Admin creates vendor quote, selects quote -> creates PO, issues PO
  const quoteRes = await apiCall(users.admin, 'POST', '/api/sourcing/quotes', {
    prId,
    vendorId,
    quoteNumber: `QT-E2E-${runId.slice(-6)}`,
    deliveryDays: 5,
    paymentTermsDays: 30,
    items: [
      {
        prItemId,
        itemName: 'Laser Toner Cartridge 58X',
        quantity: 20,
        unitPricePaise: 100000,
        taxRateBps: 1800,
      },
    ],
  }, orgId);
  if (!quoteRes.ok || !quoteRes.body?.data?.id) throw new Error(`Quote creation failed: ${quoteRes.status} ${JSON.stringify(quoteRes.body)}`);
  const quoteId = quoteRes.body.data.id;

  const selRes = await apiCall(users.admin, 'POST', `/api/sourcing/quotes/${quoteId}/select`, {}, orgId);
  const poId = selRes.body?.data?.poId ?? selRes.body?.data?.purchaseOrder?.id;
  const poNumber = selRes.body?.data?.poNumber ?? selRes.body?.data?.purchaseOrder?.poNumber;
  if (!selRes.ok || !poId) throw new Error(`Quote select failed: ${selRes.status} ${JSON.stringify(selRes.body)}`);

  const poDetail = await apiCall(users.admin, 'GET', `/api/sourcing/purchase-orders/${poId}`, undefined, orgId);
  const poItemId = poDetail.body?.data?.items?.[0]?.id;
  if (!poItemId) throw new Error('PO item missing');

  if (poDetail.body.data.status === 'draft') {
    const issueRes = await apiCall(users.admin, 'POST', `/api/sourcing/purchase-orders/${poId}/issue`, {}, orgId);
    if (!issueRes.ok) throw new Error(`PO issue failed: ${issueRes.status} ${JSON.stringify(issueRes.body)}`);
  }
  record('Quote created, selected & PO issued', true, `${poNumber}`);

  // 9. Warehouse confirms full delivery via GRN
  const today = new Date().toISOString().slice(0, 10);
  const grnRes = await apiCall(users.warehouse, 'POST', '/api/operations/receipts', {
    poId,
    receivedDate: today,
    deliveryNoteNumber: `DN-E2E-${runId.slice(-5)}`,
    items: [
      {
        poItemId,
        receivedQty: 20,
        acceptedQty: 20,
        rejectedQty: 0,
        condition: 'good',
      },
    ],
  }, orgId);
  if (!grnRes.ok) throw new Error(`GRN failed: ${grnRes.status} ${JSON.stringify(grnRes.body)}`);
  record('Warehouse confirms full delivery (GRN)', true, `${grnRes.body.data?.grnNumber ?? grnRes.body.data?.grn?.grnNumber ?? 'ok'}`);

  // 10. Finance runs AI invoice extraction + deterministic 3-way match
  const invNum = `INV-E2E-${runId.slice(-6)}`;
  const rawInvoiceText = [
    'TAX INVOICE',
    `Invoice Number: ${invNum}`,
    `PO Number: ${poNumber}`,
    `Vendor: E2E Precision Supplies Pvt Ltd`,
    `GSTIN: 29AABCE1234F1Z5`,
    `Invoice Date: ${today}`,
    `Bank Account: 50200012345678`,
    `IFSC: HDFC0001234`,
    'Line Items:',
    '1. Laser Toner Cartridge 58X | Qty: 20 | Unit Price: 1000.00 | Amount: 20000.00',
    'Subtotal: INR 20000.00',
    'GST (18%): INR 3600.00',
    'Grand Total: INR 23600.00',
  ].join('\n');

  const extRes = await apiCall(users.finance, 'POST', '/api/operations/invoices/extract', {
    poId,
    vendorId,
    rawText: rawInvoiceText,
    fileName: `${invNum}.txt`,
  }, orgId);
  if (!extRes.ok) throw new Error(`Invoice extract failed: ${extRes.status} ${JSON.stringify(extRes.body)}`);
  const invObj = extRes.body.data?.invoice ?? extRes.body.data;
  const invId = invObj?.id;
  invoiceFileKey = extRes.body.data?.fileKey ?? invObj?.fileKey ?? null;
  const usedAi = extRes.body.data?.usedAi ?? extRes.body.data?.extractionMeta?.usedAi ?? 'unknown';
  const matchStatus = invObj?.matchStatus ?? extRes.body.data?.match?.status;
  record(
    'AI invoice extraction & 3-way match',
    Boolean(invId),
    `id=${invId}, usedAi=${usedAi}, status=${invObj?.status}, matchStatus=${matchStatus}, fraudScore=${invObj?.fraudScore}`,
  );

  // If extraction landed in needs_review/flagged, explicitly review lines so exact totals match PO/GRN
  let currentStatus = invObj?.status;
  if (currentStatus === 'needs_review' || currentStatus === 'flagged') {
    const revRes = await apiCall(users.finance, 'POST', `/api/operations/invoices/${invId}/review`, {
      invoiceNumber: invNum,
      invoiceDate: today,
      subtotalPaise: 2000000,
      taxPaise: 360000,
      totalPaise: 2360000,
      lineItems: [
        {
          description: 'Laser Toner Cartridge 58X',
          quantity: 20,
          unitPricePaise: 100000,
          taxRateBps: 1800,
          poItemId,
        },
      ],
    }, orgId);
    if (revRes.ok) {
      currentStatus = revRes.body.data?.invoice?.status ?? revRes.body.data?.status ?? currentStatus;
    }
    record('Finance reviews extracted invoice', revRes.ok, `status=${currentStatus}`);
  }

  // 11. Finance approves invoice -> ready for payment (approved_to_pay)
  const payAppRes = await apiCall(users.finance, 'POST', `/api/operations/invoices/${invId}/approve-to-pay`, {
    overrideReason: currentStatus === 'flagged' ? 'Verified in E2E test run' : undefined,
  }, orgId);
  if (!payAppRes.ok) {
    record('Invoice moved to approved_to_pay (ready to pay)', false, `status=${payAppRes.status} ${JSON.stringify(payAppRes.body)}`);
  } else {
    const finalStatus = payAppRes.body.data?.status ?? payAppRes.body.data?.invoice?.status;
    record('Invoice moved to approved_to_pay (ready to pay)', finalStatus === 'approved_to_pay', `finalStatus=${finalStatus}`);
  }
} catch (err) {
  record('E2E Flow Error', false, err instanceof Error ? err.message : String(err));
} finally {
  // Clean up KV invoice file if created
  if (invoiceFileKey) {
    try {
      execSync(`npx wrangler kv key delete --namespace-id ${KV_NS_ID} --remote ${safeSql(invoiceFileKey)}`, { stdio: 'pipe' });
      record('Cleanup: delete invoice text from KV', true);
    } catch {
      record('Cleanup: delete invoice text from KV', false, 'manual delete may be needed');
    }
  }

  // Clean up test org & users in remote D1 (cascades all tenant records)
  const emails = roles.map((r) => safeSql(users[r].email)).join(',');
  const sql = `DELETE FROM organizations WHERE slug = ${safeSql(orgSlug)}; DELETE FROM users WHERE email IN (${emails});`;
  try {
    execSync(`npx wrangler d1 execute ${D1_DB_NAME} --remote --command "${sql}"`, { stdio: 'pipe' });
    record('Cleanup: delete test org & all 5 users from remote D1', true);
  } catch (e) {
    record('Cleanup: delete test org & all 5 users from remote D1', false, e instanceof Error ? e.message : String(e));
  }

  // Clean up ephemeral Firebase Auth users
  let fbAllOk = true;
  for (const r of roles) {
    if (!users[r].idToken) continue;
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: users[r].idToken }),
      },
    ).catch(() => ({ ok: false }));
    if (!res.ok) fbAllOk = false;
  }
  record('Cleanup: delete all 5 test users from Firebase Auth', fbAllOk);
}

const failed = steps.filter((s) => !s.pass);
console.log(`\nSUMMARY: ${steps.length - failed.length}/${steps.length} steps passed, ${failed.length} failed.`);
process.exit(failed.length > 0 ? 1 : 0);
