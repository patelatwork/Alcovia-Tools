// The only shapes that leave the service. Anything not copied here (phone
// numbers, emails, mentor ids, internal notes, who logged an entry) is never returned.
import { inWinterBreak } from './policy.js';
import { MINUTE_MS, toIST } from './time.js';

export const studentView = (s) => ({
  student_id: s.student_id,
  name: s.name,
  grade: s.grade,
  coach_id: s.coach_id,
  status: s.status,
});

export function sessionView(data, s) {
  const view = {
    session_id: s.session_id,
    student_id: s.student_id,
    type: s.type,
    mentor_name: s.mentor_name,
    start: toIST(s.startMs),
    duration_min: s.duration_min,
    status: s.status,
    summary: s.summary,
  };
  const ended = s.startMs + s.duration_min * MINUTE_MS <= data.nowMs;
  if (s.status === 'scheduled' && ended) {
    // The record was never updated after the session time passed: we do not
    // know whether it happened, so we do not claim either.
    view.status = 'unconfirmed';
    view.note = 'This session time has passed but its record was never updated, so it is not known whether it took place. Do not say it happened or was missed; the coach can confirm.';
  } else if (s.status === 'scheduled' && inWinterBreak(s.startMs)) {
    view.note = 'This session falls in the winter break (30 December to 3 January), when no sessions run. It may not go ahead; suggest confirming with the coach.';
  }
  return view;
}

export const progressView = (l) => ({ log_id: l.log_id, student_id: l.student_id, date: l.date, text: l.text });

export const faqView = (f) => ({ faq_id: f.faq_id, question: f.question, answer: f.answer, updated_at: f.updated_at });

// A progress entry written after the roadmap was last updated that names a
// milestone and says it is not done contradicts a "done" status.
const NOT_DONE = /\b(pending|not (yet )?(submitted|done|started|finished|completed)|incomplete)\b/i;

function contradiction(data, studentId, updatedAt, milestone) {
  if (milestone.status !== 'done') return null;
  const title = milestone.title.toLowerCase();
  return data.progressLogs.find(
    (l) => l.student_id === studentId && l.date > updatedAt && l.text.toLowerCase().includes(title) && NOT_DONE.test(l.text),
  );
}

export function roadmapView(data, roadmap) {
  const studentId = roadmap.student_id;
  return {
    student_id: studentId,
    updated_at: roadmap.updated_at,
    goals: roadmap.goals.map((g) => ({
      goal_id: g.goal_id,
      title: g.title,
      milestones: g.milestones.map((m) => {
        const view = { milestone_id: m.milestone_id, title: m.title, status: m.status, due_date: m.due_date };
        const log = contradiction(data, studentId, roadmap.updated_at, m);
        if (log) {
          view.status = 'unconfirmed';
          view.note = `The roadmap (last updated ${roadmap.updated_at}) marks this done, but a later progress entry (${log.log_id}, ${log.date}) says: "${log.text}" Do not say it is done; the coach can confirm.`;
        }
        return view;
      }),
    })),
  };
}
