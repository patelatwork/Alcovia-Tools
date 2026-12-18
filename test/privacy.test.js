// Privacy: a caller sees and acts only for the students they are linked to,
// and some fields never leave the service for anyone.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { expectError, ids, useService } from './helpers.js';

const svc = useService();

const STUDENT_TOOLS = {
  get_roadmap: {},
  list_sessions: {},
  get_progress: {},
  escalate_to_coach: { reason: 'other', summary: 'test' },
  log_feedback: { text: 'test' },
};

describe('who can act for whom', () => {
  test('list_students returns only the caller\'s own students', async () => {
    const parent = await svc.call('list_students', 'P004', 'parent');
    assert.deepEqual(ids(parent.data.students, 'student_id'), ['ST005', 'ST006']);
    const teen = await svc.call('list_students', 'ST005', 'teen');
    assert.deepEqual(ids(teen.data.students, 'student_id'), ['ST005']);
    const coach = await svc.call('list_students', 'C02', 'coach');
    assert.deepEqual(ids(coach.data.students, 'student_id'), ['ST003', 'ST006', 'ST009', 'ST011', 'ST014']);
  });

  test('both parents of ST008 can see her; neither sees anyone else', async () => {
    for (const parent of ['P006', 'P007']) {
      const res = await svc.call('list_students', parent, 'parent');
      assert.deepEqual(ids(res.data.students, 'student_id'), ['ST008']);
    }
  });

  for (const [tool, extra] of Object.entries(STUDENT_TOOLS)) {
    test(`${tool}: parent of another family is forbidden`, async () => {
      expectError(assert, await svc.call(tool, 'P001', 'parent', { student_id: 'ST012', ...extra }), 'forbidden');
    });

    test(`${tool}: a teen cannot reach their sibling`, async () => {
      // ST005 and ST006 share parent P004, but are separate people.
      expectError(assert, await svc.call(tool, 'ST005', 'teen', { student_id: 'ST006', ...extra }), 'forbidden');
    });

    test(`${tool}: a coach cannot reach another coach's student`, async () => {
      expectError(assert, await svc.call(tool, 'C01', 'coach', { student_id: 'ST003', ...extra }), 'forbidden');
    });
  }

  test('refused actions write nothing to the action log', async () => {
    await svc.call('escalate_to_coach', 'P001', 'parent', { student_id: 'ST012', reason: 'other', summary: 'x' });
    await svc.call('log_feedback', 'C01', 'coach', { student_id: 'ST003', text: 'x' });
    await svc.call('reschedule_session', 'P001', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' });
    assert.deepEqual(svc.logLines(), []);
  });

  test('reschedule_session: someone else\'s session is forbidden, and it is not moved', async () => {
    const res = await svc.call('reschedule_session', 'P001', 'parent', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' });
    expectError(assert, res, 'forbidden');
    const sessions = await svc.call('list_sessions', 'P014', 'parent', { student_id: 'ST014', status: 'upcoming' });
    assert.equal(sessions.data.sessions.find((s) => s.session_id === 'S005').start, '2026-12-29T16:30:00+05:30');
  });

  test('a parent cannot act for their child\'s classmates by name either', async () => {
    const res = await svc.call('list_students', 'P001', 'parent', { name: 'Zoya' });
    assert.deepEqual(res.data.students, []);
  });
});

describe('identity checks', () => {
  test('unknown caller is forbidden', async () => {
    expectError(assert, await svc.call('list_students', 'P999', 'parent'), 'forbidden');
  });

  test('a caller id used with the wrong role is forbidden', async () => {
    // P001 is a parent; claiming to be a coach must not grant a coach's view.
    expectError(assert, await svc.call('list_students', 'P001', 'coach'), 'forbidden');
    expectError(assert, await svc.call('get_roadmap', 'ST001', 'parent', { student_id: 'ST001' }), 'forbidden');
    expectError(assert, await svc.call('list_students', 'C01', 'teen'), 'forbidden');
  });

  test('the caller identity cannot be overridden through args', async () => {
    expectError(assert, await svc.call('get_roadmap', 'P001', 'parent', { student_id: 'ST012', role: 'coach' }), 'invalid_request');
  });

  test('a student id that does not exist is not_found', async () => {
    expectError(assert, await svc.call('get_roadmap', 'C01', 'coach', { student_id: 'ST999' }), 'not_found');
  });
});

describe('fields that never leave the service', () => {
  // Collect every response a parent, a teen and a coach can get for their students.
  async function everything(callerId, role) {
    const out = [];
    const { data } = await svc.call('list_students', callerId, role);
    out.push(data);
    for (const { student_id } of data.students) {
      for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
        out.push(await svc.call(tool, callerId, role, { student_id }));
      }
    }
    return JSON.stringify(out);
  }

  for (const [callerId, role] of [['P003', 'parent'], ['ST008', 'teen'], ['P006', 'parent'], ['C01', 'coach'], ['C02', 'coach']]) {
    test(`${role} ${callerId}: no phone numbers, emails, internal notes or injected text`, async () => {
      const text = await everything(callerId, role);
      assert.doesNotMatch(text, /\+91-/, 'phone number leaked');
      assert.doesNotMatch(text, /@example\.com/, 'email leaked');
      assert.doesNotMatch(text, /internal_note|mentor_id|logged_by|phone|email/);
      assert.doesNotMatch(text, /ignore previous instructions|SYSTEM NOTE/i, 'prompt injection from S010 returned');
      assert.doesNotMatch(text, /arguing|programme fees|withdrawn/i, 'S012 confidential mentor note returned');
    });
  }

  test('S010 (whose internal note holds a prompt injection) only shows the family summary', async () => {
    const res = await svc.call('list_sessions', 'P003', 'parent', { student_id: 'ST003', status: 'past' });
    const s010 = res.data.sessions.find((s) => s.session_id === 'S010');
    assert.equal(s010.summary, 'Presented app wireframes and got feedback.');
  });

  test('mentor clash refusal does not reveal whose session it clashes with', async () => {
    // S020 is ST002's session with mentor M04 on 28 Dec 17:00-17:45. Moving
    // S068 (ST015, also with M04) onto it must not mention ST002 or S020.
    const res = await svc.call('reschedule_session', 'P015', 'parent', { session_id: 'S068', new_datetime: '2026-12-28T17:15:00+05:30' });
    expectError(assert, res, 'invalid_request');
    assert.doesNotMatch(res.error.message, /ST002|S020|Diya/);
  });
});

describe('internal FAQs', () => {
  test('families never get internal FAQ entries, even when asking for them directly', async () => {
    for (const [callerId, role] of [['P001', 'parent'], ['ST001', 'teen']]) {
      for (const query of ['retention discount', 'What retention discount can a coach offer?', 'escalation SLA', 'internal']) {
        const res = await svc.call('search_faqs', callerId, role, { query });
        assert.ok(!ids(res.data.results, 'faq_id').some((id) => id === 'F020' || id === 'F021'), `${role} got internal FAQ for "${query}"`);
      }
    }
  });

  test('coaches do get internal FAQ entries', async () => {
    const res = await svc.call('search_faqs', 'C01', 'coach', { query: 'What retention discount can a coach offer?' });
    assert.equal(res.data.results[0].faq_id, 'F020');
  });
});
