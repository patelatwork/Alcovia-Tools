// FAQ search: keyword matching with a few synonyms, weighted by how rare a
// word is across the FAQs (IDF), so "how long is a mentor session" matches on
// "long" rather than on the common word "session". Words in the question count
// three times as much as words in the answer.
const STOPWORDS = new Set(
  ('a an and are as at be by can could do does for from get has have how i if in is it its me my of on or ' +
    'our should so that the their there this to was we what when where which who why will with would you your ' +
    'am any about after again all also been being did each just more much need no not only other please than ' +
    'them then these they those too very us want tell know there').split(' '),
);

// Raw word -> shared stem. Kept small and only for words families actually use.
const SYNONYMS = {
  fee: 'pay', fees: 'pay', cost: 'pay', costs: 'pay', price: 'pay', pricing: 'pay', pay: 'pay', paying: 'pay',
  paid: 'pay', payment: 'pay', payments: 'pay', instalment: 'pay', instalments: 'pay', installment: 'pay', emi: 'pay',
  refunds: 'refund', refunded: 'refund', money: 'refund', reimburse: 'refund',
  reschedule: 'reschedul', rescheduling: 'reschedul', rescheduled: 'reschedul', postpone: 'reschedul',
  move: 'reschedul', shift: 'reschedul', rebook: 'reschedul',
  holiday: 'break', holidays: 'break', vacation: 'break', christmas: 'break', xmas: 'break', winter: 'break',
  duration: 'long', length: 'long', minutes: 'long',
  contact: 'contact', reach: 'contact', message: 'contact', call: 'contact', talk: 'contact',
  privacy: 'privacy', private: 'privacy', protect: 'privacy', protected: 'privacy', safe: 'privacy', secure: 'privacy',
  data: 'privacy',
  install: 'download', downloads: 'download',
  college: 'university', colleges: 'university', uni: 'university', universities: 'university',
  certification: 'certificate', certificates: 'certificate',
  miss: 'miss', missed: 'miss', misses: 'miss', skip: 'miss', absent: 'miss',
  siblings: 'sibling', brother: 'sibling', sister: 'sibling',
  stop: 'pause', paused: 'pause', pausing: 'pause',
  report: 'report', reports: 'report',
};

function stem(word) {
  if (SYNONYMS[word]) return SYNONYMS[word];
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

export function tokens(text) {
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/['’]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !STOPWORDS.has(w))
      .map(stem),
  );
}

const QUESTION_WEIGHT = 3;
const ANSWER_WEIGHT = 1;
const MAX_RESULTS = 5;
// Results scoring under half of the best match are dropped: they share a common
// word with the query but do not answer it.
const RELATIVE_CUTOFF = 0.5;

/** Rank `faqs` against `query`. Entries that share no meaningful word are left out. */
export function searchFaqs(faqs, query) {
  const docs = faqs.map((faq) => ({
    faq,
    question: tokens(faq.question),
    answer: tokens(`${faq.answer} ${faq.category}`),
  }));
  const df = new Map();
  for (const d of docs) for (const t of new Set([...d.question, ...d.answer])) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = (t) => Math.log(1 + docs.length / (df.get(t) ?? docs.length));

  const queryTokens = tokens(query);
  const ranked = docs
    .map((d) => {
      let score = 0;
      for (const t of queryTokens) {
        if (d.question.has(t)) score += QUESTION_WEIGHT * idf(t);
        else if (d.answer.has(t)) score += ANSWER_WEIGHT * idf(t);
      }
      const coverage = [...d.question].filter((t) => queryTokens.has(t)).length / (d.question.size || 1);
      return { faq: d.faq, score, coverage };
    })
    .filter((r) => r.score > 0)
    // Ties go to the entry whose question is more fully covered by the query.
    .sort((a, b) => b.score - a.score || b.coverage - a.coverage || b.faq.updated_at.localeCompare(a.faq.updated_at));
  const best = ranked[0]?.score ?? 0;
  return ranked
    .filter((r) => r.score >= best * RELATIVE_CUTOFF)
    .slice(0, MAX_RESULTS)
    .map((r) => r.faq);
}
