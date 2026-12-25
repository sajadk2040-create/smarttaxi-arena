export type SmsResult = { ok: boolean; reason?: string };
export interface SmsSender {
  send(mobile: string, text: string): Promise<SmsResult>;
}

type Fetcher = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Not configured: nothing is sent, and the caller falls back (the delivery code is then shown to the sender). */
export const noSms: SmsSender = { send: async () => ({ ok: false, reason: 'not_configured' }) };

/** Kavenegar's simple "send" call (https://kavenegar.com). Never throws. */
export function kavenegar(apiKey: string, sender: string | undefined, fetchImpl: Fetcher = fetch as unknown as Fetcher): SmsSender {
  return {
    async send(mobile, text) {
      const q = new URLSearchParams({ receptor: mobile, message: text });
      if (sender) q.set('sender', sender);
      try {
        const res = await fetchImpl(`https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/sms/send.json?${q.toString()}`, { signal: AbortSignal.timeout(8000) });
        const body = (await res.json()) as { return?: { status?: number } };
        return res.ok && body.return?.status === 200 ? { ok: true } : { ok: false, reason: `status_${body.return?.status ?? 'unknown'}` };
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
  };
}

/** SMS_PROVIDER=kavenegar with KAVENEGAR_API_KEY (and optionally KAVENEGAR_SENDER); anything else sends nothing. */
export function smsFromEnv(env: Record<string, string | undefined> = process.env): SmsSender {
  if ((env.SMS_PROVIDER ?? '').toLowerCase() === 'kavenegar' && env.KAVENEGAR_API_KEY) return kavenegar(env.KAVENEGAR_API_KEY, env.KAVENEGAR_SENDER || undefined);
  return noSms;
}
