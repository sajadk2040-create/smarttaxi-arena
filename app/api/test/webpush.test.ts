import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pushSubject } from '../src/modules/push/vapid';
import { encryptPayload, generateVapid, isAllowedPushEndpoint, makeSender, validPushKeys, vapidAuthorization } from '../src/modules/push/webpush';

const browser = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
};

/** What a browser does with the body (RFC 8291 section 4), written independently of the sender. */
function decrypt(body: Buffer, b: ReturnType<typeof browser>): Buffer {
  const salt = body.subarray(0, 16);
  const idLen = body[20];
  const asPublic = body.subarray(21, 21 + idLen);
  const sealed = body.subarray(21 + idLen);
  const ikm = Buffer.from(hkdfSync('sha256', b.ecdh.computeSecret(asPublic), b.auth, Buffer.concat([Buffer.from('WebPush: info\0'), b.ecdh.getPublicKey(), asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (plain[end] === 0) end--;
  expect(plain[end]).toBe(2); // the last-record delimiter
  return plain.subarray(0, end);
}

describe('message encryption', () => {
  it('a browser can read what was sent, including Persian text', () => {
    const b = browser();
    const message = Buffer.from(JSON.stringify({ title: 'سفر تازه', body: 'از میدان به فرودگاه' }));
    const body = encryptPayload(b.keys, message);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(decrypt(body, b).equals(message)).toBe(true);
  });
  it('every message uses a fresh salt and key', () => {
    const b = browser();
    const m = Buffer.from('x');
    expect(encryptPayload(b.keys, m).equals(encryptPayload(b.keys, m))).toBe(false);
  });
  it('checks the shape of the browser keys', () => {
    expect(validPushKeys(browser().keys)).toBe(true);
    expect(validPushKeys({ p256dh: 'abc', auth: 'def' })).toBe(false);
    expect(validPushKeys({ p256dh: browser().keys.p256dh, auth: 'AAAA' })).toBe(false);
  });
});

describe('VAPID', () => {
  it('signs a token the public key verifies, for the push service of that endpoint', () => {
    const v = generateVapid();
    expect(Buffer.from(v.publicKey, 'base64url')).toHaveLength(65);
    const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', v, 'mailto:a@b.c', 1_800_000_000);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [h, c, s] = m![1].split('.');
    const pub = Buffer.from(m![2], 'base64url');
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 12 * 3600, sub: 'mailto:a@b.c' });
  });
  it('has a default subject that the environment can replace', () => {
    expect(pushSubject({})).toMatch(/^mailto:/);
    expect(pushSubject({ PUSH_SUBJECT: 'https://taxi.example' })).toBe('https://taxi.example');
  });
});

describe('allowed push services', () => {
  it('accepts the big browsers and nothing else', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=1']) {
      expect(isAllowedPushEndpoint(ok)).toBe(true);
    }
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'not a url']) {
      expect(isAllowedPushEndpoint(bad)).toBe(false);
    }
  });
});

describe('makeSender', () => {
  it('posts an encrypted body with the headers a push service expects, and never throws', async () => {
    const b = browser();
    const v = generateVapid();
    const seen: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
    const send = makeSender(v, 'mailto:a@b.c', async (url, init) => {
      seen.push({ url, headers: init.headers, body: init.body });
      return { status: 201 };
    });
    expect(await send({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', ...b.keys }, { title: 'سلام' })).toEqual({ status: 201 });
    expect(seen).toHaveLength(1);
    expect(seen[0].headers.Authorization).toMatch(/^vapid t=.+, k=.+$/);
    expect(seen[0].headers['Content-Encoding']).toBe('aes128gcm');
    expect(JSON.parse(decrypt(Buffer.from(seen[0].body), b).toString())).toEqual({ title: 'سلام' });

    const down = makeSender(v, 'mailto:a@b.c', async () => {
      throw new Error('offline');
    });
    expect(await down({ endpoint: 'https://fcm.googleapis.com/x', ...b.keys }, {})).toEqual({ status: 0 });
  });
});
