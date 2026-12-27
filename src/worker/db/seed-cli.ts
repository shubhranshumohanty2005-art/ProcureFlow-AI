import fs from 'node:fs';
import path from 'node:path';

/**
 * Deterministic SQL seed generator for ProcureFlow AI.
 * LOCAL DEVELOPMENT & TESTS ONLY — NEVER execute generated SQL against remote/production D1.
 * All money values are stored as INTEGER paise (1 INR = 100 paise).
 * Run: npx tsx src/worker/db/seed-cli.ts [output-path]
 */

if (
  process.argv.some((arg) => arg.includes('--remote')) ||
  process.env.ENVIRONMENT === 'production' ||
  process.env.NODE_ENV === 'production'
) {
  console.error('[ABORT] seed-cli.ts is for local development/tests only.');
  process.exit(1);
}

function esc(val: string | number | boolean | null | undefined): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (typeof val === 'number') return String(val);
  return `'${val.replace(/'/g, "''")}'`;
}

function ins(table: string, row: Record<string, string | number | boolean | null | undefined>): string {
  const cols = Object.keys(row).join(', ');
  const vals = Object.values(row).map(esc).join(', ');
  return `INSERT OR IGNORE INTO ${table} (${cols}) VALUES (${vals});`;
}

const INR = (rupees: number) => Math.round(rupees * 100);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400 * 1000).toISOString();
const daysFromNow = (n: number) => new Date(Date.now() + n * 86400 * 1000).toISOString();
const dateOnly = (iso: string) => iso.slice(0, 10);

const lines: string[] = [
  '-- ProcureFlow AI Deterministic Demo Seed (INR stored as integer paise)',
  'PRAGMA foreign_keys = OFF;',
];

const org1 = 'org_acme_india';
const org2 = 'org_nimbus_retail';
const now = daysAgo(0);

// Organizations
lines.push(
  ins('organizations', {
    id: org1,
    name: 'Acme India Pvt Ltd',
    slug: 'acme-india',
    currency: 'INR',
    gstin: '29AABCA1234F1Z5',
    address: 'Indiranagar 100 Feet Road, Bengaluru, KA 560038',
    settings_json: JSON.stringify({ fiscalYear: 'FY26-27', autoEscalateHours: 24 }),
    plan: 'free',
    created_at: daysAgo(180),
    updated_at: now,
  }),
  ins('organizations', {
    id: org2,
    name: 'Nimbus Retail LLP',
    slug: 'nimbus-retail',
    currency: 'INR',
    gstin: '27AADCN9876M1Z2',
    address: 'Lower Parel, Mumbai, MH 400013',
    settings_json: JSON.stringify({ fiscalYear: 'FY26-27' }),
    plan: 'free',
    created_at: daysAgo(90),
    updated_at: now,
  }),
);

// Users (all 6 roles in Acme India)
const users = [
  { id: 'usr_admin', email: 'admin@acme.in', name: 'Ananya Rao', role: 'admin', dept: 'dept_ops' },
  { id: 'usr_manager', email: 'manager@acme.in', name: 'Vikram Mehta', role: 'manager', dept: 'dept_eng' },
  { id: 'usr_finance', email: 'finance@acme.in', name: 'Priya Sharma', role: 'finance', dept: 'dept_fin' },
  { id: 'usr_warehouse', email: 'warehouse@acme.in', name: 'Karthik Nair', role: 'warehouse', dept: 'dept_ops' },
  { id: 'usr_employee', email: 'employee@acme.in', name: 'Rohan Verma', role: 'employee', dept: 'dept_eng' },
  { id: 'usr_vendor', email: 'vendor@techcore.in', name: 'Deepak Joshi', role: 'vendor', dept: null, vendorId: 'vnd_techcore' },
  { id: 'usr_nimbus_admin', email: 'ops@nimbus.in', name: 'Meera Iyer', role: 'admin', dept: 'dept_nimbus_ops', org: org2 },
];

for (const u of users) {
  lines.push(
    ins('users', {
      id: u.id,
      email: u.email,
      email_verified: true,
      name: u.name,
      phone: '+91 98765 00000',
      created_at: daysAgo(150),
      updated_at: now,
    }),
  );
}

// Departments
const depts = [
  { id: 'dept_eng', org_id: org1, name: 'Engineering', code: 'ENG', head_user_id: 'usr_manager' },
  { id: 'dept_ops', org_id: org1, name: 'Operations', code: 'OPS', head_user_id: 'usr_admin' },
  { id: 'dept_mkt', org_id: org1, name: 'Marketing', code: 'MKT', head_user_id: 'usr_manager' },
  { id: 'dept_fin', org_id: org1, name: 'Finance', code: 'FIN', head_user_id: 'usr_finance' },
  { id: 'dept_fac', org_id: org1, name: 'Facilities', code: 'FAC', head_user_id: 'usr_warehouse' },
  { id: 'dept_nimbus_ops', org_id: org2, name: 'Store Operations', code: 'OPS', head_user_id: 'usr_nimbus_admin' },
];

for (const d of depts) {
  lines.push(ins('departments', { ...d, created_at: daysAgo(180) }));
}

// Memberships
for (const u of users) {
  lines.push(
    ins('org_memberships', {
      id: `mem_${u.id}`,
      org_id: u.org ?? org1,
      user_id: u.id,
      role: u.role,
      department_id: u.dept,
      vendor_id: u.vendorId ?? null,
      status: 'active',
      created_at: daysAgo(150),
    }),
  );
}

// Budgets (quarterly in integer paise)
const budgets = [
  { id: 'bud_eng', dept: 'dept_eng', allocated: 2500000, committed: 420000, spent: 1680000 },
  { id: 'bud_ops', dept: 'dept_ops', allocated: 1800000, committed: 265000, spent: 1120000 },
  { id: 'bud_mkt', dept: 'dept_mkt', allocated: 1200000, committed: 180000, spent: 990000 },
  { id: 'bud_fin', dept: 'dept_fin', allocated: 800000, committed: 90000, spent: 410000 },
  { id: 'bud_fac', dept: 'dept_fac', allocated: 1000000, committed: 145000, spent: 615000 },
];

