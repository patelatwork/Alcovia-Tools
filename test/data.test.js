// The messy parts of the dataset, and what the tools say about them.
// "now" is 2026-12-21T10:00:00+05:30 (meta.json), never the system clock.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { expectError, ids, useService } from './helpers.js';

const svc = useService();
const sessions = async (callerId, role, studentId, status) =>
  (await svc.call('list_sessions', callerId, role, { student_id: studentId, ...(status && { status }) })).data.sessions;

describe('sessions', () => {
  test('S007 is stored in UTC (06:00Z = 11:30 IST today): it is upcoming and shown in IST', async () => {
    const upcoming = await sessions('ST007', 'teen', 'ST007', 'upcoming');
    assert.deepEqual(ids(upcoming, 'session_id'), ['S007', 'S040']);
    assert.equal(upcoming[0].start, '2026-12-21T11:30:00+05:30');
  });

  test('S008 is stored in UTC (yesterday 18:00 IST): it is past, not upcoming', async () => {
    const past = await sessions('ST010', 'teen', 'ST010', 'past');
    const s008 = past.find((s) => s.session_id === 'S008');
    assert.equal(s008.start, '2026-12-20T18:00:00+05:30');
    assert.ok(!ids(await sessions('ST010', 'teen', 'ST010', 'upcoming'), 'session_id').includes('S008'));
  });

  test('S057 appears twice in the file but once in results', async () => {
    const all = await sessions('P012', 'parent', 'ST012');
    assert.equal(all.filter((s) => s.session_id === 'S057').length, 1);
  });

  test('S006 is still "scheduled" though its time passed: not upcoming, and reported as unconfirmed', async () => {
    assert.deepEqual(ids(await sessions('P002', 'parent', 'ST002', 'upcoming'), 'session_id'), ['S020']);
    const s006 = (await sessions('P002', 'parent', 'ST002', 'past')).find((s) => s.session_id === 'S006');
    assert.equal(s006.status, 'unconfirmed');
    assert.match(s006.note, /not known whether it took place/);
  });

  test('S009 is cancelled: not upcoming, but visible when listing everything', async () => {
    const upcoming = await sessions('P005', 'parent', 'ST004', 'upcoming');
    assert.deepEqual(ids(upcoming, 'session_id'), ['S028']);
    const all = await sessions('P005', 'parent', 'ST004');
    assert.equal(all.find((s) => s.session_id === 'S009').status, 'cancelled');
  });

  test('S068 falls in the winter break: listed, with a note', async () => {
    const [s068] = await sessions('P015', 'parent', 'ST015', 'upcoming');
    assert.equal(s068.session_id, 'S068');
    assert.match(s068.note, /winter break/);
  });

  test('sessions are sorted by start time, past and upcoming split at "now"', async () => {
    const all = await sessions('ST001', 'teen', 'ST001');
    assert.deepEqual(ids(all, 'session_id'), ['S015', 'S014', 'S013', 'S001', 'S016']);
    assert.deepEqual(ids(await sessions('ST001', 'teen', 'ST001', 'past'), 'session_id'), ['S015', 'S014', 'S013']);
  });

  test('empty family summaries come back as null', async () => {
    const s011 = (await sessions('P009', 'parent', 'ST009', 'past')).find((s) => s.session_id === 'S011');
    assert.equal(s011.summary, null);
  });

  test('a paused student with no future sessions gets an empty upcoming list, not a guess', async () => {
    assert.deepEqual(await sessions('P013', 'parent', 'ST013', 'upcoming'), []);
  });

  test('an unknown status filter is invalid_request', async () => {
    expectError(assert, await svc.call('list_sessions', 'ST001', 'teen', { student_id: 'ST001', status: 'next' }), 'invalid_request');
  });
});

describe('progress logs', () => {
  const entries = async (callerId, role, args) => (await svc.call('get_progress', callerId, role, args)).data.entries;

  test('DD/MM/YYYY dates are read day first and returned as ISO, in date order', async () => {
    const list = await entries('P002', 'parent', { student_id: 'ST002' });
    assert.deepEqual(ids(list, 'log_id'), ['L008', 'L007', 'L005', 'L006', 'L057']);
    assert.equal(list.find((e) => e.log_id === 'L006').date, '2026-12-17');
  });

  test('an entry stored as day-first is found by a date range', async () => {
    const list = await entries('C02', 'coach', { student_id: 'ST006', from: '2026-12-01', to: '2026-12-31' });
    assert.deepEqual(ids(list, 'log_id'), ['L023']);
    assert.equal(list[0].date, '2026-12-07'); // stored as 07/12/2026, i.e. 7 December, not 12 July
  });

  test('L010 has a lower-case student id but still belongs to ST003', async () => {
    const list = await entries('P003', 'parent', { student_id: 'ST003' });
    assert.ok(ids(list, 'log_id').includes('L010'));
    assert.equal(list.find((e) => e.log_id === 'L010').student_id, 'ST003');
  });

  test('from and to are inclusive', async () => {
    const list = await entries('P012', 'parent', { student_id: 'ST012', from: '2026-12-05', to: '2026-12-17' });
    assert.deepEqual(ids(list, 'log_id'), ['L046', 'L047', 'L048']);
  });

  test('a range with no entries returns an empty list', async () => {
    assert.deepEqual(await entries('P012', 'parent', { student_id: 'ST012', from: '2027-01-01' }), []);
  });

  test('bad dates and reversed ranges are invalid_request', async () => {
    for (const args of [{ from: '2026-13-01' }, { from: '01/11/2026' }, { to: '2026-02-30' }, { from: '2026-12-10', to: '2026-12-01' }]) {
      expectError(assert, await svc.call('get_progress', 'P012', 'parent', { student_id: 'ST012', ...args }), 'invalid_request');
    }
  });

  test('who logged an entry is not exposed', async () => {
    const [first] = await entries('P012', 'parent', { student_id: 'ST012' });
    assert.deepEqual(Object.keys(first).sort(), ['date', 'log_id', 'student_id', 'text']);
  });
});

