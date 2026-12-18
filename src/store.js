// Loads the JSON files and cleans them up once, so that tools never see the
// raw data's quirks. Every fix is recorded in `warnings` and printed at startup.
import fs from 'node:fs';
import path from 'node:path';
import { normaliseLogDate, parseDate, parseDateTime } from './time.js';

const readJson = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));

export const normaliseId = (value) => (typeof value === 'string' ? value.trim().toUpperCase() : '');

// " aarav khanna" -> "Aarav Khanna". Only all-lowercase names get re-cased, so
// that names like "Kiara D'Souza" are never touched.
function cleanName(name) {
  const trimmed = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (trimmed !== trimmed.toLowerCase()) return trimmed;
  return trimmed.replace(/(^|[\s'-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}

const normaliseQuestion = (q) => q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function loadDataset(dataDir) {
  const warnings = [];
  const warn = (msg) => warnings.push(msg);

  const meta = readJson(dataDir, 'meta');
  const now = parseDateTime(meta.now);
  if (!now.ok) throw new Error(`meta.json "now" is not a valid date-time: ${meta.now}`);

  // People. A link between two people counts only if both records agree on it.
  const students = new Map();
  for (const raw of readJson(dataDir, 'students')) {
    const id = normaliseId(raw.student_id);
    const name = cleanName(raw.name);
    if (name !== raw.name) warn(`${id}: name ${JSON.stringify(raw.name)} cleaned to ${JSON.stringify(name)}`);
    students.set(id, {
      student_id: id,
      name,
      grade: raw.grade,
      coach_id: normaliseId(raw.coach_id),
      parent_ids: (raw.parent_ids ?? []).map(normaliseId),
      status: raw.status,
      joined_on: raw.joined_on,
    });
  }

  const parents = new Map();
  for (const raw of readJson(dataDir, 'parents')) {
    const id = normaliseId(raw.parent_id);
    const studentIds = (raw.student_ids ?? []).map(normaliseId).filter((sid) => {
      const agrees = students.get(sid)?.parent_ids.includes(id);
      if (!agrees) warn(`${id} lists ${sid}, but the student record does not list this parent; link ignored`);
      return agrees;
    });
    parents.set(id, { parent_id: id, name: raw.name, studentIds });
  }

  const coaches = new Map();
  for (const raw of readJson(dataDir, 'coaches')) {
    const id = normaliseId(raw.coach_id);
    const studentIds = (raw.student_ids ?? []).map(normaliseId).filter((sid) => {
      const agrees = students.get(sid)?.coach_id === id;
      if (!agrees) warn(`${id} lists ${sid}, but the student record names another coach; link ignored`);
      return agrees;
    });
    coaches.set(id, { coach_id: id, name: raw.name, studentIds });
  }

  // Sessions. Internal mentor notes are dropped here, so no tool can ever return them.
  const sessions = new Map();
  for (const raw of readJson(dataDir, 'sessions')) {
    const id = normaliseId(raw.session_id);
    if (sessions.has(id)) {
      warn(`${id}: duplicate session record dropped`);
      continue;
    }
    const start = parseDateTime(raw.start);
    if (!start.ok) {
      warn(`${id}: unreadable start ${JSON.stringify(raw.start)}; session dropped`);
      continue;
    }
    if (!raw.start.endsWith('+05:30')) warn(`${id}: start ${raw.start} is not in IST; converted`);
    sessions.set(id, {
      session_id: id,
      student_id: normaliseId(raw.student_id),
      mentor_id: normaliseId(raw.mentor_id),
      mentor_name: raw.mentor_name,
      type: raw.type,
      startMs: start.ms,
      duration_min: raw.duration_min,
      status: raw.status,
      summary: raw.summary_for_family || null,
    });
  }

  const progressLogs = [];
  for (const raw of readJson(dataDir, 'progress_logs')) {
    const studentId = normaliseId(raw.student_id);
    const date = normaliseLogDate(raw.date);
    if (studentId !== raw.student_id) warn(`${raw.log_id}: student_id ${JSON.stringify(raw.student_id)} read as ${studentId}`);
    if (!date) {
      warn(`${raw.log_id}: unreadable date ${JSON.stringify(raw.date)}; entry dropped`);
      continue;
    }
    if (date !== raw.date) warn(`${raw.log_id}: date ${raw.date} read as ${date} (day first)`);
    progressLogs.push({ log_id: raw.log_id, student_id: studentId, date, text: raw.text });
  }

  const roadmaps = new Map();
  for (const raw of readJson(dataDir, 'roadmaps')) {
    roadmaps.set(normaliseId(raw.student_id), raw);
  }
  for (const id of students.keys()) if (!roadmaps.has(id)) warn(`${id}: has no roadmap`);

  // FAQs. When the same question appears more than once, only the most recently
  // updated answer is kept; the older one is superseded and never served.
  const latestByQuestion = new Map();
  for (const faq of readJson(dataDir, 'faqs')) {
    if (!parseDate(faq.updated_at)) warn(`${faq.faq_id}: unreadable updated_at`);
    const key = normaliseQuestion(faq.question);
    const kept = latestByQuestion.get(key);
    if (!kept || faq.updated_at > kept.updated_at) {
      if (kept) warn(`${kept.faq_id} superseded by ${faq.faq_id} (same question, newer answer)`);
      latestByQuestion.set(key, faq);
    } else {
      warn(`${faq.faq_id} superseded by ${kept.faq_id} (same question, newer answer)`);
    }
  }

  return {
    nowMs: now.ms,
    timezone: meta.timezone,
    students,
    parents,
    coaches,
    sessions,
    progressLogs,
    roadmaps,
    faqs: [...latestByQuestion.values()],
    warnings,
  };
}