for (const b of budgets) {
  lines.push(
    ins('budgets', {
      id: b.id,
      org_id: org1,
      department_id: b.dept,
      fiscal_year: 'FY26-27',
      period: 'quarterly',
      period_key: 'FY26-Q3',
      allocated_paise: INR(b.allocated),
      committed_paise: INR(b.committed),
      spent_paise: INR(b.spent),
      alert_threshold_pct: 80,
      updated_at: now,
    }),
  );
}

// Approval Rules
const rules = [
  { id: 'rul_1', name: 'Standard Manager Approval (≤ ₹50K)', min: 0, max: 50000, role: 'manager', user: 'usr_manager', prio: 10, hrs: 24 },
  { id: 'rul_2', name: 'Department + Finance (₹50K – ₹2L)', min: 50000, max: 200000, role: 'finance', user: 'usr_finance', prio: 20, hrs: 18 },
  { id: 'rul_3', name: 'Executive Admin Sign-off (> ₹2L)', min: 200000, max: null, role: 'admin', user: 'usr_admin', prio: 30, hrs: 12 },
  { id: 'rul_4', name: 'IT Hardware Security Review', min: 100000, max: null, role: 'admin', user: 'usr_admin', prio: 40, hrs: 24, cat: 'IT Hardware' },
];
for (const r of rules) {
  lines.push(
    ins('approval_rules', {
      id: r.id,
      org_id: org1,
      name: r.name,
      category: r.cat ?? null,
      min_amount_paise: INR(r.min),
      max_amount_paise: r.max === null ? null : INR(r.max),
      approver_role: r.role,
      specific_user_id: r.user,
      auto_escalate_hours: r.hrs,
      priority: r.prio,
      is_active: true,
      created_at: daysAgo(120),
    }),
  );
}

// Vendors (including one with bank change fraud alert & varied risk profiles)
const vendors = [
  {
    id: 'vnd_techcore', code: 'VND-001', name: 'TechCore Solutions India', contact: 'Deepak Joshi', email: 'vendor@techcore.in',
    gstin: '29AABCT1122K1Z9', cat: 'IT Hardware', bank: '50200048192011', ifsc: 'HDFC0001234', bankName: 'HDFC Bank',
    terms: 30, disc: 2.0, earlyDays: 10, q: 94, d: 91, p: 86, risk: 14, riskLevel: 'low', onTime: 96.5, err: 1.2, lead: 5,
    bankChanged: null, portal: 'usr_vendor',
  },
  {
    id: 'vnd_cloudscale', code: 'VND-002', name: 'CloudScale Systems', contact: 'Sanya Kapoor', email: 'billing@cloudscale.in',
    gstin: '27AADCC3344L1Z4', cat: 'Cloud & SaaS', bank: '004205009912', ifsc: 'ICIC0000042', bankName: 'ICICI Bank',
    terms: 30, disc: 1.5, earlyDays: 10, q: 96, d: 98, p: 80, risk: 8, riskLevel: 'low', onTime: 99.2, err: 0.5, lead: 1,
    bankChanged: null, portal: null,
  },
  {
    id: 'vnd_bharatlog', code: 'VND-003', name: 'Bharat Freight & Logistics', contact: 'Ramesh Kulkarni', email: 'accounts@bharatfreight.in',
    gstin: '27AAACB5566P1Z1', cat: 'Logistics', bank: '91802004567890', ifsc: 'UTIB0000512', bankName: 'Axis Bank',
    terms: 45, disc: 2.5, earlyDays: 15, q: 74, d: 62, p: 88, risk: 68, riskLevel: 'high', onTime: 69.0, err: 9.4, lead: 11,
    bankChanged: daysAgo(3), portal: null,
  },
  {
    id: 'vnd_officesphere', code: 'VND-004', name: 'OfficeSphere Supplies', contact: 'Neha Gupta', email: 'sales@officesphere.in',
    gstin: '07AABCO7788R1Z7', cat: 'Office Supplies', bank: '32198765432', ifsc: 'SBIN0004321', bankName: 'State Bank of India',
    terms: 30, disc: 1.0, earlyDays: 7, q: 88, d: 89, p: 92, risk: 19, riskLevel: 'low', onTime: 93.0, err: 2.1, lead: 4,
    bankChanged: null, portal: null,
  },
  {
    id: 'vnd_apexfac', code: 'VND-005', name: 'Apex Facility Works', contact: 'Suresh Menon', email: 'ops@apexfacility.in',
    gstin: '29AABFA9900T1Z3', cat: 'Facilities', bank: '601234567890', ifsc: 'KKBK0000812', bankName: 'Kotak Mahindra Bank',
    terms: 30, disc: 0, earlyDays: 0, q: 81, d: 76, p: 79, risk: 42, riskLevel: 'medium', onTime: 82.5, err: 5.5, lead: 8,
    bankChanged: null, portal: null,
  },
  {
    id: 'vnd_vanguard', code: 'VND-006', name: 'Vanguard Digital Studio', contact: 'Tanvi Deshmukh', email: 'finance@vanguardstudio.in',
    gstin: '27AAACV1122N1Z8', cat: 'Marketing', bank: '110045678901', ifsc: 'IDFB0040101', bankName: 'IDFC FIRST Bank',
    terms: 30, disc: 2.0, earlyDays: 10, q: 90, d: 84, p: 74, risk: 24, riskLevel: 'low', onTime: 88.0, err: 2.8, lead: 7,
    bankChanged: null, portal: null,
  },
];

