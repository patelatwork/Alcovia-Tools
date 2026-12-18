// When the request does not say enough, the tools ask instead of guessing.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { expectError, useService } from './helpers.js';

const svc = useService();

describe('which student?', () => {
  test('a parent of two who leaves out student_id is asked which child, for reads and actions', async () => {
    for (const [tool, args] of [
      ['list_sessions', { status: 'upcoming' }],
      ['get_roadmap', {}],
      ['get_progress', {}],
      ['escalate_to_coach', { reason: 'other', summary: 'x' }],
      ['log_feedback', { text: 'x' }],
    ]) {
      const res = await svc.call(tool, 'P004', 'parent', args);
      expectError(assert, res, 'needs_clarification');
      assert.match(res.error.message, /ST005 \(Kabir Sethi\).*ST006 \(Anaya Sethi\)/);
    }
    assert.deepEqual(svc.logLines(), [], 'nothing may be recorded against a guessed child');
  });

  test('a coach who leaves out student_id is asked which student', async () => {
    expectError(assert, await svc.call('get_roadmap', 'C03', 'coach', {}), 'needs_clarification');
  });

  test('a teen, or a parent of one child, means that child when student_id is left out', async () => {
    const teen = await svc.call('list_sessions', 'ST001', 'teen', { status: 'upcoming' });
    assert.equal(teen.data.sessions[0].session_id, 'S001');
    const parent = await svc.call('get_roadmap', 'P012', 'parent', {});
    assert.equal(parent.data.student_id, 'ST012');
  });

  test('a name where an id is expected is invalid_request, pointing to list_students', async () => {
    const res = await svc.call('get_roadmap', 'P004', 'parent', { student_id: 'Kabir' });
    expectError(assert, res, 'invalid_request');
    assert.match(res.error.message, /list_students/);
  });

  test('ids are read regardless of case and surrounding spaces', async () => {
    const res = await svc.call('get_roadmap', ' p001 ', 'parent', { student_id: 'st001 ' });
    assert.equal(res.data.student_id, 'ST001');
  });
});

describe('which time?', () => {
  test('a reschedule to a date with no time asks for the time and changes nothing', async () => {
    const res = await svc.call('reschedule_session', 'P014', 'parent', { session_id: 'S005', new_datetime: '2026-12-28' });
    expectError(assert, res, 'needs_clarification');
    assert.deepEqual(svc.logLines(), []);
  });
});
