// Date and time helpers. Everything is handled as an instant (epoch ms) internally
// and shown in IST. Asia/Kolkata has no daylight saving, so a fixed +05:30 is exact.

const IST_OFFSET_MIN = 330;
const IST_OFFSET_MS = IST_OFFSET_MIN * 60_000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;

function isRealDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Strict YYYY-MM-DD. Returns the same string if it is a real calendar date, else null. */
export function parseDate(text) {
  const m = DATE_RE.exec(text);
  if (!m) return null;
  return isRealDate(+m[1], +m[2], +m[3]) ? text : null;
}

/**
 * Dates in the progress logs: ISO (YYYY-MM-DD) or Indian day-first (DD/MM/YYYY).
 * Returns ISO YYYY-MM-DD, or null if the value cannot be read without guessing.
 */
export function normaliseLogDate(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (parseDate(value)) return value;
  const m = DMY_RE.exec(value);
  if (m && isRealDate(+m[3], +m[2], +m[1])) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/**
 * Parse an ISO 8601 date-time. A time zone offset is required, because a bare
 * "17:30" could mean two different moments.
 * Returns { ok: true, ms } or { ok: false, kind: 'date_only' | 'no_offset' | 'invalid' }.
 */
export function parseDateTime(text) {
  if (typeof text !== 'string') return { ok: false, kind: 'invalid' };
  const value = text.trim();
  if (parseDate(value)) return { ok: false, kind: 'date_only' };
  const m = DATETIME_RE.exec(value);
  if (!m) return { ok: false, kind: 'invalid' };
  const [, y, mo, d, h, mi, s = '00', zone] = m;
  if (!isRealDate(+y, +mo, +d) || +h > 23 || +mi > 59 || +s > 59) return { ok: false, kind: 'invalid' };
  if (!zone) return { ok: false, kind: 'no_offset' };
  let offsetMin = 0;
  if (zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const [oh, om] = zone.slice(1).split(':').map(Number);
    if (oh > 14 || om > 59) return { ok: false, kind: 'invalid' };
    offsetMin = sign * (oh * 60 + om);
  }
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - offsetMin * 60_000;
  return { ok: true, ms };
}

/** Epoch ms -> "2026-12-21T10:00:00+05:30". */
export function toIST(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19) + '+05:30';
}

/** Epoch ms -> IST calendar date "YYYY-MM-DD". */
export function istDate(ms) {
  return toIST(ms).slice(0, 10);
}

/** Epoch ms -> minutes since IST midnight. */
export function istMinuteOfDay(ms) {
  const t = toIST(ms);
  return +t.slice(11, 13) * 60 + +t.slice(14, 16);
}

export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;