for (const v of vendors) {
  lines.push(
    ins('vendors', {
      id: v.id,
      org_id: org1,
      code: v.code,
      name: v.name,
      contact_name: v.contact,
      email: v.email,
      phone: '+91 98200 11223',
      gstin: v.gstin,
      pan: v.gstin.slice(2, 12),
      category: v.cat,
      address: 'Bengaluru / Mumbai, India',
      bank_account_holder: v.name,
      bank_account_number: v.bank,
      bank_ifsc: v.ifsc,
      bank_name: v.bankName,
      bank_verified: v.bankChanged === null,
      bank_changed_at: v.bankChanged,
      payment_terms_days: v.terms,
      early_pay_discount_pct: v.disc,
      early_pay_days: v.earlyDays,
      quality_score: v.q,
      delivery_score: v.d,
      price_score: v.p,
      risk_score: v.risk,
      risk_level: v.riskLevel,
      on_time_rate_pct: v.onTime,
      invoice_error_rate_pct: v.err,
      avg_lead_days: v.lead,
      status: 'active',
      portal_user_id: v.portal,
      created_at: daysAgo(140),
      updated_at: now,
    }),
  );
}

lines.push(
  ins('vendor_bank_changes', {
    id: 'vbc_1',
    org_id: org1,
    vendor_id: 'vnd_bharatlog',
    old_account_masked: '******3312',
    new_account_masked: '******7890',
    new_ifsc: 'UTIB0000512',
    changed_by: 'usr_vendor',
    flagged_fraud: true,
    status: 'pending',
    created_at: daysAgo(3),
  }),
);

// Contracts (2 expiring within 30 days)
const contracts = [
  { id: 'cnt_1', vendor: 'vnd_cloudscale', title: 'Annual Cloud Infrastructure MSA', num: 'MSA-2026-011', cat: 'Cloud & SaaS', start: daysAgo(345), end: daysFromNow(20), val: 1800000, status: 'expiring', auto: true },
  { id: 'cnt_2', vendor: 'vnd_techcore', title: 'Enterprise Hardware Supply Agreement', num: 'HW-2026-004', cat: 'IT Hardware', start: daysAgo(200), end: daysFromNow(165), val: 3500000, status: 'active', auto: false },
  { id: 'cnt_3', vendor: 'vnd_bharatlog', title: 'Regional Freight Rate Card', num: 'LOG-2025-088', cat: 'Logistics', start: daysAgo(355), end: daysFromNow(10), val: 950000, status: 'expiring', auto: false },
  { id: 'cnt_4', vendor: 'vnd_officesphere', title: 'Office Consumables Annual Contract', num: 'OFF-2026-019', cat: 'Office Supplies', start: daysAgo(110), end: daysFromNow(255), val: 480000, status: 'active', auto: true },
  { id: 'cnt_5', vendor: 'vnd_apexfac', title: 'HVAC & Facilities Maintenance SLA', num: 'FAC-2026-007', cat: 'Facilities', start: daysAgo(90), end: daysFromNow(275), val: 720000, status: 'active', auto: true },
];
for (const c of contracts) {
  lines.push(
    ins('contracts', {
      id: c.id,
      org_id: org1,
      vendor_id: c.vendor,
      title: c.title,
      contract_number: c.num,
      category: c.cat,
      status: c.status,
      start_date: dateOnly(c.start),
      end_date: dateOnly(c.end),
      renewal_date: dateOnly(c.end),
      notice_period_days: 30,
      value_paise: INR(c.val),
      auto_renew: c.auto,
      ai_confidence: 0.91,
      created_at: c.start,
      updated_at: now,
    }),
  );
}

// Inventory Items (2 low stock, 1 spare stock in another team)
const invItems = [
  { id: 'inv_item_1', sku: 'LAP-MBP-14', name: 'MacBook Pro 14" M4 (16GB/512GB)', cat: 'IT Hardware', unit: 'units', stock: 3, reorder: 5, qty: 6, cost: 165000, dept: 'dept_eng', loc: 'BLR-HQ-A1', vendor: 'vnd_techcore', spare: false },
  { id: 'inv_item_2', sku: 'MON-DEL-27', name: 'Dell UltraSharp 27" 4K Monitor', cat: 'IT Hardware', unit: 'units', stock: 12, reorder: 4, qty: 5, cost: 42000, dept: 'dept_mkt', loc: 'BLR-HQ-M2', vendor: 'vnd_techcore', spare: true },
  { id: 'inv_item_3', sku: 'TON-HP-58X', name: 'HP LaserJet 58X Toner Cartridge', cat: 'Office Supplies', unit: 'units', stock: 4, reorder: 10, qty: 20, cost: 6800, dept: 'dept_ops', loc: 'BLR-WH-B3', vendor: 'vnd_officesphere', spare: false },
  { id: 'inv_item_4', sku: 'CHR-ERG-01', name: 'Ergonomic Mesh Office Chair', cat: 'Facilities', unit: 'units', stock: 14, reorder: 5, qty: 10, cost: 14500, dept: 'dept_fac', loc: 'BLR-WH-C1', vendor: 'vnd_apexfac', spare: true },
  { id: 'inv_item_5', sku: 'PAP-A4-75G', name: 'A4 Copier Paper (500 sheets ream)', cat: 'Office Supplies', unit: 'reams', stock: 85, reorder: 40, qty: 100, cost: 280, dept: 'dept_ops', loc: 'BLR-WH-B1', vendor: 'vnd_officesphere', spare: false },
  { id: 'inv_item_6', sku: 'BOX-COR-M', name: 'Corrugated Shipping Box (Medium)', cat: 'Logistics', unit: 'boxes', stock: 60, reorder: 150, qty: 500, cost: 45, dept: 'dept_ops', loc: 'BLR-WH-D2', vendor: 'vnd_bharatlog', spare: false },
];
for (const i of invItems) {
  lines.push(
    ins('inventory_items', {
      id: i.id,
      org_id: org1,
      sku: i.sku,
      name: i.name,
      category: i.cat,
      unit: i.unit,
      current_stock: i.stock,
      reorder_point: i.reorder,
      reorder_qty: i.qty,
      unit_cost_paise: INR(i.cost),
      department_id: i.dept,
      warehouse_location: i.loc,
      preferred_vendor_id: i.vendor,
      spare_stock_flag: i.spare,
      last_restocked_at: daysAgo(25),
      updated_at: now,
    }),
  );
}

