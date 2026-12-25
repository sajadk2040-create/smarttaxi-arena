import { describe, expect, it } from 'vitest';
import { etaText, isLocalOrigin, shareMessage, trackHeadline, trackLink, trackToken, vehicleText } from '../src/trackUi';
import { faNumber } from '../src/pricingUi';

const T = 'AbCdEfGhIjKlMnOpQrStUv';

describe('trackToken', () => {
  it('reads the secret of the recipient page, and nothing else', () => {
    expect(trackToken(`/t/${T}`)).toBe(T);
    expect(trackToken(`/t/${T}/`)).toBe(T);
    for (const no of ['/', '/t/', '/t/short', `/x/${T}`, `/t/${T}/more`, '/trips']) expect(trackToken(no)).toBeNull();
  });
  it('builds the link from the site address', () => {
    expect(trackLink('https://taxi.example.ir', T)).toBe(`https://taxi.example.ir/t/${T}`);
    expect(trackLink('https://taxi.example.ir/', T)).toBe(`https://taxi.example.ir/t/${T}`);
  });
});

describe('isLocalOrigin', () => {
  it('knows an address that only opens on this machine or network', () => {
    for (const local of ['http://localhost:8080', 'http://127.0.0.1', 'http://192.168.1.20:8080', 'http://10.0.0.5', 'http://172.20.1.1', 'http://pc.local']) expect(isLocalOrigin(local)).toBe(true);
    for (const pub of ['https://taxi.example.ir', 'https://8.8.8.8', 'http://172.15.0.1']) expect(isLocalOrigin(pub)).toBe(false);
  });
});

describe('the recipient page texts', () => {
  const v = { status: 'REQUESTED', cancelled: false, deliveredAt: null, deliveryCode: null };
  it('says where the parcel is', () => {
    expect(trackHeadline(v)).toContain('در انتظار');
    expect(trackHeadline({ ...v, status: 'ACCEPTED' })).toContain('می‌رود');
    expect(trackHeadline({ ...v, status: 'ON_TRIP' })).toBe('بستهٔ شما در راه است');
    expect(trackHeadline({ ...v, status: 'ON_TRIP', deliveryCode: '12345' })).toBe('راننده به شما رسیده است');
    expect(trackHeadline({ ...v, status: 'COMPLETED', deliveredAt: 'x' })).toBe('بسته تحویل داده شد');
    expect(trackHeadline({ ...v, status: 'CANCELLED', cancelled: true })).toBe('این ارسال لغو شد');
  });
  it('gives the time to arrive, marking an estimate', () => {
    expect(etaText(null, null)).toBe('');
    expect(etaText(12, false)).toBe(`حدود ${faNumber(12)} دقیقه تا رسیدن`);
    expect(etaText(12, true)).toContain('(تقریبی)');
  });
  it('names the car', () => {
    expect(vehicleText({ brand: 'پژو', model: '۲۰۶', color: 'سفید', plate: '۱۲ ب ۳۴۵ ایران ۶۷' })).toBe('پژو ۲۰۶ سفید — پلاک ۱۲ ب ۳۴۵ ایران ۶۷');
    expect(vehicleText({ brand: null, model: null, color: null, plate: 'ab' })).toBe('پلاک ab');
  });
  it('the message to share holds the link', () => {
    expect(shareMessage('https://x/t/y')).toContain('https://x/t/y');
  });
});
