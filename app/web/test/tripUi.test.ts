import { describe, expect, it } from 'vitest';
import { bookingIso, bookingProblem, deliveryStateText, driverNextStep, estimateRoute, stopLabel, formatDistance, formatCountdown, haversineMeters, isActiveStatus, isMobileNumber, newRequestId, parseDeliveryCode, passengerCanCancel, secondsLeft, statusChangeMessage, tripStatusLabel } from '../src/tripUi';

describe('haversineMeters', () => {
  it('0.1 degree of latitude is about 11.1 km', () => {
    const d = haversineMeters([52.5, 29.5], [52.5, 29.6]);
    expect(d).toBeGreaterThan(11000);
    expect(d).toBeLessThan(11200);
  });
  it('is zero for the same point', () => expect(haversineMeters([52, 29], [52, 29])).toBe(0));
});

describe('estimateRoute', () => {
  it('adds a detour factor and a city speed', () => {
    const r = estimateRoute([52.5, 29.5], [52.5, 29.6]);
    expect(r.distanceMeters).toBeGreaterThan(14000);
    expect(r.distanceMeters).toBeLessThan(14600);
    expect(r.durationMinutes).toBe(Math.ceil(r.distanceMeters / 500));
  });
  it('never returns less than 100 m or 1 minute', () => {
    const r = estimateRoute([52.5, 29.5], [52.5, 29.5]);
    expect(r).toEqual({ distanceMeters: 100, durationMinutes: 1 });
  });
});

describe('offer countdown', () => {
  const now = Date.parse('2026-11-30T10:00:00Z');
  it('counts down and stops at zero', () => {
    expect(secondsLeft('2026-11-30T10:02:00Z', now)).toBe(120);
    expect(secondsLeft('2026-11-30T09:59:00Z', now)).toBe(0);
    expect(secondsLeft(null, now)).toBe(0);
  });
  it('formats as mm:ss in Persian digits', () => {
    expect(formatCountdown(125)).toBe('۰۲:۰۵');
    expect(formatCountdown(0)).toBe('۰۰:۰۰');
  });
});

describe('status rules', () => {
  it('a passenger may cancel only before the driver arrives', () => {
    expect(['REQUESTED', 'ASSIGNED', 'ACCEPTED'].every((s) => passengerCanCancel(s as never))).toBe(true);
    expect(['ARRIVED', 'ON_TRIP', 'COMPLETED', 'CANCELLED'].some((s) => passengerCanCancel(s as never))).toBe(false);
  });
  it('active means not finished', () => {
    expect(isActiveStatus('ON_TRIP')).toBe(true);
    expect(isActiveStatus('COMPLETED')).toBe(false);
    expect(isActiveStatus('CANCELLED')).toBe(false);
  });
  it('the driver gets one next step per status', () => {
    expect(driverNextStep('ACCEPTED')).toBe('arrive');
    expect(driverNextStep('ARRIVED')).toBe('start');
    expect(driverNextStep('ON_TRIP')).toBe('complete');
    expect(driverNextStep('ASSIGNED')).toBeNull();
    expect(driverNextStep('COMPLETED')).toBeNull();
  });
});

