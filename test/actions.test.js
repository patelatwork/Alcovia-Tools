// The three action tools: what they change, what they log, and what they refuse.
// "now" is Monday 2026-12-21 10:00 IST.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApp } from '../src/server.js';
import { expectError, ids, useService } from './helpers.js';

const svc = useService();
const reschedule = (callerId, role, session_id, new_datetime) =>
  svc.call('reschedule_session', callerId, role, { session_id, new_datetime });
const upcoming = async (callerId, role, student_id) =>
  (await svc.call('list_sessions', callerId, role, { student_id, status: 'upcoming' })).data.sessions;

describe('reschedule_session: changes stick', () => {
  test('the new time shows up in list_sessions and the order follows it', async () => {
    const res = await reschedule('ST001', 'teen', 'S001', '2027-01-06T17:00:00+05:30');
    assert.equal(res.ok, true);
    assert.equal(res.data.session.start, '2027-01-06T17:00:00+05:30');
    const list = await upcoming('ST001', 'teen', 'ST001');
    assert.deepEqual(ids(list, 'session_id'), ['S016', 'S001']);
    assert.equal(list[1].start, '2027-01-06T17:00:00+05:30');
  });

  test('a time given in UTC is stored and shown in IST', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2026-12-28T12:00:00Z');
    assert.equal(res.data.session.start, '2026-12-28T17:30:00+05:30');
  });

  test('each reschedule is appended to the action log with before and after times', async () => {
    await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    const [entry] = svc.logLines();
    assert.equal(entry.type, 'reschedule_session');
    assert.equal(entry.session_id, 'S005');
    assert.equal(entry.student_id, 'ST014');
    assert.equal(entry.previous_start, '2026-12-29T16:30:00+05:30');
    assert.equal(entry.new_start, '2026-12-28T17:30:00+05:30');
    assert.equal(entry.caller_id, 'P014');
    assert.equal(entry.at, '2026-12-21T10:00:00+05:30'); // meta "now", not the system clock
  });

  test('POST /reset restores the original time and empties the log', async () => {
    await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    await svc.raw('/reset', {});
    assert.deepEqual(svc.logLines(), []);
    const s005 = (await upcoming('P014', 'parent', 'ST014')).find((s) => s.session_id === 'S005');
    assert.equal(s005.start, '2026-12-29T16:30:00+05:30');
  });

  test('a restarted service replays the action log, so a moved session stays moved', async () => {
    await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    const restarted = createApp({ actionLogPath: svc.logPath, quiet: true });
    assert.equal(restarted.getData().sessions.get('S005').startMs, Date.parse('2026-12-28T17:30:00+05:30'));
  });

  test('teen, parent and coach can each move a session of their own student', async () => {
    assert.equal((await reschedule('ST012', 'teen', 'S060', '2026-12-27T17:30:00+05:30')).ok, true);
    assert.equal((await reschedule('P012', 'parent', 'S060', '2026-12-28T17:30:00+05:30')).ok, true);
    assert.equal((await reschedule('C01', 'coach', 'S060', '2026-12-29T18:00:00+05:30')).ok, true);
  });
});