// Purchase Requests
const prs = [
  { id: 'pr_101', num: 'PR-2026-0101', req: 'usr_employee', dept: 'dept_eng', cat: 'IT Hardware', title: '4× MacBook Pro for new engineering hires', total: 660000, status: 'pending_approval', prio: 'high', source: 'web', approver: 'usr_admin', sub: daysAgo(2) },
  { id: 'pr_102', num: 'PR-2026-0102', req: 'usr_employee', dept: 'dept_eng', cat: 'IT Hardware', title: '3× Dell 27" 4K Monitors', total: 126000, status: 'pending_approval', prio: 'medium', source: 'voice', approver: 'usr_manager', sub: daysAgo(1) },
  { id: 'pr_103', num: 'PR-2026-0103', req: 'usr_warehouse', dept: 'dept_ops', cat: 'Office Supplies', title: 'Reorder: HP LaserJet 58X Toners (20 units)', total: 136000, status: 'approved', prio: 'high', source: 'reorder_alert', approver: 'usr_finance', sub: daysAgo(6), app: daysAgo(5) },
  { id: 'pr_104', num: 'PR-2026-0104', req: 'usr_employee', dept: 'dept_mkt', cat: 'Marketing', title: 'Q4 Product Launch Booth & Print Kit', total: 285000, status: 'rfq_sent', prio: 'medium', source: 'web', approver: 'usr_admin', sub: daysAgo(9), app: daysAgo(8) },
  { id: 'pr_105', num: 'PR-2026-0105', req: 'usr_employee', dept: 'dept_eng', cat: 'Cloud & SaaS', title: 'Annual Observability Seat Expansion', total: 420000, status: 'ordered', prio: 'medium', source: 'web', approver: 'usr_admin', sub: daysAgo(18), app: daysAgo(16) },
  { id: 'pr_106', num: 'PR-2026-0106', req: 'usr_warehouse', dept: 'dept_ops', cat: 'Logistics', title: '500× Medium Corrugated Shipping Boxes', total: 22500, status: 'draft', prio: 'low', source: 'text', approver: null, sub: null },
];
for (const p of prs) {
  lines.push(
    ins('purchase_requests', {
      id: p.id,
      org_id: org1,
      pr_number: p.num,
      requester_id: p.req,
      department_id: p.dept,
      category: p.cat,
      title: p.title,
      description: `Business procurement request: ${p.title}`,
      justification: 'Required for planned Q3/Q4 deliverables and team operations.',
      priority: p.prio,
      estimated_total_paise: INR(p.total),
      needed_by_date: dateOnly(daysFromNow(14)),
      status: p.status,
      source: p.source,
      duplicate_warning_json: p.id === 'pr_102' ? JSON.stringify({ hasDuplicate: true, spareStock: [{ sku: 'MON-DEL-27', name: 'Dell UltraSharp 27" 4K Monitor', department: 'Marketing', currentStock: 12 }] }) : null,
      current_approver_id: p.approver,
      submitted_at: p.sub,
      approved_at: p.app ?? null,
      created_at: daysAgo(10),
      updated_at: now,
    }),
  );
}

lines.push(
  ins('purchase_request_items', { id: 'pri_1', pr_id: 'pr_101', item_name: 'MacBook Pro 14" M4 (16GB/512GB)', sku: 'LAP-MBP-14', category: 'IT Hardware', quantity: 4, unit: 'units', estimated_unit_price_paise: INR(165000), estimated_total_paise: INR(660000), inventory_item_id: 'inv_item_1' }),
  ins('purchase_request_items', { id: 'pri_2', pr_id: 'pr_102', item_name: 'Dell UltraSharp 27" 4K Monitor', sku: 'MON-DEL-27', category: 'IT Hardware', quantity: 3, unit: 'units', estimated_unit_price_paise: INR(42000), estimated_total_paise: INR(126000), inventory_item_id: 'inv_item_2' }),
  ins('purchase_request_items', { id: 'pri_3', pr_id: 'pr_103', item_name: 'HP LaserJet 58X Toner Cartridge', sku: 'TON-HP-58X', category: 'Office Supplies', quantity: 20, unit: 'units', estimated_unit_price_paise: INR(6800), estimated_total_paise: INR(136000), inventory_item_id: 'inv_item_3' }),
  ins('purchase_request_items', { id: 'pri_4', pr_id: 'pr_104', item_name: 'Event Booth & Collateral Package', category: 'Marketing', quantity: 1, unit: 'lot', estimated_unit_price_paise: INR(285000), estimated_total_paise: INR(285000) }),
  ins('purchase_request_items', { id: 'pri_5', pr_id: 'pr_105', item_name: 'APM & Log Analytics Annual Seats', category: 'Cloud & SaaS', quantity: 25, unit: 'seats', estimated_unit_price_paise: INR(16800), estimated_total_paise: INR(420000) }),
  ins('purchase_request_items', { id: 'pri_6', pr_id: 'pr_106', item_name: 'Corrugated Shipping Box (Medium)', sku: 'BOX-COR-M', category: 'Logistics', quantity: 500, unit: 'boxes', estimated_unit_price_paise: INR(45), estimated_total_paise: INR(22500), inventory_item_id: 'inv_item_6' }),
);

