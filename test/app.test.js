import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { readSecret } from '../src/config.js';

const apiKey = 'k'.repeat(48);
const logs = [];
const logger = {
  info: (o) => logs.push(o),
  warn: (o) => logs.push(o),
  error: (o) => logs.push(o),
};

// A fake database kept in memory, so tests need nothing installed.
function fakeStore() {
  const rows = [];
  return {
    rows,
    ping: async () => {},
    list: async () => rows,
    add: async (service, version) => {
      const row = { id: rows.length + 1, service, version };
      rows.push(row);
      return row;
    },
  };
}

let store;
let app;
const build = (options = {}) => createApp({ store, apiKey, logger, version: '1.2.3', ...options });
const post = (body, key = apiKey) => request(app).post('/releases').set('x-api-key', key).send(body);

beforeEach(() => {
  logs.length = 0;
  store = fakeStore();
  app = build();
});

describe('health', () => {
  it('reports alive, ready and version', async () => {
    await request(app).get('/healthz').expect(200);
    await request(app).get('/readyz').expect(200);
    const res = await request(app).get('/version').expect(200);
    expect(res.body).toEqual({ version: '1.2.3' });
  });

  it('is alive but not ready when the database is down', async () => {
    store.ping = async () => {
      throw new Error('down');
    };
    await request(app).get('/healthz').expect(200);
    await request(app).get('/readyz').expect(503);
  });
});

describe('releases', () => {
  it('saves a release, lists it and writes an audit log', async () => {
    await post({ service: 'web', version: '1.0.0' }).expect(201);
    const res = await request(app).get('/releases').expect(200);
    expect(res.body).toEqual([{ id: 1, service: 'web', version: '1.0.0' }]);
    expect(logs).toContainEqual(expect.objectContaining({ event: 'release_created', service: 'web' }));
  });

  it.each([
    ['missing version', { service: 'web' }],
    ['extra field', { service: 'web', version: '1', admin: true }],
    ['SQL injection text', { service: "x'; DROP TABLE releases;--", version: '1' }],
    ['script tag', { service: 'web', version: '<script>' }],
    ['too long', { service: 'a'.repeat(41), version: '1' }],
    ['wrong type', { service: ['web'], version: '1' }],
  ])('rejects bad input: %s', async (_name, body) => {
    await post(body).expect(400);
    expect(store.rows).toHaveLength(0);
  });

  it('rejects an empty body, broken JSON and a huge body', async () => {
    await request(app).post('/releases').set('x-api-key', apiKey).expect(400);
    await request(app)
      .post('/releases')
      .set('x-api-key', apiKey)
      .set('content-type', 'application/json')
      .send('{oops')
      .expect(400);
    await post({ service: 'a'.repeat(20_000), version: '1' }).expect(413);
  });
});

describe('security', () => {
  it.each([
    ['no key', ''],
    ['wrong key', 'x'.repeat(48)],
    ['partial key', apiKey.slice(0, -1)],
  ])('refuses writes with %s', async (_name, key) => {
    await post({ service: 'web', version: '1' }, key).expect(401);
    expect(store.rows).toHaveLength(0);
    expect(logs).toContainEqual(expect.objectContaining({ event: 'auth_failed' }));
  });

  it('never logs the API key', async () => {
    await post({ service: 'web', version: '1' }, 'guess-' + apiKey);
    await post({ service: 'web', version: '1' });
    expect(JSON.stringify(logs)).not.toContain(apiKey);
  });

  it('sends security headers and hides the framework', async () => {
    const res = await request(app).get('/releases');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('rate limits writes, including wrong-key guesses', async () => {
    app = build({ writeLimit: 3 });
    for (let i = 0; i < 3; i++) await post({}, 'guess').expect(401);
    await post({}, 'guess').expect(429);
    await post({ service: 'web', version: '1' }).expect(429);
  });

  it('never rate limits health checks', async () => {
    app = build({ readLimit: 1 });
    await request(app).get('/releases').expect(200);
    await request(app).get('/releases').expect(429);
    await request(app).get('/healthz').expect(200);
  });

  it('hides internal errors from the client', async () => {
    store.list = async () => {
      throw new Error('password authentication failed for user secret_user');
    };
    const res = await request(app).get('/releases').expect(500);
    expect(res.body).toEqual({ error: 'internal error' });
  });

  it('returns a plain 404', async () => {
    const res = await request(app).get('/admin').expect(404);
    expect(res.body).toEqual({ error: 'not found' });
  });

  it('refuses to start with a weak key', () => {
    expect(() => build({ apiKey: 'short' })).toThrow();
    expect(() => build({ apiKey: undefined })).toThrow();
  });
});

describe('readSecret', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shipit-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads a file first and trims the newline', () => {
    const file = join(dir, 'key');
    writeFileSync(file, 'from-file\n');
    expect(readSecret('KEY', { KEY_FILE: file, KEY: 'from-env' })).toBe('from-file');
  });

  it('falls back to the variable and fails when nothing is set', () => {
    expect(readSecret('KEY', { KEY: 'from-env' })).toBe('from-env');
    expect(() => readSecret('KEY', {})).toThrow('Missing secret');
  });
});
