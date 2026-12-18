// Who may see or act for whom. Every tool goes through these functions, and no
// tool reads a student's data without them.
//
//   teen   -> only themselves
//   parent -> the children linked to them (both records must agree)
//   coach  -> the students assigned to them (both records must agree)
import { clarify, forbidden, invalid, notFound } from './errors.js';
import { normaliseId } from './store.js';

export const ROLES = ['teen', 'parent', 'coach'];

/** Turn the authenticated caller into the set of students they may act for. */
export function identify(data, callerId, role) {
  if (typeof callerId !== 'string' || !callerId.trim()) throw invalid('caller_id is required.');
  if (!ROLES.includes(role)) throw invalid(`role must be one of: ${ROLES.join(', ')}.`);

  const id = normaliseId(callerId);
  let studentIds;
  if (role === 'teen') studentIds = data.students.has(id) ? [id] : null;
  if (role === 'parent') studentIds = data.parents.get(id)?.studentIds ?? null;
  if (role === 'coach') studentIds = data.coaches.get(id)?.studentIds ?? null;

  if (!studentIds) throw forbidden(`No ${role} account matches caller ${id}. Nothing can be shown or done for this caller.`);
  return { id, role, studentIds };
}

const describe = (data, ids) => ids.map((sid) => `${sid} (${data.students.get(sid).name})`).join(', ');

/**
 * The student a call is about. If student_id is left out and the caller can act
 * for exactly one student, that student is used; with several, the caller must choose.
 */
export function resolveStudent(data, caller, rawStudentId) {
  if (rawStudentId === undefined) {
    if (caller.studentIds.length === 1) return data.students.get(caller.studentIds[0]);
    if (caller.studentIds.length === 0) throw notFound('This caller is not linked to any student.');
    throw clarify(
      `student_id is required: this caller can act for ${describe(data, caller.studentIds)}. Ask the user which student they mean.`,
    );
  }

  const id = normaliseId(rawStudentId);
  if (!/^ST\d+$/.test(id)) {
    throw invalid(`"${rawStudentId}" is not a student_id (they look like "ST001"). Call list_students to find the right id.`);
  }
  const student = data.students.get(id);
  if (!student) throw notFound(`There is no student with id ${id}.`);
  if (!caller.studentIds.includes(id)) {
    throw forbidden(`This caller is not allowed to see or act for student ${id}. Do not retry with another id; tell the user you cannot help with that student.`);
  }
  return student;
}

/** A session the caller is allowed to act on. */
export function resolveSession(data, caller, rawSessionId) {
  const id = normaliseId(rawSessionId);
  const session = data.sessions.get(id);
  if (!session) throw notFound(`There is no session with id ${id}. Call list_sessions to see the student's sessions.`);
  if (!caller.studentIds.includes(session.student_id)) {
    throw forbidden(`This caller is not allowed to see or change session ${id}.`);
  }
  return session;
}
