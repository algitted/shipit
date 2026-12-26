import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';

// Only these two fields, only these characters. Anything else is rejected.
const releaseSchema = z.strictObject({
  service: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$/),
});

const sha256 = (value) => createHash('sha256').update(value).digest();

export function createApp({ store, apiKey, logger, version = 'dev', readLimit = 300, writeLimit = 20 }) {
  // Fail closed: refuse to start with a missing or weak key.
  if (!apiKey || apiKey.length < 32) throw new Error('API key must be at least 32 characters');

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());

  // Health routes come before the rate limiter so Kubernetes probes are never blocked.
  app.get('/healthz', (req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (req, res) => {
    try {
      await store.ping();
      res.json({ status: 'ready' });
    } catch (err) {
      logger.error({ err }, 'database not ready');
      res.status(503).json({ status: 'not ready' });
    }
  });
  app.get('/version', (req, res) => res.json({ version }));

  const limiter = (limit) =>
    rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false });

  const requireApiKey = (req, res, next) => {
    // Comparing hashes in constant time leaks nothing about how close a guess was.
    if (timingSafeEqual(sha256(req.get('x-api-key') ?? ''), sha256(apiKey))) return next();
    logger.warn({ event: 'auth_failed', ip: req.ip, path: req.path }, 'audit');
    return res.status(401).json({ error: 'unauthorized' });
  };

  app.get('/releases', limiter(readLimit), async (req, res) => {
    res.json(await store.list());
  });

  // Order matters: limit first, then authenticate, and only then read the body.
  app.post('/releases', limiter(writeLimit), requireApiKey, express.json({ limit: '10kb' }), async (req, res) => {
    const parsed = releaseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'invalid service or version' });

    const release = await store.add(parsed.data.service, parsed.data.version);
    logger.info({ event: 'release_created', id: release.id, ...parsed.data, ip: req.ip }, 'audit');
    return res.status(201).json(release);
  });

  app.use((req, res) => res.status(404).json({ error: 'not found' }));

  // Never send stack traces or database errors to the client.
  app.use((err, req, res, _next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) logger.error({ err }, 'request failed');
    res.status(status).json({ error: status === 500 ? 'internal error' : 'bad request' });
  });

  return app;
}
