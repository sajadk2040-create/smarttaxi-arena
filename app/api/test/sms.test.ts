import { describe, expect, it } from 'vitest';
import { kavenegar, noSms, smsFromEnv } from '../src/modules/core/sms';

describe('kavenegar', () => {
  it('asks the send call with the receptor, the text and the sender, and says ok on status 200', async () => {
    let asked = '';
    const s = kavenegar('KEY', '10008663', async (url) => {
      asked = url;
      return { ok: true, json: async () => ({ return: { status: 200 } }) };
    });
    expect(await s.send('09121234567', 'کد: 12345')).toEqual({ ok: true });
    expect(asked.startsWith('https://api.kavenegar.com/v1/KEY/sms/send.json?')).toBe(true);
    const q = new URL(asked).searchParams;
    expect(q.get('receptor')).toBe('09121234567');
    expect(q.get('message')).toBe('کد: 12345');
    expect(q.get('sender')).toBe('10008663');
  });
  it('says not ok, and never throws, when the gateway refuses or cannot be reached', async () => {
    const refuse = kavenegar('KEY', undefined, async () => ({ ok: true, json: async () => ({ return: { status: 411 } }) }));
    expect(await refuse.send('0912', 'x')).toEqual({ ok: false, reason: 'status_411' });
    const down = kavenegar('KEY', undefined, async () => {
      throw new Error('offline');
    });
    expect(await down.send('0912', 'x')).toEqual({ ok: false, reason: 'network' });
  });
});

describe('smsFromEnv', () => {
  it('sends nothing unless a provider and its key are configured', async () => {
    expect(smsFromEnv({})).toBe(noSms);
    expect(smsFromEnv({ SMS_PROVIDER: 'kavenegar' })).toBe(noSms); // no key
    expect(smsFromEnv({ SMS_PROVIDER: 'other', KAVENEGAR_API_KEY: 'k' })).toBe(noSms);
    expect(smsFromEnv({ SMS_PROVIDER: 'Kavenegar', KAVENEGAR_API_KEY: 'k' })).not.toBe(noSms);
    expect(await noSms.send('0912', 'x')).toEqual({ ok: false, reason: 'not_configured' });
  });
});
