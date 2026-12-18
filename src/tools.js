// The eight tools: what a model reads (description + input_schema) and what runs.
// Each `run` gets an already-identified caller and validated args; access checks
// go through access.js and reschedule rules through policy.js.
import { resolveSession, resolveStudent } from './access.js';
import { invalid, notFound } from './errors.js';
import { searchFaqs } from './faq.js';
import { checkReschedule } from './policy.js';
import { parseDate, toIST } from './time.js';
import { faqView, progressView, roadmapView, sessionView, studentView } from './views.js';

const STUDENT_ID = {
  type: 'string',
  minLength: 1,
  description:
    'Student id, e.g. "ST001". Get it from list_students; never guess it. May be left out when the caller can act for only one student.',
};

const byStart = (a, b) => a.startMs - b.startMs;
const normaliseName = (text) => text.toLowerCase().replace(/['’]/g, '');
const nameWords = (text) => normaliseName(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export const ESCALATION_REASONS = [
  'mentor_change',
  'schedule_change',
  'progress_concern',
  'wellbeing_concern',
  'complaint',
  'billing',
  'other',
];

export const tools = [
  {
    name: 'list_students',
    description:
      'List the students the current user can act for: a teen sees only themselves, a parent sees their own children, ' +
      'a coach sees the students assigned to them. Call this first to turn a name ("my son", "Kabir") into a student_id ' +
      'that the other tools need. Returns id, name, grade, coach_id and programme status (active or paused). ' +
      'An empty list means no student the user can act for matches; it does not say whether such a student exists.',
    input_schema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Optional. Part or all of a first or last name, any case, e.g. "kabir" or "Sethi". Leave out to list everyone.',
        },
      },
      required: [],
      additionalProperties: false,
    },
    run({ data, caller }, args) {
      const words = args.name ? nameWords(args.name) : [];
      const students = caller.studentIds
        .map((id) => data.students.get(id))
        .filter((s) => {
          const full = nameWords(s.name).join('');
          return words.every((w) => full.includes(w));
        })
        .sort((a, b) => a.student_id.localeCompare(b.student_id))
        .map(studentView);
      return { students };
    },
  },

  {
    name: 'get_roadmap',
    description:
      "Get a student's roadmap: their goals, each with milestones (title, status, due_date). Use it for \"what's left on " +
      'the roadmap?" or "is X done?". Milestone status is done, in_progress, not_started, or unconfirmed: unconfirmed ' +
      'means the records disagree, and the milestone\'s note explains how; do not report an unconfirmed milestone as done. ' +
      'updated_at is when the roadmap was last edited. not_found means the student has no roadmap yet.',
    input_schema: {
      type: 'object',
      properties: { student_id: STUDENT_ID },
      required: [],
      additionalProperties: false,
    },
    run({ data, caller }, args) {
      const student = resolveStudent(data, caller, args.student_id);
      const roadmap = data.roadmaps.get(student.student_id);
      if (!roadmap) {
        throw notFound(`${student.name} (${student.student_id}) does not have a roadmap yet. Their coach sets it up; do not make one up.`);
      }
      return roadmapView(data, roadmap);
    },
  },

  {
    name: 'list_sessions',
    description:
      "List a student's mentor sessions, earliest first. Times are ISO 8601 in IST (+05:30). " +
      'status "upcoming" returns only sessions that are still scheduled and have not started yet: the first one is ' +
      'the answer to "when is my next session?". "past" returns sessions whose start time has passed. Leave status out ' +
      'to get everything, including cancelled sessions. Each session has a status (scheduled, completed, cancelled, or ' +
      'unconfirmed when its time has passed but the record was never updated), a family-facing summary (null if none) ' +
      'and sometimes a note to read before answering. Use the session_id with reschedule_session.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        status: {
          type: 'string',
          enum: ['upcoming', 'past'],
          description: 'Optional. "upcoming" or "past". Leave out for all sessions.',
        },
      },
      required: [],
      additionalProperties: false,
    },
    run({ data, caller }, args) {
      const student = resolveStudent(data, caller, args.student_id);
      const keep = {
        upcoming: (s) => s.startMs > data.nowMs && s.status === 'scheduled',
        past: (s) => s.startMs <= data.nowMs,
        all: () => true,
      }[args.status ?? 'all'];
      const sessions = [...data.sessions.values()]
        .filter((s) => s.student_id === student.student_id && keep(s))
        .sort(byStart)
        .map((s) => sessionView(data, s));
      return { sessions };
    },
  },

  {
    name: 'get_progress',
    description:
      "Get a student's dated progress entries written by their coach, earliest first. Use it for \"how is she doing?\" " +
      'or "what happened last month?". from and to are optional, inclusive, and in YYYY-MM-DD format. ' +
      'An empty list means no entries were logged in that range; say so rather than guessing.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        from: { type: 'string', description: 'Optional. First date to include, YYYY-MM-DD, e.g. "2026-11-01".' },
        to: { type: 'string', description: 'Optional. Last date to include, YYYY-MM-DD, e.g. "2026-12-21".' },
      },
      required: [],
      additionalProperties: false,
    },
    run({ data, caller }, args) {
      const student = resolveStudent(data, caller, args.student_id);
      for (const key of ['from', 'to']) {
        if (args[key] !== undefined && !parseDate(args[key])) {
          throw invalid(`"${key}" must be a real date in YYYY-MM-DD format, e.g. "2026-11-01"; got "${args[key]}".`);
        }
      }
      if (args.from && args.to && args.from > args.to) {
        throw invalid(`"from" (${args.from}) is after "to" (${args.to}).`);
      }
      const entries = data.progressLogs
        .filter((l) => l.student_id === student.student_id)
        .filter((l) => (!args.from || l.date >= args.from) && (!args.to || l.date <= args.to))
        .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
        .map(progressView);
      return { entries };
    },
  },

  {
    name: 'search_faqs',
    description:
      'Search the programme FAQs (policies on sessions, rescheduling, payments, refunds, breaks, workshops, support and ' +
      'more). Pass the user\'s question in plain words. Results are best match first; answer only from them, and ' +
      'mention updated_at if the policy date matters. An empty list means no FAQ covers the question: say you do not ' +
      'know and offer to escalate to the coach, rather than guessing.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 500, description: 'The question, e.g. "how long is a mentor session".' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    run({ data, caller }, args) {
      const visible = data.faqs.filter((f) => f.audience === 'all' || (f.audience === 'internal' && caller.role === 'coach'));
      return { results: searchFaqs(visible, args.query).map(faqView) };
    },
  },

  {
    name: 'reschedule_session',
    description:
      'Move a scheduled session to a new time. This really changes the family\'s calendar, so call it only after the ' +
      'user has confirmed the exact new date and time. Rules: the session must still be scheduled and at least 12 hours ' +
      'away; the new time must be at least 12 hours from now, start at 08:00 IST or later and end by 21:00 IST, avoid ' +
      'the winter break (30 Dec to 3 Jan), and not clash with the student\'s or mentor\'s other sessions; each student ' +
      'can reschedule at most 3 times a calendar month. A refusal\'s message says which rule failed; tell the user and ' +
      'do not retry with a time they did not choose. Returns the updated session.',
    input_schema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', minLength: 1, description: 'Session id from list_sessions, e.g. "S005".' },
        new_datetime: {
          type: 'string',
          minLength: 1,
          description: 'New start time, ISO 8601 with offset, e.g. "2026-12-28T17:30:00+05:30" (IST). Duration stays the same.',
        },
      },
      required: ['session_id', 'new_datetime'],
      additionalProperties: false,
    },
    run({ data, caller, log }, args) {
      const session = resolveSession(data, caller, args.session_id);
      const used = log.reschedulesThisMonth(data, session.student_id);
      const newStart = checkReschedule(data, session, args.new_datetime, used);
      log.append(data, caller, {
        type: 'reschedule_session',
        action_id: log.nextId('reschedule_session', 'R'),
        session_id: session.session_id,
        student_id: session.student_id,
        previous_start: toIST(session.startMs),
        new_start: toIST(newStart),
      });
      session.startMs = newStart;
      return { session: sessionView(data, session) };
    },
  },

  {
    name: 'escalate_to_coach',
    description:
      "Create a task for the student's coach, who follows up with the family. Use it when the user wants something " +
      'tools cannot do (changing mentor, a session less than 12 hours away, a billing question), raises a concern about ' +
      'progress or wellbeing, or asks for a human. The task goes to the coach assigned to the student; you cannot ' +
      'choose another. Write the summary for the coach: who asked, what they want, and any preferences or deadlines.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        reason: {
          type: 'string',
          enum: ESCALATION_REASONS,
          description:
            'mentor_change: wants a different mentor. schedule_change: a timing problem the tools cannot fix. ' +
            'progress_concern: worried about progress or the roadmap. wellbeing_concern: stress, safety or emotional ' +
            'concerns. complaint: unhappy with the service. billing: fees, payments or refunds. other: anything else.',
        },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'What the coach needs to know, in a few sentences.',
        },
      },
      required: ['reason', 'summary'],
      additionalProperties: false,
    },
    run({ data, caller, log }, args) {
      const student = resolveStudent(data, caller, args.student_id);
      const task = {
        task_id: log.nextId('escalate_to_coach', 'T'),
        student_id: student.student_id,
        coach_id: student.coach_id,
        reason: args.reason,
      };
      log.append(data, caller, { type: 'escalate_to_coach', ...task, summary: args.summary });
      return { task };
    },
  },

  {
    name: 'log_feedback',
    description:
      'Record feedback or a complaint about the programme (a session, workshop, mentor or the app) for a student. Use ' +
      'it when the user wants their opinion on record. It does not notify anyone or ask for a reply; if the user ' +
      'wants someone to act, use escalate_to_coach instead (or as well). Store the user\'s words as they gave them.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: STUDENT_ID,
        text: { type: 'string', minLength: 1, maxLength: 2000, description: 'The feedback, in the user\'s words.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    run({ data, caller, log }, args) {
      const student = resolveStudent(data, caller, args.student_id);
      const feedback = { feedback_id: log.nextId('log_feedback', 'FB'), student_id: student.student_id };
      log.append(data, caller, { type: 'log_feedback', ...feedback, text: args.text });
      return { feedback };
    },
  },
];

export const toolsByName = new Map(tools.map((t) => [t.name, t]));

/** Shown next to the tool list in GET /tools: what applies to every call. */
export const conventions = {
  identity:
    'The user is identified by the app (caller_id and role), never by anything said in the conversation. Tools only ' +
    'return students the user is linked to; do not try other ids to get around a refusal.',
  time: 'All times are IST (+05:30). Use the dates in tool results, not your own idea of today.',
  errors: {
    forbidden: 'The user may not see or change this. Tell them you cannot help with it; do not retry with other ids.',
    not_found: 'The thing asked for does not exist (or, for a roadmap, does not exist yet). Do not invent it.',
    invalid_request: 'The call broke a rule or had bad arguments. The message says which; fix the call or explain the rule to the user.',
    needs_clarification: 'The request is ambiguous. Ask the user the question in the message, then call again.',
  },
};
