/** Birthdays and work anniversaries for the daily Jamoa hayoti post
 * (owner, 2026-12-01). Pure — the cron feeds it rows. */

export type CelebrationPerson = { name: string; dob: string | null; hire: string | null };
export type Celebrations = { birthdays: string[]; anniversaries: { name: string; years: number }[] };

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Does a yearly date (YYYY-MM-DD) fall on `day`? 29 Feb counts on 28 Feb in a non-leap year. */
function sameDay(date: string, day: string): boolean {
  const md = date.slice(5, 10);
  if (md === day.slice(5, 10)) return true;
  return md === '02-29' && day.slice(5, 10) === '02-28' && !isLeap(Number(day.slice(0, 4)));
}

export function celebrationsOn(day: string, people: CelebrationPerson[]): Celebrations {
  const birthdays: string[] = [];
  const anniversaries: { name: string; years: number }[] = [];
  for (const p of people) {
    if (p.dob && sameDay(p.dob, day)) birthdays.push(p.name);
    if (p.hire && p.hire.slice(0, 10) < day && sameDay(p.hire, day)) {
      const years = Number(day.slice(0, 4)) - Number(p.hire.slice(0, 4));
      if (years >= 1) anniversaries.push({ name: p.name, years });
    }
  }
  return { birthdays, anniversaries };
}

/** Title + text of the post, or null when there is no one to celebrate. */
export function celebrationPost(c: Celebrations): { title: string; content: string } | null {
  if (c.birthdays.length === 0 && c.anniversaries.length === 0) return null;
  const lines: string[] = [];
  if (c.birthdays.length) {
    lines.push(`🎂 Bugun tug‘ilgan kun: ${c.birthdays.join(', ')}.`);
    lines.push('Tug‘ilgan kuningiz muborak! Sog‘lik, baxt va yangi yutuqlar tilaymiz.');
  }
  if (c.anniversaries.length) {
    if (lines.length) lines.push('');
    for (const a of c.anniversaries) lines.push(`🏅 ${a.name} — jamoamizda ${a.years} yil!`);
    lines.push('Mehnatingiz uchun rahmat!');
  }
  const title = c.birthdays.length && c.anniversaries.length
    ? '🎉 Bugun tabriklaymiz!'
    : c.birthdays.length
      ? `🎂 Tug‘ilgan kun muborak: ${c.birthdays.join(', ')}`
      : `🏅 Ish yilligi: ${c.anniversaries.map((a) => a.name).join(', ')}`;
  return { title: title.slice(0, 200), content: lines.join('\n') };
}
