import type { FastifyInstance } from 'fastify';

export const DOC_KINDS = ['LICENSE', 'VEHICLE_CARD', 'INSURANCE'] as const;
type App = { inject: FastifyInstance['inject'] };

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);

export const uploadDoc = (app: App, token: string, kind: string) =>
  app.inject({
    method: 'PUT',
    url: `/drivers/me/documents/${kind}`,
    payload: jpeg,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' },
  });

export const reviewDoc = (app: App, adminToken: string, driverId: string, kind: string, decision: 'APPROVE' | 'REJECT' = 'APPROVE', note?: string) =>
  app.inject({
    method: 'POST',
    url: `/drivers/${driverId}/documents/${kind}/review`,
    payload: { decision, ...(note ? { note } : {}) },
    headers: { authorization: `Bearer ${adminToken}` },
  });

/** The driver uploads all three documents and the admin approves them (needed before a driver can be approved). */
export async function approveAllDocs(app: App, adminToken: string, driverToken: string, driverId: string) {
  for (const kind of DOC_KINDS) {
    const up = await uploadDoc(app, driverToken, kind);
    if (up.statusCode !== 200) throw new Error(`document upload failed: ${up.statusCode} ${up.body}`);
    const rv = await reviewDoc(app, adminToken, driverId, kind);
    if (rv.statusCode !== 200) throw new Error(`document review failed: ${rv.statusCode} ${rv.body}`);
  }
}
