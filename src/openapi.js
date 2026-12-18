// OpenAPI spec and the /docs page, generated from the same tool definitions as
// GET /tools, so the human docs and the model docs cannot disagree.
import { ESCALATION_REASONS, conventions, tools } from './tools.js';

const ENVELOPE = {
  oneOf: [
    {
      type: 'object',
      properties: { ok: { const: true }, data: { type: 'object' } },
      required: ['ok', 'data'],
    },
    {
      type: 'object',
      properties: {
        ok: { const: false },
        error: {
          type: 'object',
          properties: {
            code: { type: 'string', enum: Object.keys(conventions.errors) },
            message: { type: 'string' },
          },
          required: ['code', 'message'],
        },
      },
      required: ['ok', 'error'],
    },
  ],
};

const errorsText = Object.entries(conventions.errors)
  .map(([code, meaning]) => `- \`${code}\`: ${meaning}`)
  .join('\n');

function toolPath(tool, samples) {
  const examples = {};
  for (const [i, s] of samples.filter((x) => x.tool === tool.name).entries()) {
    examples[`sample_${i + 1}`] = { summary: `${s.request.role} ${s.request.caller_id}`, value: s.request };
  }
  return {
    post: {
      tags: [tool.name.match(/reschedule|escalate|log_/) ? 'Actions' : 'Reads'],
      summary: tool.name,
      description: tool.description,
      operationId: tool.name,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                caller_id: { type: 'string', description: 'Logged-in user: ST… (teen), P… (parent) or C… (coach).' },
                role: { type: 'string', enum: ['teen', 'parent', 'coach'] },
                args: tool.input_schema,
              },
              required: ['caller_id', 'role'],
            },
            examples,
          },
        },
      },
      responses: {
        200: {
          description: 'Tool result. `ok: false` carries a refusal with one of the four error codes.',
          content: { 'application/json': { schema: ENVELOPE } },
        },
      },
    },
  };
}

export function buildOpenApi(samples) {
  const paths = {};
  for (const tool of tools) paths[`/tools/${tool.name}`] = toolPath(tool, samples);
  paths['/tools'] = {
    get: {
      tags: ['Service'],
      summary: 'List the tools with descriptions and argument schemas (what a model reads)',
      responses: { 200: { description: 'Tool list and conventions' } },
    },
  };
  paths['/reset'] = {
    post: {
      tags: ['Service'],
      summary: 'Restore the original dataset and clear actions_log.jsonl',
      responses: { 200: { description: '{ "ok": true, "data": { "reset": true } }' } },
    },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: 'Alcovia assistant tools',
      version: '1.0.0',
      description:
        `${conventions.identity}\n\n${conventions.time}\n\n**Error codes**\n\n${errorsText}\n\n` +
        `Escalation reasons: ${ESCALATION_REASONS.join(', ')}. Use **POST /reset** to start again from the original data.`,
    },
    tags: [
      { name: 'Reads', description: 'Return data the caller is allowed to see.' },
      { name: 'Actions', description: 'Change something; every success is appended to actions_log.jsonl.' },
      { name: 'Service', description: 'Tool list and reset.' },
    ],
    paths,
  };
}

// Swagger UI from a CDN: the page needs internet access in the browser, the
// service itself still has no dependencies.
export const DOCS_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Alcovia assistant tools: API docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
</head>
<body>
  <div id="ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({ url: '/openapi.json', dom_id: '#ui', tryItOutEnabled: true, docExpansion: 'list' });
  </script>
</body>
</html>`;
