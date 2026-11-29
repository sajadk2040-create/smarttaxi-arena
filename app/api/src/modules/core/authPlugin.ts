import cookie from '@fastify/cookie';
import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { can, canGlobal, type Grant } from './authz.js';
import { loadSession, type SessionUser } from './auth.js';

export const COOKIE = 'st_session';

export type AuthContext = { user: SessionUser; grants: Grant[]; token: string };
type Hook = (req: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined>;

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** preHandler: requires a valid session, sets req.auth. */
    authenticate: Hook;
    /**
     * preHandler factory: requires a session and the permission.
     * By default any grant (also a scoped one) is enough; { global: true } requires a GLOBAL grant.
     * Handlers must still check the concrete scope (e.g. the region) themselves.
     */
    requirePerm: (code: string, opts?: { global?: boolean }) => Hook;
  }
}

export const authPlugin = fp<{ pool: Pool }>(
  async (app, { pool }) => {
    await app.register(cookie);
    app.decorateRequest('auth', null);

    const tokenFrom = (req: FastifyRequest): string | undefined => {
      const h = req.headers.authorization;
      if (h?.startsWith('Bearer ')) return h.slice(7);
      return req.cookies?.[COOKIE];
    };

    const authenticate: Hook = async (req, reply) => {
      const token = tokenFrom(req);
      const session = token ? await loadSession(pool, token) : null;
      if (!session || !token) {
        return reply.code(401).send({ error: 'unauthorized', message: 'ابتدا وارد شوید' });
      }
      req.auth = { ...session, token };
      return undefined;
    };

    app.decorate('authenticate', authenticate);
    app.decorate('requirePerm', (code: string, opts?: { global?: boolean }): Hook => {
      return async (req, reply) => {
        const denied = await authenticate(req, reply);
        if (denied) return denied;
        const grants = req.auth!.grants;
        const allowed = opts?.global ? canGlobal(grants, code) : can(grants, code);
        if (!allowed) {
          return reply.code(403).send({ error: 'forbidden', message: 'دسترسی لازم را ندارید' });
        }
        return undefined;
      };
    });
  },
  { name: 'smarttaxi-auth' },
);
