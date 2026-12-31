import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineMeters, evaluateAttempt, clockInStatus, detectAnomalies, toCsv,
} from '../worker/lib/core.js';

test('haversine: known distances', () => {
  assert.equal(Math.round(haversineMeters(0, 0, 0, 0)), 0);
  // 0.001 degrees latitude ≈ 111 m
  assert.ok(Math.abs(haversineMeters(5.0, 7.0, 5.001, 7.0) - 111) < 2);
  // ~300 m boundary
  assert.ok(haversineMeters(5.0, 7.0, 5.0027, 7.0) > 290);
  assert.ok(haversineMeters(5.0, 7.0, 5.0027, 7.0) < 310);
});

const base = {
  sessionLive: true, codeValid: true, enrolled: true, alreadySignedIn: false,
  distanceM: 50, radiusM: 300, gpsAccuracyM: 10,
  sameDeviceOtherMember: false, passkeyVerified: true, knownDevice: true,
  impossibleTravel: false, burstCount: 0,
};

test('check-in: clean attempt verified', () => {
  const r = evaluateAttempt(base);
  assert.equal(r.decision, 'verified');
  assert.equal(r.riskScore, 0);
});

test('check-in: outside 300m geofence blocked, accuracy tolerance applied', () => {
  assert.equal(evaluateAttempt({ ...base, distanceM: 450 }).decision, 'blocked');
  // 320m away with 30m GPS accuracy is within 300+30
  assert.equal(evaluateAttempt({ ...base, distanceM: 320, gpsAccuracyM: 30 }).decision, 'verified');
});

test('check-in: expired code / not enrolled / duplicate blocked', () => {
  assert.equal(evaluateAttempt({ ...base, codeValid: false }).decision, 'blocked');
  assert.equal(evaluateAttempt({ ...base, enrolled: false }).decision, 'blocked');
  assert.equal(evaluateAttempt({ ...base, alreadySignedIn: true }).decision, 'blocked');
  assert.equal(evaluateAttempt({ ...base, sessionLive: false }).decision, 'blocked');
});

test('check-in: same device for another member flagged with reason', () => {
  const r = evaluateAttempt({ ...base, sameDeviceOtherMember: true });
  assert.equal(r.decision, 'flagged');
  assert.ok(r.reasons[0].includes('Same device'));
});

test('check-in: no passkey flagged; new device alone stays verified', () => {
  assert.equal(evaluateAttempt({ ...base, passkeyVerified: false }).decision, 'flagged');
  assert.equal(evaluateAttempt({ ...base, knownDevice: false }).decision, 'verified');
});

test('clock-in late marking with grace period', () => {
  const at = (h, m) => new Date(Date.UTC(2026, 0, 5, h - 1, m)); // Lagos = UTC+1
  assert.equal(clockInStatus('08:00', 10, at(8, 5)), 'present');
  assert.equal(clockInStatus('08:00', 10, at(8, 30)), 'late');
  assert.equal(clockInStatus(null, 10, at(12, 0)), 'present');
});

function rec(id, member, session, minutes, extra = {}) {
  return {
    id, member_id: member, session_id: session, status: 'verified',
    timestamp: new Date(Date.UTC(2026, 0, 5, 9, minutes)).toISOString(),
    device_signal_hash: null, distance_m: 40, radius_m: 300, ...extra,
  };
}

test('anomaly: same device across members and sessions', () => {
  const records = [
    rec('1', 'a', 's1', 0, { device_signal_hash: 'dev1' }),
    rec('2', 'b', 's1', 1, { device_signal_hash: 'dev1' }),
    rec('3', 'a', 's2', 0, { device_signal_hash: 'dev1' }),
    rec('4', 'b', 's2', 1, { device_signal_hash: 'dev1' }),
  ];
  const insights = detectAnomalies(records);
  const hit = insights.find((i) => i.kind === 'same_device_multiple_members');
  assert.ok(hit);
  assert.ok(hit.summary.includes('possible proxy'));
  assert.equal(hit.evidence.attendanceIds.length, 4);
});

test('anomaly: clean history produces no same-device insight', () => {
  const records = [rec('1', 'a', 's1', 0, { device_signal_hash: 'd1' }),
                   rec('2', 'b', 's1', 5, { device_signal_hash: 'd2' })];
  assert.equal(detectAnomalies(records).filter((i) => i.kind === 'same_device_multiple_members').length, 0);
});

test('anomaly: geofence-edge drift', () => {
  const records = [1, 2, 3, 4].map((n) =>
    rec(String(n), 'a', 's' + n, n * 3, { distance_m: 270 }));
  assert.ok(detectAnomalies(records).some((i) => i.kind === 'geofence_edge_drift'));
});

test('csv escaping', () => {
  const csv = toCsv(['name', 'note'], [{ name: 'Ada "A"', note: 'x,y' }]);
  assert.ok(csv.includes('"Ada ""A"""'));
  assert.ok(csv.includes('"x,y"'));
});