describe('reschedule_session: refusals', () => {
  const cases = [
    ['S007 starts at 11:30 today, under 12 hours away', 'ST007', 'teen', 'S007', '2026-12-28T17:00:00+05:30', 'invalid_request', /12 hours/],
    ['S013 already happened', 'ST001', 'teen', 'S013', '2026-12-28T17:00:00+05:30', 'invalid_request', /completed/],
    ['S006 is "scheduled" but its time has passed', 'P002', 'parent', 'S006', '2026-12-28T15:00:00+05:30', 'invalid_request', /passed/],
    ['S009 was cancelled', 'P005', 'parent', 'S009', '2026-12-28T17:00:00+05:30', 'invalid_request', /cancelled/],
    ['the new time is in the past', 'P014', 'parent', 'S005', '2026-12-20T17:00:00+05:30', 'invalid_request', /12 hours from now/],
    ['the new time is under 12 hours away', 'P014', 'parent', 'S005', '2026-12-21T19:00:00+05:30', 'invalid_request', /12 hours from now/],
    ['the new time is in the winter break (31 Dec)', 'P014', 'parent', 'S005', '2026-12-31T17:00:00+05:30', 'invalid_request', /winter break/],
    ['the new time is in the winter break (3 Jan)', 'P014', 'parent', 'S005', '2027-01-03T17:00:00+05:30', 'invalid_request', /winter break/],
    ['30 Dec 05:00 IST given in UTC (29 Dec 23:30Z) is still the winter break', 'P014', 'parent', 'S005', '2026-12-29T23:30:00Z', 'invalid_request', /winter break|08:00/],
    ['3 AM is not a session time', 'P014', 'parent', 'S005', '2026-12-28T03:00:00+05:30', 'invalid_request', /08:00/],
    ['20:30 would end after 21:00', 'P014', 'parent', 'S005', '2026-12-28T20:30:00+05:30', 'invalid_request', /21:00/],
    ['it is the same time as now', 'P014', 'parent', 'S005', '2026-12-29T16:30:00+05:30', 'invalid_request', /already/],
    ['the student already has S003 then', 'P004', 'parent', 'S004', '2026-12-23T17:30:00+05:30', 'invalid_request', /S003/],
    ['mentor Karan Oberoi has S067 then', 'ST001', 'teen', 'S001', '2026-12-26T18:15:00+05:30', 'invalid_request', /not free/],
    ['a date with no time', 'P014', 'parent', 'S005', '2026-12-28', 'needs_clarification', /what time/],
    ['a time with no time zone', 'P014', 'parent', 'S005', '2026-12-28T17:30:00', 'invalid_request', /time zone/],
    ['words instead of a date', 'P014', 'parent', 'S005', 'next Tuesday at 5', 'invalid_request', /ISO 8601/],
    ['an impossible date', 'P014', 'parent', 'S005', '2027-02-30T17:30:00+05:30', 'invalid_request', /not a valid/],
    ['a session that does not exist', 'P014', 'parent', 'S999', '2026-12-28T17:30:00+05:30', 'not_found', /S999/],
  ];
  for (const [why, callerId, role, sessionId, when, code, message] of cases) {
    test(`refused when ${why}`, async () => {
      const res = await reschedule(callerId, role, sessionId, when);
      expectError(assert, res, code);
      assert.match(res.error.message, message);
      assert.deepEqual(svc.logLines(), [], 'a refused action must not be logged');
    });
  }

  test('a refused reschedule leaves the session where it was', async () => {
    await reschedule('P014', 'parent', 'S005', '2026-12-31T17:00:00+05:30');
    const s005 = (await upcoming('P014', 'parent', 'ST014')).find((s) => s.session_id === 'S005');
    assert.equal(s005.start, '2026-12-29T16:30:00+05:30');
  });

  test('back-to-back sessions are allowed (touching is not overlapping)', async () => {
    // S003 runs 17:00-17:45 on 23 Dec; S004 may start exactly at 17:45.
    assert.equal((await reschedule('P004', 'parent', 'S004', '2026-12-23T17:45:00+05:30')).ok, true);
  });

  test('a moved session no longer blocks its old slot, and blocks its new one', async () => {
    assert.equal((await reschedule('P004', 'parent', 'S004', '2026-12-28T17:00:00+05:30')).ok, true);
    // ST006's old slot on 24 Dec is free again; the new one on 28 Dec is taken.
    assert.equal((await reschedule('P004', 'parent', 'S003', '2026-12-24T17:00:00+05:30')).ok, true);
    expectError(assert, await reschedule('P004', 'parent', 'S036', '2026-12-28T17:15:00+05:30'), 'invalid_request');
  });

  test('a student can reschedule at most 3 times in a month', async () => {
    const times = ['2026-12-23T17:00:00+05:30', '2026-12-24T17:00:00+05:30', '2026-12-26T17:00:00+05:30', '2026-12-27T17:00:00+05:30'];
    for (const t of times.slice(0, 3)) assert.equal((await reschedule('ST001', 'teen', 'S001', t)).ok, true, t);
    const fourth = await reschedule('P001', 'parent', 'S016', times[3]);
    expectError(assert, fourth, 'invalid_request');
    assert.match(fourth.error.message, /limit is 3/);
    assert.equal(svc.logLines().length, 3);
    // The limit is per student: another student (ST002) is unaffected.
    assert.equal((await reschedule('P002', 'parent', 'S020', '2026-12-27T18:00:00+05:30')).ok, true);
  });

  test('the monthly limit starts again after /reset', async () => {
    for (const t of ['2026-12-23T17:00:00+05:30', '2026-12-24T17:00:00+05:30', '2026-12-26T17:00:00+05:30']) {
      await reschedule('ST001', 'teen', 'S001', t);
    }
    await svc.raw('/reset', {});
    assert.equal((await reschedule('ST001', 'teen', 'S001', '2026-12-27T15:00:00+05:30')).ok, true);
  });
});