describe('newRequestId', () => {
  it('returns a v4 uuid the server accepts', () => {
    expect(newRequestId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('is different every time', () => expect(newRequestId()).not.toBe(newRequestId()));
});

describe('formatDistance', () => {
  it('uses metres below a kilometre and kilometres above', () => {
    expect(formatDistance(850)).toBe('۸۵۰ متر');
    expect(formatDistance(2300)).toBe('۲٫۳ کیلومتر');
  });
});

describe('statusChangeMessage', () => {
  it('stays quiet on first load and when nothing changed', () => {
    expect(statusChangeMessage(null, 'ACCEPTED')).toBeNull();
    expect(statusChangeMessage('ACCEPTED', 'ACCEPTED')).toBeNull();
  });
  it('speaks up for the moments a passenger cares about', () => {
    expect(statusChangeMessage('ASSIGNED', 'ACCEPTED')).toContain('پذیرفت');
    expect(statusChangeMessage('ACCEPTED', 'ARRIVED')).toContain('رسید');
    expect(statusChangeMessage('ON_TRIP', 'COMPLETED')).toContain('پایان');
    expect(statusChangeMessage('REQUESTED', 'CANCELLED')).toContain('لغو');
  });
  it('is quiet for in-between steps', () => {
    expect(statusChangeMessage('REQUESTED', 'ASSIGNED')).toBeNull();
    expect(statusChangeMessage('ARRIVED', 'ON_TRIP')).toBeNull();
    expect(statusChangeMessage('ASSIGNED', 'REQUESTED')).toBeNull();
  });
});

describe('booking helpers', () => {
  it('turns a Tehran date and time into an absolute instant', () => {
    expect(bookingIso('2026-12-05', '08:00')).toBe('2026-12-05T04:30:00.000Z');
    expect(bookingIso('', '08:00')).toBe('');
    expect(bookingIso('2026-12-05', '')).toBe('');
  });
  it('explains why a time cannot be booked', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    expect(bookingProblem('', now)).not.toBe('');
    expect(bookingProblem('2026-12-05T00:10:00Z', now)).toContain('دقیقه جلوتر');
    expect(bookingProblem('2026-12-20T00:00:00Z', now)).toContain('روز آینده');
    expect(bookingProblem('2026-12-05T02:00:00Z', now)).toBe('');
  });
  it('a booking can be cancelled by the passenger', () => {
    expect(passengerCanCancel('SCHEDULED')).toBe(true);
    expect(tripStatusLabel.SCHEDULED).toBeTruthy();
  });
});

describe('delivery code and recipient', () => {
  it('reads a five-digit code typed with Persian digits or spaces', () => {
    expect(parseDeliveryCode('12345')).toBe('12345');
    expect(parseDeliveryCode('۱۲۳۴۵')).toBe('12345');
    expect(parseDeliveryCode(' ۱ ۲ ۳ ۴ ۵ ')).toBe('12345');
    expect(parseDeliveryCode('1234')).toBeNull();
    expect(parseDeliveryCode('123456')).toBeNull();
    expect(parseDeliveryCode('12a45')).toBeNull();
  });
  it('knows an Iranian mobile number however it is typed', () => {
    for (const ok of ['09123456789', '9123456789', '+989123456789', '۰۹۱۲۳۴۵۶۷۸۹', '0912 345 6789', '0912-345-6789']) expect(isMobileNumber(ok)).toBe(true);
    for (const bad of ['', '12345', '0212345678', '091234567', '091234567890']) expect(isMobileNumber(bad)).toBe(false);
  });
  it('tells the sender where the delivery stands', () => {
    expect(deliveryStateText({ tripType: 'ONE_WAY' })).toBe('');
    expect(deliveryStateText({ tripType: 'DELIVERY', recipientName: 'رضایی' })).toContain('پیوند پیگیری');
    expect(deliveryStateText({ tripType: 'DELIVERY', recipientName: 'رضایی', deliveryArrivedAt: 'x' })).toContain('پیامک شد');
    expect(deliveryStateText({ tripType: 'DELIVERY', recipientName: 'رضایی', deliveryArrivedAt: 'x', deliveryCode: '12345' })).toContain('گوشی هوشمند ندارد');
    expect(deliveryStateText({ tripType: 'DELIVERY', recipientName: 'رضایی', deliveredAt: 'x' })).toContain('تحویل با موفقیت انجام شد');
  });
});

describe('stopLabel', () => {
  it('says what to do at each stop of the round', () => {
    expect(stopLabel({ kind: 'PICKUP', title: 'میدان', recipientName: null })).toBe('بارگیری بسته از میدان');
    expect(stopLabel({ kind: 'DROPOFF', title: 'فرودگاه', recipientName: 'رضایی' })).toBe('تحویل بسته در فرودگاه به رضایی');
    expect(stopLabel({ kind: 'DROPOFF', title: 'فرودگاه', recipientName: null })).toBe('تحویل بسته در فرودگاه');
  });
});