// Approval steps
lines.push(
  ins('approval_steps', { id: 'aps_1', org_id: org1, entity_type: 'purchase_request', entity_id: 'pr_101', step_order: 1, approver_id: 'usr_manager', approver_role: 'manager', status: 'approved', decision_at: daysAgo(1), comment: 'Confirmed hiring headcount.', channel: 'web', created_at: daysAgo(2) }),
  ins('approval_steps', { id: 'aps_2', org_id: org1, entity_type: 'purchase_request', entity_id: 'pr_101', step_order: 2, approver_id: 'usr_admin', approver_role: 'admin', status: 'pending', channel: 'email', created_at: daysAgo(1) }),
  ins('approval_steps', { id: 'aps_3', org_id: org1, entity_type: 'purchase_request', entity_id: 'pr_102', step_order: 1, approver_id: 'usr_manager', approver_role: 'manager', status: 'pending', channel: 'web', created_at: daysAgo(1) }),
  ins('approval_steps', { id: 'aps_4', org_id: org1, entity_type: 'purchase_request', entity_id: 'pr_103', step_order: 1, approver_id: 'usr_finance', approver_role: 'finance', status: 'approved', decision_at: daysAgo(5), comment: 'Within Q3 Ops budget.', channel: 'telegram', created_at: daysAgo(6) }),
);

// Vendor Quotes (with recommendation & price anomaly)
lines.push(
  ins('vendor_quotes', {
    id: 'qt_1', org_id: org1, pr_id: 'pr_103', vendor_id: 'vnd_officesphere', quote_number: 'QT-OS-901', status: 'submitted',
    subtotal_paise: INR(128000), tax_paise: INR(23040), total_paise: INR(151040), delivery_days: 4, payment_terms_days: 30,
    is_recommended: true, recommendation_score: 91.5, recommendation_reason: 'Lowest total landed cost (-5.9% vs avg), 93% on-time delivery, 4-day lead time.',
    price_anomaly_score: 0.05, submitted_at: daysAgo(4), created_at: daysAgo(4),
  }),
  ins('vendor_quotes', {
    id: 'qt_2', org_id: org1, pr_id: 'pr_103', vendor_id: 'vnd_techcore', quote_number: 'QT-TC-412', status: 'submitted',
    subtotal_paise: INR(168000), tax_paise: INR(30240), total_paise: INR(198240), delivery_days: 6, payment_terms_days: 30,
    is_recommended: false, recommendation_score: 68.0, recommendation_reason: 'Strong quality score (94), but 31% above competing quote.',
    price_anomaly_score: 0.82, price_anomaly_reason: 'Quoted unit price ₹8,400 is 23.5% above historical median ₹6,800.',
    submitted_at: daysAgo(4), created_at: daysAgo(4),
  }),
  ins('vendor_quotes', {
    id: 'qt_3', org_id: org1, pr_id: 'pr_104', vendor_id: 'vnd_vanguard', quote_number: 'QT-VG-204', status: 'submitted',
    subtotal_paise: INR(275000), tax_paise: INR(49500), total_paise: INR(324500), delivery_days: 10, payment_terms_days: 30,
    is_recommended: true, recommendation_score: 86.2, recommendation_reason: 'High creative quality score (90) and proven delivery record.',
    price_anomaly_score: 0.12, submitted_at: daysAgo(6), created_at: daysAgo(6),
  }),
);

// Negotiation Draft
lines.push(
  ins('negotiation_drafts', {
    id: 'neg_1', org_id: org1, quote_id: 'qt_2', vendor_id: 'vnd_techcore', created_by: 'usr_admin',
    tone: 'collaborative', target_price_paise: INR(134000), current_price_paise: INR(168000),
    subject: 'Counter-offer on Quote QT-TC-412 — HP LaserJet 58X Toners',
    body: 'Hi Deepak,\n\nThank you for sending quote QT-TC-412. Given our ongoing hardware partnership and recurring order volume, we are targeting ₹6,700/unit (₹1,34,000 subtotal before GST). If you can match this rate with 4-day delivery, we can issue the PO immediately.\n\nBest regards,\nAcme India Procurement Team',
    status: 'draft', ai_generated: true, created_at: daysAgo(3),
  }),
);

// Purchase Orders
const pos = [
  { id: 'po_201', num: 'PO-2026-0201', pr: 'pr_105', vendor: 'vnd_cloudscale', dept: 'dept_eng', status: 'received', sub: 420000, tax: 75600, disc: 1.5, early: 10, terms: 30, split: false, exp: daysAgo(2) },
  { id: 'po_202', num: 'PO-2026-0202', pr: null, vendor: 'vnd_techcore', dept: 'dept_eng', status: 'received', sub: 480000, tax: 86400, disc: 2.0, early: 10, terms: 30, split: false, exp: daysAgo(6) },
  { id: 'po_203', num: 'PO-2026-0203', pr: null, vendor: 'vnd_bharatlog', dept: 'dept_ops', status: 'partially_received', sub: 95000, tax: 17100, disc: 2.5, early: 15, terms: 45, split: true, exp: daysAgo(1) },
  { id: 'po_204', num: 'PO-2026-0204', pr: null, vendor: 'vnd_bharatlog', dept: 'dept_ops', status: 'issued', sub: 92000, tax: 16560, disc: 2.5, early: 15, terms: 45, split: true, exp: daysFromNow(4) },
  { id: 'po_205', num: 'PO-2026-0205', pr: null, vendor: 'vnd_officesphere', dept: 'dept_ops', status: 'closed', sub: 64000, tax: 11520, disc: 1.0, early: 7, terms: 30, split: false, exp: daysAgo(20) },
];
for (const p of pos) {
  lines.push(
    ins('purchase_orders', {
      id: p.id, org_id: org1, po_number: p.num, pr_id: p.pr, vendor_id: p.vendor, department_id: p.dept,
      buyer_id: 'usr_admin', status: p.status,
      subtotal_paise: INR(p.sub), tax_paise: INR(p.tax), total_paise: INR(p.sub + p.tax),
      currency: 'INR', expected_delivery_date: dateOnly(p.exp),
      delivery_address: 'Acme India Warehouse, Whitefield, Bengaluru 560066',
      payment_terms_days: p.terms, early_pay_discount_pct: p.disc, early_pay_days: p.early,
      issued_at: daysAgo(15), acknowledged_at: daysAgo(14),
      split_order_flag: p.split, split_order_group_id: p.split ? 'grp_split_bharat_01' : null,
      created_at: daysAgo(15), updated_at: now,
    }),
  );
}

