// Web Push without a library: RFC 8291 (aes128gcm message encryption) and RFC 8292 (VAPID), on node:crypto only.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';

export type PushKeys = { p256dh: string; auth: string };
export type PushTarget = PushKeys & { endpoint: string };
export type VapidKeys = { publicKey: string; privateJwk: JsonWebKey };
export type PushSender = (target: PushTarget, payload: object) => Promise<{ status: number }>;

const b64u = (b: Buffer): string => b.toString('base64url');
const fromB64u = (s: string): Buffer => Buffer.from(s, 'base64url');

/** A new P-256 key pair. `publicKey` is the 65-byte uncompressed point in base64url (what browsers call applicationServerKey). */
export function generateVapid(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), fromB64u(pub.x ?? ''), fromB64u(pub.y ?? '')]);
  return { publicKey: b64u(point), privateJwk: privateKey.export({ format: 'jwk' }) };
}

/** The Authorization header that proves to the push service which server is sending (valid 12 hours). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSeconds + 12 * 3600, sub: subject })));
  const data = `${header}.${claims}`;
  const signature = sign('sha256', Buffer.from(data), { key: createPrivateKey({ key: keys.privateJwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(signature)}, k=${keys.publicKey}`;
}

/** The request body for one push message: salt, record size, sender key, then the encrypted single record. */
export function encryptPayload(target: PushKeys, plaintext: Buffer): Buffer {
  const uaPublic = fromB64u(target.p256dh);
  const authSecret = fromB64u(target.auth);
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]); // 0x02 = last record
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, sealed]);
}

/** Only the big browsers' push services; a subscriber must not be able to point the server at an arbitrary address. */
export function isAllowedPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') return false;
    return (
      u.hostname === 'fcm.googleapis.com' ||
      /(^|\.)push\.services\.mozilla\.com$/.test(u.hostname) ||
      /(^|\.)notify\.windows\.com$/.test(u.hostname) ||
      /(^|\.)push\.apple\.com$/.test(u.hostname)
    );
  } catch {
    return false;
  }
}

/** True when the browser's keys have the right shape: a 65-byte uncompressed P-256 point and a 16-byte secret. */
export function validPushKeys(k: PushKeys): boolean {
  const p = fromB64u(k.p256dh);
  return p.length === 65 && p[0] === 4 && fromB64u(k.auth).length === 16;
}

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal }) => Promise<{ status: number }>;

/** Sends one message. Never throws: status 0 means the push service could not be reached. */
export function makeSender(keys: VapidKeys, subject: string, fetchImpl: Fetcher = fetch as unknown as Fetcher): PushSender {
  return async (target, payload) => {
    try {
      const body = encryptPayload(target, Buffer.from(JSON.stringify(payload)));
      const res = await fetchImpl(target.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidAuthorization(target.endpoint, keys, subject),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: '3600',
          Urgency: 'high',
        },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(8000),
      });
      return { status: res.status };
    } catch {
      return { status: 0 };
    }
  };
}