describe('roadmaps', () => {
  test('ST015 joined a week ago and has no roadmap: not_found, not an empty plan', async () => {
    expectError(assert, await svc.call('get_roadmap', 'P015', 'parent', { student_id: 'ST015' }), 'not_found');
  });

  test('ST002 "Build the first prototype" is marked done, but a later log says it is pending: unconfirmed', async () => {
    const { data } = await svc.call('get_roadmap', 'P002', 'parent', { student_id: 'ST002' });
    const milestones = data.goals.flatMap((g) => g.milestones);
    const prototype = milestones.find((m) => m.milestone_id === 'ST002-G1-M2');
    assert.equal(prototype.status, 'unconfirmed');
    assert.match(prototype.note, /L057/);
    // Milestones with no contradicting evidence keep their status.
    assert.equal(milestones.find((m) => m.milestone_id === 'ST002-G1-M1').status, 'done');
  });
});

describe('students', () => {
  test('" aarav khanna" is returned as "Aarav Khanna" and found by name', async () => {
    const res = await svc.call('list_students', 'C02', 'coach', { name: 'khanna' });
    assert.deepEqual(res.data.students, [{ student_id: 'ST011', name: 'Aarav Khanna', grade: 11, coach_id: 'C02', status: 'active' }]);
  });

  test('a first name shared by two students returns both, so the model can ask which', async () => {
    const res = await svc.call('list_students', 'C02', 'coach', { name: 'AARAV' });
    assert.deepEqual(ids(res.data.students, 'student_id'), ['ST003', 'ST011']);
  });

  test('name search ignores case, spacing and apostrophes', async () => {
    for (const name of ["d'souza", 'DSouza', ' kiara ']) {
      const res = await svc.call('list_students', 'P014', 'parent', { name });
      assert.deepEqual(ids(res.data.students, 'student_id'), ['ST014'], name);
    }
  });

  test('paused status is reported', async () => {
    const res = await svc.call('list_students', 'P013', 'parent');
    assert.equal(res.data.students[0].status, 'paused');
  });
});

describe('FAQs', () => {
  const top = async (query, callerId = 'P001', role = 'parent') =>
    (await svc.call('search_faqs', callerId, role, { query })).data.results;

  test('rescheduling: the current rule (F017, 12 hours) is returned; the old one (F002, 24 hours) never is', async () => {
    for (const query of ['How do I reschedule a session?', 'reschedule', 'can we move a session', 'how much notice to reschedule']) {
      const results = await top(query);
      assert.equal(results[0]?.faq_id, 'F017', query);
      assert.ok(!ids(results, 'faq_id').includes('F002'), query);
    }
  });

  test('refunds: the current policy (F018) is returned; the old one (F003) never is', async () => {
    for (const query of ['What is the refund policy?', 'refund', 'can I get my money back']) {
      const results = await top(query);
      assert.equal(results[0]?.faq_id, 'F018', query);
      assert.ok(!ids(results, 'faq_id').includes('F003'), query);
    }
  });

  test('everyday wording finds the right entry first', async () => {
    const cases = {
      'how long is a mentor session': 'F004',
      'are there sessions over the christmas holidays': 'F016',
      'when are workshops held': 'F009',
      'is there a discount for siblings': 'F015',
      'what are the whatsapp support hours': 'F022',
      'can I change my mentor': 'F010',
      'what if my son misses a session': 'F005',
      'is my child\'s data safe': 'F019',
      'what payment methods do you accept': 'F014',
    };
    for (const [query, expected] of Object.entries(cases)) {
      assert.equal((await top(query))[0]?.faq_id, expected, query);
    }
  });

  test('a question no FAQ covers returns no results instead of a near miss', async () => {
    for (const query of ['what is the capital of France', 'hello', 'zzzz']) {
      assert.deepEqual(await top(query), [], query);
    }
  });

  test('results carry the update date so the model can judge freshness', async () => {
    const [first] = await top('winter break');
    assert.deepEqual(Object.keys(first).sort(), ['answer', 'faq_id', 'question', 'updated_at']);
  });
});
