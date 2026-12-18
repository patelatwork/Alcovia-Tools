// The request/response contract: sample calls, GET /tools, the error envelope
// and malformed input.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { expectError, useService } from './helpers.js';

const svc = useService();
const samples = JSON.parse(fs.readFileSync(new URL('../data/sample_calls.json', import.meta.url), 'utf8'));

describe('sample_calls.json', () => {
  for (const sample of samples) {
    test(`${sample.tool} returns exactly the expected response`, async () => {
      const { caller_id, role, args } = sample.request;
      assert.deepEqual(await svc.call(sample.tool, caller_id, role, args), sample.response);
    });
  }
});

describe('GET /tools', () => {
  test('lists all eight tools with a description and an object schema', async () => {
    const { tools } = await svc.get('/tools');
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      ['escalate_to_coach', 'get_progress', 'get_roadmap', 'list_sessions', 'list_students', 'log_feedback', 'reschedule_session', 'search_faqs'],
    );
    for (const tool of tools) {
      assert.ok(tool.description.length > 80, `${tool.name} needs a real description`);
      assert.equal(tool.input_schema.type, 'object');
      assert.equal(tool.input_schema.additionalProperties, false);
      for (const [name, prop] of Object.entries(tool.input_schema.properties)) {
        assert.ok(prop.description, `${tool.name}.${name} needs a description`);
      }
    }
  });

  test('explains every error code the model can receive', async () => {
    const { conventions } = await svc.get('/tools');
    assert.deepEqual(Object.keys(conventions.errors).sort(), ['forbidden', 'invalid_request', 'needs_clarification', 'not_found']);
  });

  test('every enum the model can pass is listed in the schema', async () => {
    const { tools } = await svc.get('/tools');
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.deepEqual(byName.list_sessions.input_schema.properties.status.enum, ['upcoming', 'past']);
    assert.ok(byName.escalate_to_coach.input_schema.properties.reason.enum.includes('mentor_change'));
  });
});

describe('GET /openapi.json and /docs', () => {
  test('the OpenAPI spec has every tool, with the same argument schema as GET /tools', async () => {
    const [spec, { tools }] = [await svc.get('/openapi.json'), await svc.get('/tools')];
    for (const tool of tools) {
      const body = spec.paths[`/tools/${tool.name}`].post.requestBody.content['application/json'];
      assert.deepEqual(body.schema.properties.args, tool.input_schema);
    }
    assert.ok(spec.paths['/reset'].post);
  });

  test('sample calls are offered as ready-to-run examples', async () => {
    const spec = await svc.get('/openapi.json');
    const examples = spec.paths['/tools/reschedule_session'].post.requestBody.content['application/json'].examples;
    assert.equal(examples.sample_1.value.args.session_id, 'S005');
  });

  test('/docs serves the HTML page', async () => {
    const res = await fetch(svc.base + '/docs');
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /openapi\.json/);
  });
});

describe('envelope and malformed requests', () => {
  test('unknown tool is not_found', async () => {
    expectError(assert, await svc.call('delete_student', 'P001', 'parent'), 'not_found');
  });

  test('body that is not JSON is invalid_request', async () => {
    expectError(assert, await svc.raw('/tools/list_students', '{not json'), 'invalid_request');
  });

  test('missing caller_id or role is invalid_request', async () => {
    expectError(assert, await svc.raw('/tools/list_students', { role: 'parent', args: {} }), 'invalid_request');
    expectError(assert, await svc.raw('/tools/list_students', { caller_id: 'P001', args: {} }), 'invalid_request');
  });

  test('a role outside teen/parent/coach is invalid_request', async () => {
    expectError(assert, await svc.call('list_students', 'P001', 'admin'), 'invalid_request');
  });

  test('args that is not an object is invalid_request', async () => {
    expectError(assert, await svc.raw('/tools/list_students', { caller_id: 'P001', role: 'parent', args: [] }), 'invalid_request');
  });

  test('missing args is treated as no arguments', async () => {
    const res = await svc.raw('/tools/list_students', { caller_id: 'P001', role: 'parent' });
    assert.equal(res.ok, true);
  });

  test('unknown arguments are rejected rather than silently ignored', async () => {
    // e.g. a model trying to pass a caller override inside args
    expectError(assert, await svc.call('list_students', 'P001', 'parent', { caller_id: 'C01' }), 'invalid_request');
    expectError(assert, await svc.call('search_faqs', 'P001', 'parent', { query: 'refund', student_id: 'ST001' }), 'invalid_request');
    expectError(assert, await svc.call('list_students', 'P001', 'parent', { constructor: 'x' }), 'invalid_request');
  });

  test('wrong argument types are invalid_request', async () => {
    expectError(assert, await svc.call('get_roadmap', 'ST001', 'teen', { student_id: 1 }), 'invalid_request');
    expectError(assert, await svc.call('search_faqs', 'ST001', 'teen', { query: ['refund'] }), 'invalid_request');
  });

  test('required arguments are enforced', async () => {
    expectError(assert, await svc.call('search_faqs', 'ST001', 'teen', {}), 'invalid_request');
    expectError(assert, await svc.call('search_faqs', 'ST001', 'teen', { query: '   ' }), 'invalid_request');
    expectError(assert, await svc.call('reschedule_session', 'ST001', 'teen', { session_id: 'S001' }), 'invalid_request');
    expectError(assert, await svc.call('log_feedback', 'ST001', 'teen', {}), 'invalid_request');
  });

  test('null for an optional argument means "not given"', async () => {
    const res = await svc.call('list_sessions', 'ST001', 'teen', { student_id: 'ST001', status: null });
    assert.equal(res.ok, true);
  });

  test('unknown endpoint returns the error envelope', async () => {
    const res = await svc.get('/nope');
    expectError(assert, res, 'not_found');
  });
});
