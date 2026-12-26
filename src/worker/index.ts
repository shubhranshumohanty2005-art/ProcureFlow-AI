import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv, Env } from './env.ts';
import { authMiddleware } from './middleware/auth.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { orgRoutes } from './modules/org/routes.ts';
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

// Health check
app.get('/api/health', (c) =>
  ok(c, {
    status: 'healthy',
    service: 'procureflow-ai',
    environment: c.env.ENVIRONMENT,
    demoMode: c.env.DEMO_MODE === 'true',
    timestamp: new Date().toISOString(),
  }),
);

// Core Stage 0 routes
app.route('/api/auth', authRoutes);
app.route('/api/org', orgRoutes);

// Stage 1 module mounts (implemented in parallel by Agents A–E)
// app.route('/api/procurement', procurementRoutes);   // Agent A
// app.route('/api/sourcing', sourcingRoutes);         // Agent B
// app.route('/api/operations', operationsRoutes);     // Agent C
// app.route('/api/finance', financeRoutes);           // Agent D
// app.route('/api/channels', channelsRoutes);         // Agent E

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
