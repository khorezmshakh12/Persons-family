/** Monthly anonymous pulse survey (owner, 2026-12-01). Answers are stored
 * without a user id or timestamp; results show only once enough people
 * answered that no single answer can be traced back. */

export const PULSE_QUESTIONS = ['q1', 'q2', 'q3', 'q4'] as const;
export type PulseQuestion = (typeof PULSE_QUESTIONS)[number];
export const PULSE_MIN_RESPONSES = 3;

export type PulseRow = { month: string } & Record<PulseQuestion, number> & { comment: string };
export type PulseMonth = {
  month: string;
  count: number;
  /** null while fewer than PULSE_MIN_RESPONSES answered. */
  avg: Record<PulseQuestion, number> | null;
  overall: number | null;
  comments: string[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Per-month averages, newest month first. Comments are sorted so their
 * order says nothing about who answered when. */
export function summarizePulse(rows: PulseRow[]): PulseMonth[] {
  const byMonth = new Map<string, PulseRow[]>();
  for (const r of rows) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  return [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([month, rs]) => {
      if (rs.length < PULSE_MIN_RESPONSES) return { month, count: rs.length, avg: null, overall: null, comments: [] };
      const avg = Object.fromEntries(PULSE_QUESTIONS.map((q) => [q, round1(rs.reduce((s, r) => s + r[q], 0) / rs.length)])) as Record<PulseQuestion, number>;
      const overall = round1(PULSE_QUESTIONS.reduce((s, q) => s + avg[q], 0) / PULSE_QUESTIONS.length);
      const comments = rs.map((r) => r.comment.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
      return { month, count: rs.length, avg, overall, comments };
    });
}
