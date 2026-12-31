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

/**
 * Nigeria time helpers. The Worker runs in UTC; Attendix organisations are
 * Nigerian, so shift times and "today" are Africa/Lagos (UTC+1, no DST).
 * Stored timestamps stay UTC; only interpretation is Lagos.
 */
export const LAGOS_OFFSET_MS = 60 * 60000;
export function lagosDateString(at = new Date()) {
  return new Date(at.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
}
/** Lagos calendar date ('YYYY-MM-DD') for a stored UTC timestamp string. */
export function lagosDateOfTimestamp(ts) {
  const d = new Date(String(ts).replace(' ', 'T') + (String(ts).includes('T') || String(ts).endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? String(ts).slice(0, 10) : lagosDateString(d);
}

/** Late check for company check-in. shiftStart 'HH:MM' Lagos time, at = Date. */
export function clockInStatus(shiftStart, graceMinutes, at) {
  if (!shiftStart) return 'present';
  const [h, m] = shiftStart.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 'present';
  const lagos = new Date(at.getTime() + LAGOS_OFFSET_MS);
  const atMinutes = lagos.getUTCHours() * 60 + lagos.getUTCMinutes()
    + lagos.getUTCSeconds() / 60;
  let diff = atMinutes - (h * 60 + m);
  // Night shift: 00:30 check-in for a 22:00 shift is 2.5h after start,
  // not 21.5h early.
  if (diff < -720) diff += 1440;
  return diff > (graceMinutes ?? 10) ? 'late' : 'present';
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

/**
 * Attendance analytics insights from whatever data exists — institution or
 * company. Pure and deterministic: every number is computed from the input
 * rows, titles are stable (so dismissals stick), evidence cites real ids.
 * input: { organisationType, members, groups, sessions, records,
 *          enrollments, teamMembers, now }
 *   members: [{id,name,external_id,credential_id}]
 *   groups:  courses or teams [{id,name,memberCount}]
 *   sessions:[{id,course_id,team_id,is_active,start_time}]
 *   records: attendance rows [{id,member_id,session_id,timestamp,status,kind,
 *            device_signal_hash,passkey_verified,reviewed_by}]
 */
export function buildAnalyticsInsights(input) {
  const now = input.now ? new Date(input.now).getTime() : Date.now();
  const institution = input.organisationType !== 'company';
  const memberWord = institution ? 'students' : 'staff';
  const groupWord = institution ? 'courses' : 'teams';
  const members = input.members ?? [];
  const groups = input.groups ?? [];
  const sessions = input.sessions ?? [];
  const records = input.records ?? [];
  const enrollments = input.enrollments ?? [];
  const teamMembers = input.teamMembers ?? [];
  const usable = records.filter((r) => r.status !== 'blocked');
  const insights = [];
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const memberName = new Map(members.map((m) => [m.id, m.name]));

  if (!members.length && !records.length && !sessions.length) {
    return [{
      kind: 'not_enough_data',
      severity: 'info',
      title: 'Not enough data yet for insights',
      summary: `No ${memberWord}, sessions or attendance records yet. Once ${memberWord} register and sign in, this panel will show attendance summaries, ${memberWord} who may need follow-up, ${groupWord} with low turnout, recent trends and possible proxy patterns for human review.`,
      evidence: { members: 0, sessions: 0, attendanceRecords: 0 },
    }];
  }

  // Flagged records awaiting human review
  const flagged = records.filter((r) => r.status === 'flagged' && !r.reviewed_by);
  if (flagged.length) {
    insights.push({
      kind: 'flagged_awaiting_review',
      severity: flagged.length >= 5 ? 'urgent' : 'review',
      title: 'Flagged records awaiting review',
      summary: `${flagged.length} flagged ${flagged.length === 1 ? 'record is' : 'records are'} waiting for a human decision. Flagged means a signal needs checking — it is not proof of proxy sign-in.`,
      evidence: { attendanceIds: flagged.slice(0, 20).map((r) => r.id), flaggedCount: flagged.length },
    });
  }

  // Per-member attendance position
  const sessionCourse = new Map(sessions.map((s) => [s.id, s.course_id]));
  const attendedSessions = new Map(); // memberId -> Set(sessionId)
  const recordCount = new Map();
  const lastSeen = new Map();
  for (const r of usable) {
    recordCount.set(r.member_id, (recordCount.get(r.member_id) ?? 0) + 1);
    if (r.session_id) {
      if (!attendedSessions.has(r.member_id)) attendedSessions.set(r.member_id, new Set());
      attendedSessions.get(r.member_id).add(r.session_id);
    }
    const t = ts(r);
    if (!lastSeen.has(r.member_id) || t > lastSeen.get(r.member_id)) lastSeen.set(r.member_id, t);
  }

  if (institution) {
    const sessionsByCourse = groupBy(sessions.filter((s) => s.course_id), 'course_id');
    const coursesByMember = new Map();
    for (const e of enrollments) {
      if (!coursesByMember.has(e.member_id)) coursesByMember.set(e.member_id, new Set());
      coursesByMember.get(e.member_id).add(e.course_id);
    }
    const positions = members.map((m) => {
      const courseIds = coursesByMember.get(m.id) ?? new Set();
      const expectedSessions = [...courseIds].flatMap((c) => (sessionsByCourse[c] ?? []).map((s) => s.id));
      const attended = expectedSessions.filter((id) => attendedSessions.get(m.id)?.has(id)).length;
      return { member: m, expected: expectedSessions.length, attended, rate: pct(attended, expectedSessions.length) };
    }).filter((p) => p.expected >= 1);

    const atRisk = positions.filter((p) => p.rate < 50)
      .sort((a, b) => a.rate - b.rate || b.expected - a.expected).slice(0, 5);
    if (atRisk.length) {
      insights.push({
        kind: 'members_low_attendance',
        severity: atRisk.some((p) => p.attended === 0) ? 'review' : 'info',
        title: 'Students with low attendance — possible follow-up',
        summary: atRisk.map((p) =>
          `${p.member.name} attended ${p.attended} of ${p.expected} sessions for their enrolled courses (${p.rate}%)`).join('; ')
          + '. Low attendance can have many causes; consider a supportive follow-up before any conclusion.',
        evidence: {
          members: atRisk.map((p) => ({
            memberId: p.member.id, name: p.member.name, externalId: p.member.external_id,
            attended: p.attended, expectedSessions: p.expected, attendancePercent: p.rate,
          })),
        },
      });
    }
    const strong = positions.filter((p) => p.expected >= 2 && p.rate >= 75)
      .sort((a, b) => b.rate - a.rate || b.attended - a.attended).slice(0, 5);
    if (strong.length) {
      insights.push({
        kind: 'members_strong_attendance',
        severity: 'info',
        title: 'Students with strong attendance',
        summary: strong.map((p) =>
          `${p.member.name} attended ${p.attended} of ${p.expected} sessions (${p.rate}%)`).join('; ') + '.',
        evidence: {
          members: strong.map((p) => ({
            memberId: p.member.id, name: p.member.name, externalId: p.member.external_id,
            attended: p.attended, expectedSessions: p.expected, attendancePercent: p.rate,
          })),
        },
      });
    }
  } else if (records.some((r) => r.kind === 'clock_in')) {
    const clockIns = usable.filter((r) => r.kind === 'clock_in');
    const lastClockIn = new Map();
    for (const r of clockIns) {
      const t = ts(r);
      if (!lastClockIn.has(r.member_id) || t > lastClockIn.get(r.member_id)) lastClockIn.set(r.member_id, t);
    }
    const stale = members.map((m) => ({ member: m, last: lastClockIn.get(m.id) ?? null }))
      .filter((p) => !p.last || now - p.last > 14 * 86400000)
      .sort((a, b) => (a.last ?? 0) - (b.last ?? 0)).slice(0, 5);
    if (stale.length) {
      insights.push({
        kind: 'members_low_attendance',
        severity: 'review',
        title: 'Staff with no recent check-in — possible follow-up',
        summary: stale.map((p) => p.last
          ? `${p.member.name} last checked in on ${new Date(p.last).toISOString().slice(0, 10)}`
          : `${p.member.name} has never checked in`).join('; ')
          + '. This may reflect leave, shift patterns or a recording gap; please review.',
        evidence: {
          members: stale.map((p) => ({
            memberId: p.member.id, name: p.member.name, externalId: p.member.external_id,
            lastClockIn: p.last ? new Date(p.last).toISOString() : null,
          })),
        },
      });
    }
    const late = clockIns.filter((r) => r.status === 'late');
    if (late.length) {
      insights.push({
        kind: 'late_clock_ins',
        severity: pct(late.length, clockIns.length) >= 30 ? 'review' : 'info',
        title: 'Late check-ins',
        summary: `${late.length} of ${clockIns.length} check-ins (${pct(late.length, clockIns.length)}%) were marked late against shift start. Review shift times and grace periods before drawing conclusions about individuals.`,
        evidence: { attendanceIds: late.slice(0, 20).map((r) => r.id), lateCount: late.length, checkInCount: clockIns.length },
      });
    }
  }

  // Course / team turnout
  const turnout = groups.map((g) => {
    if (institution) {
      const groupSessions = sessions.filter((s) => s.course_id === g.id);
      const expected = groupSessions.length * (g.memberCount ?? 0);
      const actual = new Set(usable
        .filter((r) => r.session_id && sessionCourse.get(r.session_id) === g.id)
        .map((r) => `${r.member_id}|${r.session_id}`)).size;
      return { group: g, sessions: groupSessions.length, expected, actual, rate: pct(actual, expected) };
    }
    const memberIds = new Set(teamMembers.filter((t) => t.team_id === g.id).map((t) => t.member_id));
    const recent = new Set(usable
      .filter((r) => r.kind === 'clock_in' && memberIds.has(r.member_id) && now - ts(r) <= 30 * 86400000)
      .map((r) => r.member_id)).size;
    return { group: g, sessions: 0, expected: g.memberCount ?? 0, actual: recent, rate: pct(recent, g.memberCount ?? 0) };
  }).filter((t) => t.expected >= 1 && (institution ? t.sessions >= 1 : true));
  const lowTurnout = turnout.filter((t) => t.rate < 50).sort((a, b) => a.rate - b.rate).slice(0, 5);
  if (lowTurnout.length) {
    insights.push({
      kind: 'groups_low_turnout',
      severity: 'review',
      title: institution ? 'Courses with low turnout' : 'Teams with low recent check-in turnout',
      summary: lowTurnout.map((t) => institution
        ? `${t.group.name}: ${t.actual} attendances from ${t.sessions} session(s) with ${t.group.memberCount} enrolled (${t.rate}% of possible)`
        : `${t.group.name}: ${t.actual} of ${t.expected} staff checked in during the last 30 days (${t.rate}%)`).join('; ')
        + '. Check timetabling, session setup and recording before concluding engagement is low.',
      evidence: {
        groups: lowTurnout.map((t) => ({
          groupId: t.group.id, name: t.group.name, sessions: t.sessions,
          memberCount: t.group.memberCount ?? 0, actual: t.actual, expected: t.expected, turnoutPercent: t.rate,
        })),
      },
    });
  }

  // Stale open sessions
  const staleSessions = sessions.filter((s) =>
    s.is_active && now - new Date(s.start_time).getTime() > 12 * 3600000);
  if (staleSessions.length) {
    insights.push({
      kind: 'stale_open_sessions',
      severity: 'review',
      title: 'Sessions still open from earlier',
      summary: `${staleSessions.length} session(s) are still marked open more than 12 hours after starting (oldest started ${String(staleSessions.map((s) => s.start_time).sort()[0]).slice(0, 10)}). Ending stale sessions keeps attendance reports and live boards accurate.`,
      evidence: { sessionIds: staleSessions.slice(0, 20).map((s) => s.id), staleCount: staleSessions.length },
    });
  }

  // Overall summary — always when any data exists
  const byStatus = {};
  for (const r of records) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const attendedMembers = new Set(usable.map((r) => r.member_id)).size;
  insights.push({
    kind: 'attendance_summary',
    severity: 'info',
    title: 'Attendance summary',
    summary: records.length
      ? `${records.length} attendance record(s) across ${sessions.length} session(s); ${attendedMembers} of ${members.length} ${memberWord} have at least one record. Breakdown: `
        + Object.entries(byStatus).map(([s, n]) => `${s} ${n}`).join(', ') + '.'
      : `${members.length} ${memberWord} registered and ${sessions.length} session(s) created, but no attendance records yet. Insights will build as sign-ins are recorded.`,
    evidence: {
      attendanceRecords: records.length, sessions: sessions.length, members: members.length,
      membersWithRecords: attendedMembers, byStatus,
      groups: groups.length, enrollments: enrollments.length,
    },
  });

  // Recent activity trend
  if (records.length >= 3) {
    const day = 86400000;
    const inWindow = (from, to) => usable.filter((r) => now - ts(r) >= from && now - ts(r) < to).length;
    const last7 = inWindow(0, 7 * day), prev7 = inWindow(7 * day, 14 * day);
    const last30 = inWindow(0, 30 * day), prev30 = inWindow(30 * day, 60 * day);
    const latest = Math.max(...usable.map(ts));
    insights.push({
      kind: 'recent_activity_trend',
      severity: last30 === 0 ? 'review' : 'info',
      title: 'Recent activity trend',
      summary: last30 === 0
        ? `No attendance recorded in the last 30 days; the most recent record is from ${new Date(latest).toISOString().slice(0, 10)}. If classes or shifts are running, check that sessions are being opened and sign-ins recorded.`
        : `${last7} record(s) in the last 7 days (previous 7 days: ${prev7}); ${last30} in the last 30 days (previous 30 days: ${prev30}).`,
      evidence: { last7Days: last7, previous7Days: prev7, last30Days: last30, previous30Days: prev30, latestRecordAt: new Date(latest).toISOString() },
    });
  }

  // Data quality / signal coverage — honest limits on proxy detection
  if (records.length) {
    const manual = records.filter((r) => r.status === 'manual' || r.is_manual_override).length;
    const noDevice = records.filter((r) => !r.device_signal_hash).length;
    const passkey = records.filter((r) => r.passkey_verified).length;
    const noCredential = members.filter((m) => !m.credential_id).length;
    if (pct(manual, records.length) >= 50 || pct(noDevice, records.length) >= 50 || passkey === 0) {
      insights.push({
        kind: 'data_quality_signals',
        severity: 'info',
        title: 'Verification signals are limited in current records',
        summary: `${manual} of ${records.length} records are manual, ${noDevice} have no device signal, and ${passkey} were passkey-verified; ${members.length - noCredential} of ${members.length} ${memberWord} have a passkey enrolled. Proxy-pattern detection needs device and passkey signals, so treat the absence of anomaly insights as limited evidence, not proof that no proxy sign-in occurred.`,
        evidence: {
          attendanceRecords: records.length, manualRecords: manual, recordsWithoutDeviceSignal: noDevice,
          passkeyVerifiedRecords: passkey, membersWithoutPasskey: noCredential, members: members.length,
        },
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

/** Preset reasons a lecturer/manager must state for a manual bypass. */
export const BYPASS_REASONS = [
  'No device / phone',
  'Injury / medical',
  'Application or device failure',
  'Approved absence / off-site',
  'ID card checked in hall',
  'Other',
];

/**
 * Resolve a manual-bypass reason from { reasonPreset, reasonDetail, reason }.
 * A preset is required by the UI; a plain legacy `reason` string is still
 * accepted for older clients. "Other" requires free-text detail.
 * Returns { ok:true, preset, detail, stored } or { ok:false, error }.
 */
export function resolveBypassReason(body = {}) {
  const preset = typeof body.reasonPreset === 'string' ? body.reasonPreset.trim() : '';
  const detail = typeof body.reasonDetail === 'string' ? body.reasonDetail.trim() : '';
  const legacy = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (preset) {
    if (!BYPASS_REASONS.includes(preset)) {
      return { ok: false, error: `Choose a bypass reason: ${BYPASS_REASONS.join('; ')}` };
    }
    if (preset === 'Other' && !detail) {
      return { ok: false, error: 'State the reason for this manual bypass (Other requires detail)' };
    }
    return { ok: true, preset, detail, stored: detail ? `${preset} — ${detail}` : preset };
  }
  if (legacy) return { ok: true, preset: null, detail: legacy, stored: legacy };
  return { ok: false, error: 'A reason is required for manual bypass — choose one (e.g. No device / phone, Injury / medical, Application or device failure)' };
}

/**
 * Parse a member personal-ID QR payload (JSON string or object) as printed
 * on the digital ID card. Returns { memberId, organisationId, externalId }
 * or null when it is not an Attendix member card.
 */
export function parseMemberQr(payload) {
  let data = payload;
  if (typeof payload === 'string') {
    try { data = JSON.parse(payload.trim()); } catch { return null; }
  }
  if (!data || typeof data !== 'object') return null;
  if (data.attendix !== 'member' || !data.memberId) return null;
  return {
    memberId: String(data.memberId),
    organisationId: data.organisationId ? String(data.organisationId) : null,
    externalId: data.externalId ? String(data.externalId) : null,
  };
}

const ATTENDED_STATUSES = ['verified', 'present', 'late', 'manual'];

/**
 * Class / department (or team / unit) attendance analysis.
 * input: {
 *   scopeType, scopeName, threshold (default 75),
 *   members: [{id,name,externalId,departmentName}],
 *   events: [{id,label,timestamp}]  // sessions held, or observed workdays
 *   expectedByMember: {memberId: [eventId,...]},
 *   records: [{memberId,eventId,status,overrideReason,isManual,timestamp}]
 * }
 * Deterministic, evidence-based; advice uses possible/review wording and
 * never claims proof or recommends automatic punishment.
 */
export function buildAnalysis(input) {
  const threshold = Math.min(100, Math.max(1, Number(input.threshold) || 75));
  const members = input.members ?? [];
  const events = [...(input.events ?? [])].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const eventIds = new Set(events.map((e) => e.id));
  const records = (input.records ?? []).filter((r) => eventIds.has(r.eventId));
  const byMember = groupBy(records, 'memberId');
  const counts = { verified: 0, present: 0, late: 0, flagged: 0, blocked: 0, manual: 0 };
  for (const r of records) if (r.status in counts) counts[r.status] += 1;

  const rows = members.map((m) => {
    const expected = (input.expectedByMember?.[m.id] ?? events.map((e) => e.id))
      .filter((id) => eventIds.has(id));
    const mine = byMember[m.id] ?? [];
    const attendedEvents = new Set(mine.filter((r) => ATTENDED_STATUSES.includes(r.status)).map((r) => r.eventId));
    const attended = expected.filter((id) => attendedEvents.has(id)).length;
    const pct = expected.length ? Math.round((attended / expected.length) * 1000) / 10 : null;
    let streak = 0;
    for (let i = expected.length - 1; i >= 0; i -= 1) {
      if (attendedEvents.has(expected[i])) break;
      streak += 1;
    }
    return {
      memberId: m.id, name: m.name, externalId: m.externalId,
      departmentName: m.departmentName ?? null,
      expected: expected.length, attended,
      absent: expected.length - attended,
      late: mine.filter((r) => r.status === 'late').length,
      flagged: mine.filter((r) => r.status === 'flagged').length,
      manual: mine.filter((r) => r.status === 'manual' || r.isManual).length,
      attendancePct: pct, absenceStreak: streak,
      atRisk: pct !== null && pct < threshold,
      notAttending: expected.length > 0 && (attended === 0 || streak >= 3),
      strong: pct !== null && pct >= 90,
    };
  }).sort((a, b) => (a.attendancePct ?? 101) - (b.attendancePct ?? 101) || a.name.localeCompare(b.name));

  const scored = rows.filter((r) => r.attendancePct !== null);
  const averagePct = scored.length
    ? Math.round((scored.reduce((s, r) => s + r.attendancePct, 0) / scored.length) * 10) / 10 : null;
  const buckets = [
    { label: '90–100%', min: 90, max: 100.01 }, { label: '75–89%', min: 75, max: 90 },
    { label: '50–74%', min: 50, max: 75 }, { label: '25–49%', min: 25, max: 50 },
    { label: '0–24%', min: 0, max: 25 },
  ].map((b) => ({ label: b.label, count: scored.filter((r) => r.attendancePct >= b.min && r.attendancePct < b.max).length }));

  const trend = events.map((e) => {
    const expectedHere = members.filter((m) =>
      (input.expectedByMember?.[m.id] ?? events.map((x) => x.id)).includes(e.id)).length;
    const presentHere = new Set(records
      .filter((r) => r.eventId === e.id && ATTENDED_STATUSES.includes(r.status))
      .map((r) => r.memberId)).size;
    return {
      eventId: e.id, label: e.label, timestamp: e.timestamp,
      expected: expectedHere, present: presentHere,
      attendancePct: expectedHere ? Math.round((presentHere / expectedHere) * 1000) / 10 : null,
    };
  });

  const manualRecords = records.filter((r) => r.status === 'manual' || r.isManual);
  const reasonCounts = {};
  for (const r of manualRecords) {
    const key = String(r.overrideReason ?? 'No reason recorded').split(' — ')[0].trim() || 'No reason recorded';
    reasonCounts[key] = (reasonCounts[key] ?? 0) + 1;
  }
  const manualByReason = Object.entries(reasonCounts)
    .map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);

  const atRisk = rows.filter((r) => r.atRisk);
  const notAttending = rows.filter((r) => r.notAttending);
  const strong = rows.filter((r) => r.strong);
  const totalExpected = rows.reduce((s, r) => s + r.expected, 0);
  const manualRate = totalExpected ? Math.round((manualRecords.length / totalExpected) * 1000) / 10 : 0;

  const advice = [];
  if (!events.length || !members.length) {
    advice.push({ audience: 'staff', title: 'Not enough data yet',
      detail: 'Hold sessions (or record check-ins) for this group first; analysis and advice appear once attendance records exist.' });
  } else {
    if (atRisk.length) advice.push({ audience: 'staff',
      title: `${atRisk.length} ${atRisk.length === 1 ? 'person is' : 'people are'} below the ${threshold}% threshold — possible exam-eligibility risk`,
      detail: `Follow up individually with: ${atRisk.slice(0, 10).map((r) => `${r.name} (${r.attendancePct}%)`).join(', ')}${atRisk.length > 10 ? ` and ${atRisk.length - 10} more` : ''}. Check for genuine barriers (health, timetable clash, device access) before any decision.` });
    if (notAttending.length) advice.push({ audience: 'staff',
      title: `${notAttending.length} not attending recently`,
      detail: `${notAttending.slice(0, 10).map((r) => `${r.name} (absent last ${r.absenceStreak})`).join(', ')}${notAttending.length > 10 ? ` and ${notAttending.length - 10} more` : ''}. Consider a welfare check or department follow-up; absence alone does not prove disengagement.` });
    if (counts.flagged) advice.push({ audience: 'staff', title: `Review ${counts.flagged} flagged record(s)`,
      detail: 'Flagged sign-ins are not counted as confirmed attendance here. Accept or reject each with a note so percentages reflect your decision.' });
    if (manualRecords.length && manualRate >= 10) advice.push({ audience: 'staff',
      title: `Manual bypass is ${manualRate}% of expected attendance — review the pattern`,
      detail: `Reasons recorded: ${manualByReason.map((r) => `${r.reason} (${r.count})`).join(', ')}. A high rate may mean device/access problems worth fixing, or bypass being used too freely — review, do not assume misuse.` });
    if (averagePct !== null && averagePct < threshold) advice.push({ audience: 'staff',
      title: `Group average ${averagePct}% is below the ${threshold}% threshold`,
      detail: 'Consider timetable/venue checks, reminders before sessions, and a make-up or revision session. Share the attendance expectation clearly with the group.' });
    if (strong.length) advice.push({ audience: 'staff', title: `${strong.length} strong attender(s) at 90%+`,
      detail: `Recognise consistent attendance (${strong.slice(0, 5).map((r) => r.name).join(', ')}${strong.length > 5 ? '…' : ''}); positive recognition supports the habit for the whole group.` });
    advice.push({ audience: 'students', title: 'Advice you can share with the group',
      detail: `Attendance below ${threshold}% may affect exam eligibility. If you have no phone, present your printed ID card QR for the lecturer to scan. If injury, illness or app failure stops you signing in, tell the lecturer the same day so a manual bypass with reason can be recorded.` });
  }

  return {
    scopeType: input.scopeType, scopeName: input.scopeName, threshold,
    modelGenerated: false,
    note: 'Deterministic analysis computed from attendance records. It flags possible risk for human review; it does not prove proxy sign-in and recommends no automatic punishment.',
    summary: {
      members: members.length, eventsHeld: events.length, averagePct,
      counts, absentTotal: rows.reduce((s, r) => s + r.absent, 0),
      atRiskCount: atRisk.length, notAttendingCount: notAttending.length, strongCount: strong.length,
      manualBypassCount: manualRecords.length, manualRatePct: manualRate,
    },
    distribution: buckets, trend, manualByReason,
    members: rows, atRisk, notAttending, strong, advice,
  };
}