describe('escalate_to_coach', () => {
  test('the task goes to the student\'s own coach and is logged with the summary', async () => {
    const res = await svc.call('escalate_to_coach', 'P004', 'parent', { student_id: 'ST006', reason: 'schedule_change', summary: 'Needs Saturday slots.' });
    assert.deepEqual(res.data.task, { task_id: 'T-0001', student_id: 'ST006', coach_id: 'C02', reason: 'schedule_change' });
    const [entry] = svc.logLines();
    assert.equal(entry.type, 'escalate_to_coach');
    assert.equal(entry.summary, 'Needs Saturday slots.');
    assert.equal(entry.caller_id, 'P004');
  });

  test('siblings with different coaches get tasks routed to different coaches', async () => {
    const a = await svc.call('escalate_to_coach', 'P004', 'parent', { student_id: 'ST005', reason: 'other', summary: 'x' });
    const b = await svc.call('escalate_to_coach', 'P004', 'parent', { student_id: 'ST006', reason: 'other', summary: 'y' });
    assert.equal(a.data.task.coach_id, 'C01');
    assert.equal(b.data.task.coach_id, 'C02');
    assert.notEqual(a.data.task.task_id, b.data.task.task_id);
  });

  test('the caller cannot pick which coach receives the task', async () => {
    const res = await svc.call('escalate_to_coach', 'P001', 'parent', { student_id: 'ST001', reason: 'other', summary: 'x', coach_id: 'C03' });
    expectError(assert, res, 'invalid_request');
  });

  test('an unknown reason or an empty summary is invalid_request', async () => {
    expectError(assert, await svc.call('escalate_to_coach', 'P001', 'parent', { student_id: 'ST001', reason: 'urgent!!', summary: 'x' }), 'invalid_request');
    expectError(assert, await svc.call('escalate_to_coach', 'P001', 'parent', { student_id: 'ST001', reason: 'other', summary: '  ' }), 'invalid_request');
    assert.deepEqual(svc.logLines(), []);
  });

  test('a paused student\'s family can still reach the coach', async () => {
    const res = await svc.call('escalate_to_coach', 'P013', 'parent', { student_id: 'ST013', reason: 'other', summary: 'When can we resume?' });
    assert.equal(res.data.task.coach_id, 'C03');
  });
});

describe('log_feedback', () => {
  test('feedback is recorded with the caller\'s words and gets a unique id', async () => {
    const a = await svc.call('log_feedback', 'ST010', 'teen', { student_id: 'ST010', text: 'Workshop too fast.' });
    const b = await svc.call('log_feedback', 'P010', 'parent', { student_id: 'ST010', text: 'Agree with my daughter.' });
    assert.deepEqual(a.data.feedback, { feedback_id: 'FB-0001', student_id: 'ST010' });
    assert.equal(b.data.feedback.feedback_id, 'FB-0002');
    assert.deepEqual(svc.logLines().map((e) => e.text), ['Workshop too fast.', 'Agree with my daughter.']);
  });

  test('ids restart after /reset', async () => {
    await svc.call('log_feedback', 'ST010', 'teen', { text: 'one' });
    await svc.raw('/reset', {});
    const res = await svc.call('log_feedback', 'ST010', 'teen', { text: 'two' });
    assert.equal(res.data.feedback.feedback_id, 'FB-0001');
  });

  test('text over 2000 characters is invalid_request', async () => {
    expectError(assert, await svc.call('log_feedback', 'ST010', 'teen', { text: 'x'.repeat(2001) }), 'invalid_request');
  });
});
