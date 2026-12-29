// Pure Attendix decision logic — no I/O, fully unit-testable.
// Shared by the Workers API and the test suite.

export const DEFAULT_RADIUS_M = 300;

/** Haversine distance in metres. */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Evaluate one sign-in attempt (spec Section 7 rule engine).
 * input: {
 *   codeValid, sessionLive, enrolled, alreadySignedIn,
 *   distanceM, radiusM, gpsAccuracyM,
 *   sameDeviceOtherMember, passkeyVerified, knownDevice,
 *   impossibleTravel, burstCount
 * }
 * Returns { decision: 'verified'|'flagged'|'blocked', riskScore, reasons[] }
 */
export function evaluateAttempt(input) {
  const reasons = [];
  let risk = 0;
  const radius = input.radiusM ?? DEFAULT_RADIUS_M;
  const accuracy = input.gpsAccuracyM ?? 0;

  // Hard rules -> blocked
  if (input.sessionLive === false) reasons.push('Session is not live');
  if (input.codeValid === false) reasons.push('Expired or invalid session code');
  if (input.enrolled === false)
    reasons.push('Member is not registered for this course/session');
  if (input.alreadySignedIn) reasons.push('Already signed in for this session');
  if (
    typeof input.distanceM === 'number' &&
    input.distanceM > radius + accuracy
  ) {
    reasons.push(
      `Outside venue area (${Math.round(input.distanceM)} m away, allowed ${radius} m plus GPS accuracy)`,
    );
  }
  if (reasons.length > 0) return { decision: 'blocked', riskScore: 100, reasons };

  // Soft rules -> risk points
  if (input.sameDeviceOtherMember) {
    risk += 60;
    reasons.push('Same device already signed in for another member in this session');
  }
  if (!input.passkeyVerified) {
    risk += 40;
    reasons.push('Passkey (fingerprint/face) not verified');
  }
  if (input.knownDevice === false) {
    risk += 25;
    reasons.push('New device for this member');
  }
  if (accuracy > 100) {
    risk += 15;
    reasons.push('Low location accuracy');
  }
  if (input.impossibleTravel) {
    risk += 50;
    reasons.push('Signed in at a distant venue very recently (possible impossible travel)');
  }
  if ((input.burstCount ?? 0) >= 3) {
    risk += 30;
    reasons.push('Several sign-ins from this device within one minute');
  }

  return {
    decision: risk >= 40 ? 'flagged' : 'verified',
    riskScore: Math.min(risk, 100),
    reasons,
  };
}

/** Late check for company clock-in. shiftStart 'HH:MM', at = Date. */
export function clockInStatus(shiftStart, graceMinutes, at) {
  if (!shiftStart) return 'present';
  const [h, m] = shiftStart.split(':').map(Number);
  const start = new Date(at);
  start.setHours(h, m, 0, 0);
  const lateAfter = start.getTime() + (graceMinutes ?? 10) * 60000;
  return at.getTime() > lateAfter ? 'late' : 'present';
}

/**
 * Deterministic anomaly detection over attendance history.
 * records: [{id, member_id, session_id, timestamp, status, device_signal_hash,
 *            distance_m, radius_m}]  (radius_m optional per record)
 * Every insight cites evidence ids and uses possible/review wording.
 * No insight claims proof; a human decides.
 */
