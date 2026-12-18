// Checks a tool's arguments against the same JSON schema that GET /tools
// publishes, so the documented contract and the enforced one cannot drift apart.
// Supports the subset the tools use: object, string, enum, minLength, maxLength.
import { invalid } from './errors.js';

export function validateArgs(schema, args) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) throw invalid('args must be a JSON object.');

  const clean = {};
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) {
      const allowed = Object.keys(schema.properties);
      throw invalid(`Unknown argument "${key}". This tool takes: ${allowed.length ? allowed.join(', ') : 'no arguments'}.`);
    }
    if (value !== null) clean[key] = value; // null means "not given"
  }

  for (const key of schema.required ?? []) {
    if (clean[key] === undefined) throw invalid(`Missing required argument "${key}".`);
  }

  for (const [key, value] of Object.entries(clean)) {
    const rule = schema.properties[key];
    if (typeof value !== 'string') throw invalid(`"${key}" must be a string.`);
    const trimmed = value.trim();
    if (rule.enum && !rule.enum.includes(trimmed)) throw invalid(`"${key}" must be one of: ${rule.enum.join(', ')}.`);
    if (rule.minLength && trimmed.length < rule.minLength) throw invalid(`"${key}" must not be empty.`);
    if (rule.maxLength && trimmed.length > rule.maxLength) throw invalid(`"${key}" must be at most ${rule.maxLength} characters.`);
    clean[key] = trimmed;
  }
  return clean;
}
