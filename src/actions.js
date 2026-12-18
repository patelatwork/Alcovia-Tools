// The action log. Every successful action is appended to actions_log.jsonl
// before the call returns, and the log is replayed at startup, so the file
// stays the record of what changed.
import fs from 'node:fs';
import { istDate, toIST } from './time.js';

export class ActionLog {
  constructor(filePath) {
    this.filePath = filePath;
    this.entries = [];
  }

  /** Clear the log on disk and in memory. */
  clear() {
    fs.writeFileSync(this.filePath, '');
    this.entries = [];
  }

  /** Re-apply logged reschedules to a freshly loaded dataset. */
  replay(data) {
    if (!fs.existsSync(this.filePath)) return;
    const lines = fs.readFileSync(this.filePath, 'utf8').split('\n').filter((l) => l.trim());
    this.entries = lines.map((line) => JSON.parse(line));
    for (const entry of this.entries) {
      if (entry.type !== 'reschedule_session') continue;
      const session = data.sessions.get(entry.session_id);
      if (session) session.startMs = Date.parse(entry.new_start);
    }
  }

  nextId(type, prefix) {
    const n = this.entries.filter((e) => e.type === type).length + 1;
    return `${prefix}-${String(n).padStart(4, '0')}`;
  }

  append(data, caller, entry) {
    const record = { ...entry, at: toIST(data.nowMs), caller_id: caller.id, role: caller.role };
    fs.appendFileSync(this.filePath, JSON.stringify(record) + '\n');
    this.entries.push(record);
    return record;
  }

  /** Reschedules for a student in the IST calendar month of "now". */
  reschedulesThisMonth(data, studentId) {
    const month = istDate(data.nowMs).slice(0, 7);
    return this.entries.filter(
      (e) => e.type === 'reschedule_session' && e.student_id === studentId && e.at.slice(0, 7) === month,
    ).length;
  }
}