export function detectAnomalies(records) {
  const insights = [];
  const usable = records.filter((r) => r.status !== 'blocked');

  // 1. Same device used by multiple members, repeatedly
  const byDevice = groupBy(usable.filter((r) => r.device_signal_hash), 'device_signal_hash');
  for (const [device, rows] of Object.entries(byDevice)) {
    const members = [...new Set(rows.map((r) => r.member_id))];
    const sessions = [...new Set(rows.map((r) => r.session_id).filter(Boolean))];
    if (members.length >= 2 && sessions.length >= 2) {
      insights.push({
        kind: 'same_device_multiple_members',
        severity: sessions.length >= 4 ? 'urgent' : 'review',
        title: 'Possible proxy sign-in: one device, several members',
        summary: `The same device signed in for ${members.length} different members across ${sessions.length} sessions. This may be a shared phone, or possible proxy sign-in — please review the cited records.`,
        evidence: { attendanceIds: rows.map((r) => r.id), memberIds: members, sessionIds: sessions, deviceSignalHash: device },
      });
    }
  }

  // 2. Possible proxy pair: two members repeatedly within 60s in same sessions
  const bySession = groupBy(usable.filter((r) => r.session_id), 'session_id');
  const pairCounts = new Map();
  for (const [sessionId, rows] of Object.entries(bySession)) {
    const sorted = [...rows].sort((a, b) => ts(a) - ts(b));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (ts(sorted[j]) - ts(sorted[i]) > 60000) break;
        if (sorted[i].member_id === sorted[j].member_id) continue;
        const key = [sorted[i].member_id, sorted[j].member_id].sort().join('|');
        const entry = pairCounts.get(key) ?? { sessions: new Set(), ids: [] };
        entry.sessions.add(sessionId);
        entry.ids.push(sorted[i].id, sorted[j].id);
        pairCounts.set(key, entry);
      }
    }
  }
  for (const [key, entry] of pairCounts) {
    if (entry.sessions.size >= 3) {
      insights.push({
        kind: 'possible_proxy_pair',
        severity: 'review',
        title: 'Possible proxy pair: sign-ins always seconds apart',
        summary: `Two members signed in within 60 seconds of each other in ${entry.sessions.size} sessions. They may simply arrive together — review before drawing any conclusion.`,
        evidence: { attendanceIds: [...new Set(entry.ids)], memberIds: key.split('|'), sessionIds: [...entry.sessions] },
      });
    }
  }

  // 3. Geofence-edge drift: consistently near the radius edge
  const byMember = groupBy(usable.filter((r) => typeof r.distance_m === 'number'), 'member_id');
  for (const [memberId, rows] of Object.entries(byMember)) {
    if (rows.length < 4) continue;
    const edge = rows.filter((r) => {
      const radius = r.radius_m ?? DEFAULT_RADIUS_M;
      return r.distance_m > radius * 0.8 && r.distance_m <= radius + 50;
    });
    if (edge.length / rows.length >= 0.75) {
      insights.push({
        kind: 'geofence_edge_drift',
        severity: 'info',
        title: 'Sign-ins consistently near the geofence edge',
        summary: `A member signed in near the edge of the allowed area in ${edge.length} of ${rows.length} sessions. This can happen at large venues; review only if other signals agree.`,
        evidence: { attendanceIds: edge.map((r) => r.id), memberIds: [memberId] },
      });
    }
  }

  // 4. Sudden behaviour change: long absence then perfect run (or reverse)
  const allSessions = [...new Set(records.map((r) => r.session_id).filter(Boolean))];
  if (allSessions.length >= 6) {
    const sessionOrder = allSessions
      .map((id) => ({ id, t: Math.min(...records.filter((r) => r.session_id === id).map(ts)) }))
      .sort((a, b) => a.t - b.t)
      .map((s) => s.id);
    const presentByMember = new Map();
    for (const r of usable) {
      if (!presentByMember.has(r.member_id)) presentByMember.set(r.member_id, new Set());
      if (r.session_id) presentByMember.get(r.member_id).add(r.session_id);
    }
    for (const [memberId, present] of presentByMember) {
      const seq = sessionOrder.map((id) => present.has(id));
      const firstHalf = seq.slice(0, Math.floor(seq.length / 2));
      const secondHalf = seq.slice(Math.floor(seq.length / 2));
      const rate = (a) => a.filter(Boolean).length / a.length;
      if (rate(firstHalf) <= 0.25 && rate(secondHalf) >= 0.9) {
        insights.push({
          kind: 'sudden_behaviour_change',
          severity: 'info',
          title: 'Attendance pattern changed suddenly',
          summary: `A member attended rarely in earlier sessions and almost always in recent ones. This may reflect a genuine change; review only alongside other signals.`,
          evidence: { attendanceIds: usable.filter((r) => r.member_id === memberId).map((r) => r.id), memberIds: [memberId], sessionIds: sessionOrder },
        });
      }
    }
  }

  // 5. Time clustering: always in final minutes is approximated by
  //    sign-ins clustered within the same 2-minute band across sessions.
  for (const [memberId, rows] of Object.entries(byMember)) {
    if (rows.length < 5) continue;
    const minutes = rows.map((r) => new Date(ts(r)).getMinutes());
    const band = Math.max(...minutes) - Math.min(...minutes);
    if (band <= 2) {
      insights.push({
        kind: 'time_clustering',
        severity: 'info',
        title: 'Sign-in times cluster tightly',
        summary: `A member's sign-ins fall within a ${band + 1}-minute band across ${rows.length} sessions. Regular routines can cause this; it is a review prompt, not proof of anything.`,
        evidence: { attendanceIds: rows.map((r) => r.id), memberIds: [memberId] },
      });
    }
  }

  return insights;
}

function groupBy(rows, key) {
  const out = {};
  for (const r of rows) (out[r[key]] ??= []).push(r);
  return out;
}
function ts(r) {
  return new Date(r.timestamp).getTime();
}

/** CSV escaping + building for reports. */
export function toCsv(headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n') + '\n';
}
