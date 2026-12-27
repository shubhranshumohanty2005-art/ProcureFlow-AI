import { execSync } from 'node:child_process';

if (
  process.argv.some((arg) => arg.includes('--remote')) ||
  process.env.ENVIRONMENT === 'production' ||
  process.env.NODE_ENV === 'production' ||
  process.env.CF_PAGES === '1'
) {
  console.error('[ABORT] Refusing to seed demo data in remote or production environment.');
  process.exit(1);
}

function run(cmd, opts = {}) {
  return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

try {
  const out = run(
    'npx wrangler d1 execute procureflow-db --local --persist-to .wrangler/state --json --command "SELECT COUNT(*) AS cnt FROM organizations;"',
  );
  const match = out.match(/"cnt"\s*:\s*(\d+)/);
  const count = match ? Number(match[1]) : 0;

  if (count === 0) {
    console.log('[INFO] Local DB is empty — generating and seeding demo data...');
    execSync('npx tsx src/worker/db/seed-cli.ts scripts/seed.sql', { stdio: 'inherit' });
    execSync(
      'npx wrangler d1 execute procureflow-db --local --persist-to .wrangler/state --file=scripts/seed.sql',
      { stdio: 'inherit' },
    );
    console.log('[INFO] Demo seed complete.');
  } else {
    console.log(`[INFO] Local DB already has ${count} organization(s) — skipping seed.`);
  }
} catch (err) {
  console.error('[ERROR] Failed checking or seeding local D1 database:', err.message);
  process.exit(1);
}