lines.push(
  ins('purchase_order_items', { id: 'poi_1', po_id: 'po_201', item_name: 'APM & Log Analytics Annual Seats', quantity: 25, received_quantity: 25, unit: 'seats', unit_price_paise: INR(16800), tax_rate_bps: 1800, total_paise: INR(420000) }),
  ins('purchase_order_items', { id: 'poi_2', po_id: 'po_202', item_name: 'Workstation Laptop Bundle', quantity: 3, received_quantity: 3, unit: 'units', unit_price_paise: INR(160000), tax_rate_bps: 1800, total_paise: INR(480000) }),
  ins('purchase_order_items', { id: 'poi_3', po_id: 'po_203', item_name: 'Regional Freight Shipment — Zone South', quantity: 10, received_quantity: 8, unit: 'trips', unit_price_paise: INR(9500), tax_rate_bps: 1800, total_paise: INR(95000) }),
  ins('purchase_order_items', { id: 'poi_4', po_id: 'po_204', item_name: 'Regional Freight Shipment — Zone West', quantity: 10, received_quantity: 0, unit: 'trips', unit_price_paise: INR(9200), tax_rate_bps: 1800, total_paise: INR(92000) }),
  ins('purchase_order_items', { id: 'poi_5', po_id: 'po_205', item_name: 'Office Supplies Monthly Pack', quantity: 1, received_quantity: 1, unit: 'lot', unit_price_paise: INR(64000), tax_rate_bps: 1800, total_paise: INR(64000) }),
);

// Goods Receipts
lines.push(
  ins('goods_receipts', { id: 'grn_1', org_id: org1, grn_number: 'GRN-2026-0041', po_id: 'po_202', vendor_id: 'vnd_techcore', received_by: 'usr_warehouse', received_date: dateOnly(daysAgo(6)), status: 'confirmed', delivery_note_number: 'DN-TC-881', created_at: daysAgo(6) }),
  ins('goods_receipt_items', { id: 'grni_1', grn_id: 'grn_1', po_item_id: 'poi_2', ordered_qty: 3, received_qty: 3, accepted_qty: 3, rejected_qty: 0, condition: 'good' }),
  ins('goods_receipts', { id: 'grn_2', org_id: org1, grn_number: 'GRN-2026-0042', po_id: 'po_203', vendor_id: 'vnd_bharatlog', received_by: 'usr_warehouse', received_date: dateOnly(daysAgo(2)), status: 'discrepancy', delivery_note_number: 'DN-BL-442', notes: '2 cartons damaged in transit; photo attached.', created_at: daysAgo(2) }),
  ins('goods_receipt_items', { id: 'grni_2', grn_id: 'grn_2', po_item_id: 'poi_3', ordered_qty: 10, received_qty: 8, accepted_qty: 7, rejected_qty: 1, condition: 'damaged', notes: 'Water damage on outer carton.' }),
);

