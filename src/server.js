// HTTP layer: routing, JSON in and out, and the { ok, data | error } envelope.
// No business rules live here.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { identify } from './access.js';
import { ActionLog } from './actions.js';
import { ToolError, invalid, notFound } from './errors.js';
import { DOCS_HTML, buildOpenApi } from './openapi.js';
import { loadDataset } from './store.js';
import { conventions, tools, toolsByName } from './tools.js';
import { validateArgs } from './validate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BODY_BYTES = 64 * 1024;

export function createApp({
  dataDir = path.join(ROOT, 'data'),
  actionLogPath = path.join(ROOT, 'actions_log.jsonl'),
  quiet = false,
} = {}) {
  const log = new ActionLog(actionLogPath);
  let data;

  const load = () => {
    data = loadDataset(dataDir);
    log.replay(data);
  };
  const reset = () => {
    log.clear();
    data = loadDataset(dataDir);
  };
  load();
  if (!quiet) for (const w of data.warnings) console.log(`[data] ${w}`);

  const samplesPath = path.join(dataDir, 'sample_calls.json');
  const openapi = buildOpenApi(fs.existsSync(samplesPath) ? JSON.parse(fs.readFileSync(samplesPath, 'utf8')) : []);

  function callTool(name, body) {
    const tool = toolsByName.get(name);
    if (!tool) throw notFound(`Unknown tool "${name}". GET /tools lists the available tools.`);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw invalid('The request body must be a JSON object with caller_id, role and args.');
    }
    const caller = identify(data, body.caller_id, body.role);
    const args = validateArgs(tool.input_schema, body.args);
    return tool.run({ data, caller, log }, args);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method} ${url.pathname.replace(/\/+$/, '') || '/'}`;
    try {
      if (route === 'GET /tools') {
        const list = tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
        return send(res, 200, { tools: list, conventions });
      }
      if (route === 'POST /reset') {
        reset();
        return send(res, 200, { ok: true, data: { reset: true } });
      }
      if (route === 'GET /health') return send(res, 200, { ok: true });
      if (route === 'GET /openapi.json') return send(res, 200, openapi);
      if (route === 'GET /docs' || route === 'GET /') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(DOCS_HTML);
      }

      const match = /^POST \/tools\/([A-Za-z0-9_]+)$/.exec(route);
      if (!match) return send(res, 404, fail(notFound(`No endpoint ${route}.`)));

      const body = await readJson(req);
      return send(res, 200, { ok: true, data: callTool(match[1], body) });
    } catch (err) {
      if (err instanceof ToolError) return send(res, 200, fail(err));
      console.error(err);
      return send(res, 500, { ok: false, error: { code: 'internal_error', message: 'Unexpected server error.' } });
    }
  }

  return { server: http.createServer(handle), getData: () => data, log };
}

const fail = (err) => ({ ok: false, error: { code: err.code, message: err.message } });

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) reject(invalid('Request body is too large.'));
      else chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch {
        reject(invalid('The request body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8000;
  createApp().server.listen(port, () => console.log(`Alcovia tool service listening on http://localhost:${port}  (docs: http://localhost:${port}/docs)`));
}
