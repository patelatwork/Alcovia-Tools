// Programme rules for moving a session, in one place. The numbers come from the
// current FAQ entries; the older, superseded FAQ (F002: 24 hours, 2 a month) is ignored.
import { clarify, invalid } from './errors.js';
import { HOUR_MS, MINUTE_MS, istDate, istMinuteOfDay, parseDateTime, toIST } from './time.js';

export const RESCHEDULE_NOTICE_HOURS = 12; // F017
export const RESCHEDULES_PER_MONTH = 3; // F017, per student, counted in the IST calendar month of "now"
export const DAY_START_MIN = 8 * 60; // assumption: sessions start at 08:00 IST or later...
export const DAY_END_MIN = 21 * 60; // ...and finish by 21:00 IST

/** F016: no sessions from 30 December to 3 January (IST), every year. */
export function inWinterBreak(ms) {
  const monthDay = istDate(ms).slice(5);
  return monthDay >= '12-30' || monthDay <= '01-03';
}

const overlaps = (aStart, aMin, bStart, bMin) =>
  aStart < bStart + bMin * MINUTE_MS && bStart < aStart + aMin * MINUTE_MS;

/**
 * Check that `session` may be moved to `newDatetime` right now. Returns the new
 * start in epoch ms, or throws a ToolError that explains the refusal.
 */
export function checkReschedule(data, session, newDatetime, reschedulesThisMonth) {
  const { nowMs } = data;
  const student = data.students.get(session.student_id);

  if (student.status !== 'active') {
    throw invalid(`${student.name}'s programme is ${student.status}, so sessions cannot be rescheduled. Escalate to the coach instead.`);
  }
  if (session.status !== 'scheduled') {
    throw invalid(`Session ${session.session_id} is ${session.status}; only scheduled sessions can be moved.`);
  }
  if (session.startMs <= nowMs) {
    throw invalid(`Session ${session.session_id} was due at ${toIST(session.startMs)}, which has already passed, so it cannot be moved.`);
  }
  if (session.startMs - nowMs < RESCHEDULE_NOTICE_HOURS * HOUR_MS) {
    throw invalid(
      `Session ${session.session_id} starts at ${toIST(session.startMs)}, less than ${RESCHEDULE_NOTICE_HOURS} hours from now. ` +
        `Sessions can only be rescheduled with at least ${RESCHEDULE_NOTICE_HOURS} hours' notice. Suggest escalating to the coach.`,
    );
  }
  if (reschedulesThisMonth >= RESCHEDULES_PER_MONTH) {
    throw invalid(
      `${student.name} has already rescheduled ${reschedulesThisMonth} sessions this month; the limit is ${RESCHEDULES_PER_MONTH}. Suggest escalating to the coach.`,
    );
  }

  const parsed = parseDateTime(newDatetime);
  if (!parsed.ok && parsed.kind === 'date_only') {
    throw clarify(`"${newDatetime}" is a date without a time. Ask the user what time on that day they want.`);
  }
  if (!parsed.ok && parsed.kind === 'no_offset') {
    throw invalid(`"${newDatetime}" has no time zone. Send it with an offset, e.g. "2026-12-28T17:30:00+05:30" for IST.`);
  }
  if (!parsed.ok) {
    throw invalid(`"${newDatetime}" is not a valid date-time. Use ISO 8601 with an offset, e.g. "2026-12-28T17:30:00+05:30".`);
  }
  const newStart = parsed.ms;
  const newEnd = newStart + session.duration_min * MINUTE_MS;

  if (newStart === session.startMs) {
    throw invalid(`Session ${session.session_id} is already at ${toIST(newStart)}.`);
  }
  if (newStart - nowMs < RESCHEDULE_NOTICE_HOURS * HOUR_MS) {
    throw invalid(`The new time must be at least ${RESCHEDULE_NOTICE_HOURS} hours from now (now is ${toIST(nowMs)}).`);
  }
  if (inWinterBreak(newStart) || inWinterBreak(newEnd - 1)) {
    throw invalid('There are no sessions during the winter break, 30 December to 3 January. Pick another day.');
  }
  const startMin = istMinuteOfDay(newStart);
  if (startMin < DAY_START_MIN || startMin + session.duration_min > DAY_END_MIN) {
    throw invalid(`Sessions must start at 08:00 IST or later and end by 21:00 IST. ${toIST(newStart)} is outside those hours.`);
  }

  for (const other of data.sessions.values()) {
    if (other.session_id === session.session_id || other.status !== 'scheduled') continue;
    if (!overlaps(newStart, session.duration_min, other.startMs, other.duration_min)) continue;
    if (other.student_id === session.student_id) {
      throw invalid(`${student.name} already has session ${other.session_id} at ${toIST(other.startMs)}. Pick a time that does not overlap it.`);
    }
    if (other.mentor_id === session.mentor_id) {
      throw invalid(`The mentor, ${session.mentor_name}, is not free at that time. Pick another time.`);
    }
  }
  return newStart;
}