// Invoices (clean, qty mismatch, price mismatch, duplicate, bank change, paid history)
const invs = [
  { id: 'inv_301', num: 'INV-TC-2026-301', po: 'po_202', grn: 'grn_1', vendor: 'vnd_techcore', dept: 'dept_eng', status: 'approved_to_pay', match: 'exact_match', sub: 480000, tax: 86400, disc: 11328, conf: 0.96, fraud: 4, flags: [], bankChg: false, priceAnom: false, dup: null, date: daysAgo(5), due: daysFromNow(25), earlyDue: daysFromNow(5), paidAt: null },
  { id: 'inv_302', num: 'INV-BL-2026-099', po: 'po_203', grn: 'grn_2', vendor: 'vnd_bharatlog', dept: 'dept_ops', status: 'flagged', match: 'multi_mismatch', sub: 112000, tax: 20160, disc: 3304, conf: 0.78, fraud: 88, flags: ['qty_mismatch', 'price_overcharge', 'bank_details_changed'], bankChg: true, priceAnom: true, dup: null, date: daysAgo(2), due: daysFromNow(43), earlyDue: daysFromNow(13), paidAt: null },
  { id: 'inv_303', num: 'INV-TC-2026-301-DUP', po: 'po_202', grn: 'grn_1', vendor: 'vnd_techcore', dept: 'dept_eng', status: 'flagged', match: 'exact_match', sub: 480000, tax: 86400, disc: 0, conf: 0.92, fraud: 95, flags: ['duplicate_invoice'], bankChg: false, priceAnom: false, dup: 'inv_301', date: daysAgo(1), due: daysFromNow(29), earlyDue: null, paidAt: null },
  { id: 'inv_304', num: 'INV-CS-2026-882', po: 'po_201', grn: null, vendor: 'vnd_cloudscale', dept: 'dept_eng', status: 'scheduled', match: 'exact_match', sub: 420000, tax: 75600, disc: 7434, conf: 0.98, fraud: 2, flags: [], bankChg: false, priceAnom: false, dup: null, date: daysAgo(4), due: daysFromNow(26), earlyDue: daysFromNow(6), paidAt: null },
  { id: 'inv_305', num: 'INV-OS-2026-501', po: 'po_205', grn: null, vendor: 'vnd_officesphere', dept: 'dept_ops', status: 'paid', match: 'exact_match', sub: 64000, tax: 11520, disc: 755, conf: 0.97, fraud: 0, flags: [], bankChg: false, priceAnom: false, dup: null, date: daysAgo(35), due: daysAgo(5), earlyDue: null, paidAt: daysAgo(18) },
  { id: 'inv_306', num: 'INV-AF-2026-210', po: null, grn: null, vendor: 'vnd_apexfac', dept: 'dept_fac', status: 'paid', match: 'exact_match', sub: 320000, tax: 57600, disc: 0, conf: 0.91, fraud: 8, flags: [], bankChg: false, priceAnom: false, dup: null, date: daysAgo(48), due: daysAgo(18), earlyDue: null, paidAt: daysAgo(20) },
  { id: 'inv_307', num: 'INV-VG-2026-114', po: null, grn: null, vendor: 'vnd_vanguard', dept: 'dept_mkt', status: 'paid', match: 'exact_match', sub: 680000, tax: 122400, disc: 0, conf: 0.94, fraud: 5, flags: [], bankChg: false, priceAnom: false, dup: null, date: daysAgo(62), due: daysAgo(32), earlyDue: null, paidAt: daysAgo(33) },
];
for (const iv of invs) {
  lines.push(
    ins('invoices', {
      id: iv.id, org_id: org1, invoice_number: iv.num, po_id: iv.po, grn_id: iv.grn, vendor_id: iv.vendor,
      department_id: iv.dept, status: iv.status, invoice_date: dateOnly(iv.date), due_date: dateOnly(iv.due),
      early_pay_due_date: iv.earlyDue ? dateOnly(iv.earlyDue) : null, early_pay_discount_paise: INR(iv.disc),
      subtotal_paise: INR(iv.sub), tax_paise: INR(iv.tax), total_paise: INR(iv.sub + iv.tax),
      overall_confidence: iv.conf, match_status: iv.match,
      fraud_score: iv.fraud, fraud_flags_json: JSON.stringify(iv.flags),
      duplicate_of_invoice_id: iv.dup, price_anomaly_flag: iv.priceAnom, bank_details_changed_flag: iv.bankChg,
      paid_at: iv.paidAt,
      ocr_text: `TAX INVOICE ${iv.num}\nSubtotal: INR ${iv.sub}\nGST (18%): INR ${iv.tax}\nTotal: INR ${iv.sub + iv.tax}`,
      ai_confidence_json: JSON.stringify({ invoiceNumber: iv.conf, vendorName: 0.95, dates: 0.92, totals: iv.conf, bankDetails: iv.bankChg ? 0.62 : 0.9, overall: iv.conf }),
      created_at: iv.date, updated_at: now,
    }),
  );
}

lines.push(
  ins('invoice_line_items', { id: 'ili_1', invoice_id: 'inv_301', po_item_id: 'poi_2', description: 'Workstation Laptop Bundle', quantity: 3, unit_price_paise: INR(160000), tax_rate_bps: 1800, total_paise: INR(480000), matched_qty: 3, matched_unit_price_paise: INR(160000), variance_paise: 0, match_flag: 'ok', confidence: 0.97 }),
  ins('invoice_line_items', { id: 'ili_2', invoice_id: 'inv_302', po_item_id: 'poi_3', description: 'Regional Freight Shipment — Zone South', quantity: 10, unit_price_paise: INR(11200), tax_rate_bps: 1800, total_paise: INR(112000), matched_qty: 7, matched_unit_price_paise: INR(9500), variance_paise: INR(45500), match_flag: 'price_mismatch', confidence: 0.74 }),
);

// Fraud Alerts
lines.push(
  ins('fraud_alerts', { id: 'frd_1', org_id: org1, alert_type: 'duplicate_invoice', severity: 'critical', entity_type: 'invoice', entity_id: 'inv_303', title: 'Duplicate Invoice Detected', description: 'INV-TC-2026-301-DUP matches vendor, PO, and exact total ₹5,66,400 of INV-TC-2026-301.', evidence_json: JSON.stringify({ originalInvoiceId: 'inv_301', amountPaise: INR(566400) }), status: 'open', created_at: daysAgo(1) }),
  ins('fraud_alerts', { id: 'frd_2', org_id: org1, alert_type: 'bank_change', severity: 'high', entity_type: 'invoice', entity_id: 'inv_302', title: 'Unverified Vendor Bank Account Change', description: 'Bharat Freight & Logistics changed payout account 3 days ago; invoice references new IFSC UTIB0000512.', evidence_json: JSON.stringify({ vendorId: 'vnd_bharatlog', oldLast4: '3312', newLast4: '7890' }), status: 'open', created_at: daysAgo(2) }),
  ins('fraud_alerts', { id: 'frd_3', org_id: org1, alert_type: 'split_order', severity: 'medium', entity_type: 'purchase_order', entity_id: 'po_204', title: 'Potential Split Order Detected', description: 'PO-2026-0203 (₹1.12L) and PO-2026-0204 (₹1.09L) to Bharat Freight sum to ₹2.21L, crossing the ₹2L admin threshold.', evidence_json: JSON.stringify({ poIds: ['po_203', 'po_204'], combinedPaise: INR(220660), thresholdPaise: INR(200000) }), status: 'open', created_at: daysAgo(4) }),
);

