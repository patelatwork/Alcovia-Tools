// Starts the real HTTP service on a free port with its own action log file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach } from 'node:test';
import { createApp } from '../src/server.js';

export function useService() {
  const ctx = {};
  before(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcovia-test-'));
    ctx.logPath = path.join(dir, 'actions_log.jsonl');
    ctx.app = createApp({ actionLogPath: ctx.logPath, quiet: true });
    await new Promise((resolve) => ctx.app.server.listen(0, resolve));
    ctx.base = `http://127.0.0.1:${ctx.app.server.address().port}`;
  });
  beforeEach(() => post(ctx, '/reset', {}));
  after(() => new Promise((resolve) => ctx.app.server.close(resolve)));

  ctx.call = (tool, callerId, role, args = {}) => post(ctx, `/tools/${tool}`, { caller_id: callerId, role, args });
  ctx.raw = (pathname, body) => post(ctx, pathname, body);
  ctx.get = async (pathname) => (await fetch(ctx.base + pathname)).json();
  ctx.logLines = () =>
    fs.existsSync(ctx.logPath)
      ? fs.readFileSync(ctx.logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      : [];
  return ctx;
}

async function post(ctx, pathname, body) {
  const res = await fetch(ctx.base + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return res.json();
}

/** Shorthand for asserting a refusal. */
export function expectError(assert, response, code) {
  assert.equal(response.ok, false, `expected ${code}, got ${JSON.stringify(response)}`);
  assert.equal(response.error.code, code, response.error.message);
  assert.ok(response.error.message.length > 0);
}

export const ids = (list, key) => list.map((x) => x[key]);
