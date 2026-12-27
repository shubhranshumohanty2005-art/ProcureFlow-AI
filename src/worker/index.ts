import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv, Env } from './env.ts';
import { authMiddleware } from './middleware/auth.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { orgRoutes } from './modules/org/routes.ts';
import { procurementRoutes } from './modules/procurement/routes.ts';
import { sourcingRoutes } from './modules/sourcing/routes.ts';
import { operationsRoutes } from './modules/operations/routes.ts';
import { financeRoutes } from './modules/finance/routes.ts';
import { channelsRoutes } from './modules/channels/routes.ts';
import { fileRoutes } from './modules/files/routes.ts';
import { getEmailConfigReason, isEmailConfigured } from './services/email.ts';
import { isTelegramConfigured } from './services/telegram.ts';
import { isPersistentStorage } from './services/storage.ts';
import { getPublicCacheHealth } from './services/redis-cache.ts';
import { handleScheduled } from './cron/index.ts';
import { fail, ok } from './lib/http.ts';

const app = new Hono<AppEnv>();

// Security headers & CORS
app.use('/api/*', secureHeaders());
app.use(
  '/api/*',
  cors({
    origin: (origin) => origin || '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Org-Id', 'X-Demo-User'],
    maxAge: 86400,
  }),
);

// Request ID + Auth context
app.use('/api/*', async (c, next) => {
  c.set('requestId', crypto.randomUUID());
  await next();
});
app.use('/api/*', authMiddleware);

// Health check (safe booleans/metadata only — no secrets)
app.get('/api/health', (c) => {
  const persistent = isPersistentStorage(c.env);
  return ok(c, {
    status: 'healthy',
    service: 'procureflow-ai',
    environment: c.env.ENVIRONMENT,
    demoMode: c.env.DEMO_MODE === 'true' && c.env.ENVIRONMENT !== 'production',
    storageBackend: persistent ? 'kv' : 'memory',
    ephemeralStorage: !persistent,
    ...getPublicCacheHealth(c.env),
    emailConfigured: isEmailConfigured(c.env),
    emailConfigReason: getEmailConfigReason(c.env),
    telegramConfigured: isTelegramConfigured(c.env),
    timestamp: new Date().toISOString(),
  });
});

// Core & Stage 1 module routes
app.route('/api/auth', authRoutes);
app.route('/api/org', orgRoutes);
app.route('/api/files', fileRoutes);
app.route('/api/procurement', procurementRoutes);
app.route('/api/sourcing', sourcingRoutes);
app.route('/api/operations', operationsRoutes);
app.route('/api/finance', financeRoutes);
app.route('/api/channels', channelsRoutes);

app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    return fail(c, 'NOT_FOUND', `API endpoint ${c.req.method} ${c.req.path} not found`, 404);
  }
  return c.text('Not Found', 404);
});

app.onError((err, c) => {
  console.error(`[Worker Error] ${c.get('requestId')}:`, err);
  return fail(c, 'INTERNAL_ERROR', 'An unexpected server error occurred', 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(handleScheduled(controller, env));
  },
} satisfies ExportedHandler<Env>;