// Returns & Disputes
lines.push(
  ins('returns_disputes', {
    id: 'dsp_1', org_id: org1, case_number: 'DSP-2026-0012', type: 'damage', invoice_id: 'inv_302', po_id: 'po_203', grn_id: 'grn_2',
    vendor_id: 'vnd_bharatlog', opened_by: 'usr_warehouse', assigned_to: 'usr_finance', status: 'awaiting_credit',
    amount_paise: INR(28500), reason: '1 damaged shipment and 2 short-delivered trips against PO-2026-0203.',
    next_follow_up_at: dateOnly(daysFromNow(2)), follow_up_count: 2, created_at: daysAgo(2), updated_at: now,
  }),
  ins('dispute_follow_ups', { id: 'dfu_1', case_id: 'dsp_1', actor_id: 'usr_warehouse', note: 'Shared damage photos and GRN-2026-0042 discrepancy report with vendor.', channel: 'email', created_at: daysAgo(2) }),
  ins('dispute_follow_ups', { id: 'dfu_2', case_id: 'dsp_1', actor_id: 'usr_finance', note: 'Vendor acknowledged claim; awaiting credit note CN-BL-2026.', channel: 'internal', created_at: daysAgo(1) }),
  ins('returns_disputes', {
    id: 'dsp_2', org_id: org1, case_number: 'DSP-2026-0009', type: 'overcharge', invoice_id: 'inv_305', po_id: 'po_205',
    vendor_id: 'vnd_officesphere', opened_by: 'usr_finance', assigned_to: 'usr_finance', status: 'credit_issued',
    amount_paise: INR(4200), credit_note_number: 'CN-OS-771', credit_issued_paise: INR(4200),
    reason: 'Billing unit price exceeded contract rate by ₹4,200.', resolution_notes: 'Credit applied to upcoming monthly order.',
    follow_up_count: 1, resolved_at: daysAgo(12), created_at: daysAgo(22), updated_at: daysAgo(12),
  }),
);

// Emission factors (clearly labelled rough spend-based proxies)
const efDefaults = [
  ['IT Hardware', 0.0085, 'Rough spend-based proxy (electronics manufacturing)'],
  ['Cloud & SaaS', 0.0012, 'Rough spend-based proxy (data center energy)'],
  ['Office Supplies', 0.0042, 'Rough spend-based proxy (paper & consumables)'],
  ['Logistics', 0.0145, 'Rough spend-based proxy (road freight average)'],
  ['Facilities', 0.0068, 'Rough spend-based proxy (maintenance & utilities)'],
  ['Professional Services', 0.0015, 'Rough spend-based proxy (office operations)'],
  ['Manufacturing', 0.018, 'Rough spend-based proxy (industrial goods)'],
  ['Marketing', 0.0021, 'Rough spend-based proxy (digital & print media)'],
] as const;
efDefaults.forEach(([cat, factor, source], idx) => {
  lines.push(
    ins('emission_factors', {
      id: `ef_${idx + 1}`, org_id: org1, category: cat, factor_kg_co2_per_inr: factor,
      unit: 'kg CO2e / INR', source_note: source, is_custom: false, updated_by: 'usr_admin', updated_at: now,
    }),
  );
});

// Audit logs & Notifications
lines.push(
  ins('audit_logs', { id: 'aud_1', org_id: org1, actor_id: 'usr_employee', actor_name: 'Rohan Verma', actor_role: 'employee', entity_type: 'purchase_request', entity_id: 'pr_101', action: 'pr.submitted', from_status: 'draft', to_status: 'pending_approval', summary: 'Submitted PR-2026-0101 (₹6,60,000) for MacBook Pros', created_at: daysAgo(2) }),
  ins('audit_logs', { id: 'aud_2', org_id: org1, actor_id: 'usr_manager', actor_name: 'Vikram Mehta', actor_role: 'manager', entity_type: 'purchase_request', entity_id: 'pr_101', action: 'pr.approved', from_status: 'pending_approval', to_status: 'pending_approval', summary: 'Approved Step 1 for PR-2026-0101; escalated to Admin', created_at: daysAgo(1) }),
  ins('audit_logs', { id: 'aud_3', org_id: org1, actor_id: 'usr_warehouse', actor_name: 'Karthik Nair', actor_role: 'warehouse', entity_type: 'goods_receipt', entity_id: 'grn_2', action: 'grn.confirmed', from_status: 'draft', to_status: 'discrepancy', summary: 'Recorded GRN-2026-0042 with 2 short & 1 damaged unit', created_at: daysAgo(2) }),
  ins('audit_logs', { id: 'aud_4', org_id: org1, actor_id: 'system', actor_name: 'ProcureFlow AI', actor_role: 'system', entity_type: 'invoice', entity_id: 'inv_303', action: 'fraud_alert.created', summary: 'Flagged INV-TC-2026-301-DUP as duplicate of INV-TC-2026-301', created_at: daysAgo(1) }),
  ins('notifications', { id: 'ntf_1', org_id: org1, user_id: 'usr_admin', type: 'approval_needed', severity: 'warning', title: 'Approval needed: PR-2026-0101', message: 'Rohan Verma requested ₹6,60,000 for 4× MacBook Pro.', link: '/requests', entity_type: 'purchase_request', entity_id: 'pr_101', created_at: daysAgo(1) }),
  ins('notifications', { id: 'ntf_2', org_id: org1, user_id: 'usr_admin', type: 'fraud_alert', severity: 'error', title: 'Duplicate invoice blocked', message: 'INV-TC-2026-301-DUP (₹5.66L) matches INV-TC-2026-301.', link: '/fraud', entity_type: 'invoice', entity_id: 'inv_303', created_at: daysAgo(1) }),
  ins('notifications', { id: 'ntf_3', org_id: org1, user_id: 'usr_finance', type: 'contract_expiring', severity: 'warning', title: 'Contract expiring in 10 days', message: 'Bharat Freight Rate Card (LOG-2025-088) expires soon.', link: '/contracts', entity_type: 'contract', entity_id: 'cnt_3', created_at: daysAgo(1) }),
);

lines.push('PRAGMA foreign_keys = ON;');

const sqlContent = lines.join('\n') + '\n';
const outPath = process.argv[2] ?? path.resolve(process.cwd(), 'scripts/seed.sql');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, sqlContent, { encoding: 'utf8' });
console.log(`Seed SQL written to ${outPath} (${lines.length} statements)`);
