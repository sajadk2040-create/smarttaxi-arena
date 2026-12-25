import { describe, expect, it } from 'vitest';
import { badgeText, pickTab, pushStateText, pushTestText, urlBase64ToUint8Array } from '../src/notifyUi';

describe('badgeText', () => {
  it('is empty for nothing unread', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(-3)).toBe('');
    expect(badgeText(Number.NaN)).toBe('');
  });
  it('uses Persian digits and caps at 99', () => {
    expect(badgeText(3)).toBe('۳');
    expect(badgeText(99)).toBe('۹۹');
    expect(badgeText(100)).toBe('۹۹+');
  });
});

describe('urlBase64ToUint8Array', () => {
  it('turns a base64url key into bytes, with or without padding', () => {
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]); // - and _ stand for + and /
    expect(Array.from(urlBase64ToUint8Array('AQI'))).toEqual([1, 2]);
  });
});

describe('pushStateText', () => {
  it('says what the switch does, and nothing when push is not available', () => {
    expect(pushStateText('unsupported')).toBe('');
    expect(pushStateText('off')).toContain('حتی وقتی برنامه بسته است');
    expect(pushStateText('on')).toContain('خاموش');
    expect(pushStateText('blocked')).toContain('مسدود');
  });
});

describe('pickTab', () => {
  const driver = ['home', 'drive', 'wallet', 'driver'];
  const passenger = ['home', 'trip', 'wallet', 'driver'];
  const manager = ['home', 'dispatch', 'finance', 'driver'];
  it('opens the screen a notification is about', () => {
    expect(pickTab('OFFER', driver)).toBe('drive');
    expect(pickTab('TRIP_ARRIVED', passenger)).toBe('trip');
    expect(pickTab('MANAGER_ATTENTION', manager)).toBe('dispatch');
    expect(pickTab('BATCH_PROPOSAL', manager)).toBe('dispatch');
    expect(pickTab('DEBT_REMINDER', driver)).toBe('wallet');
    expect(pickTab('DEBT_BLOCKED', driver)).toBe('wallet');
    expect(pickTab('TRIP_DELIVERED', passenger)).toBe('trip');
    expect(pickTab('TRIP_AT_DESTINATION', passenger)).toBe('trip');
    expect(pickTab('DEBT_DIGEST', manager)).toBe('finance');
    expect(pickTab('EXPIRY_REMINDER', driver)).toBe('driver');
  });
  it('a cancelled trip goes to whichever of the two screens the user has', () => {
    expect(pickTab('TRIP_CANCELLED', passenger)).toBe('trip');
    expect(pickTab('TRIP_CANCELLED', driver)).toBe('drive');
  });
  it('opens nothing for an unknown kind or a screen the user does not have', () => {
    expect(pickTab('SOMETHING_NEW', driver)).toBeNull();
    expect(pickTab('MANAGER_ATTENTION', passenger)).toBeNull();
  });
});

describe('pushTestText', () => {
  it('tells apart: not registered, push service silent, partly reached, reached, and failed to ask', () => {
    expect(pushTestText({ devices: 0, sent: 0 })).toContain('ثبت نشده');
    expect(pushTestText({ devices: 2, sent: 0 })).toContain('پاسخ نداد');
    expect(pushTestText({ devices: 2, sent: 1 })).toContain('بعضی');
    expect(pushTestText({ devices: 2, sent: 2 })).toContain('ارسال شد');
    expect(pushTestText(null)).toContain('دوباره');
  });
});
