import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns 200 and ok when the database answers', async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
    expect(res.json().db).toBe(true);
  });

  it('returns 503 and degraded when the database check is false', async () => {
    const app = buildApp({ checkDb: async () => false });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json().status).toBe('degraded');
  });

  it('returns 503 and degraded when the database check throws', async () => {
    const app = buildApp({
      checkDb: async () => {
        throw new Error('connection refused');
      },
    });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json().db).toBe(false);
  });
});
