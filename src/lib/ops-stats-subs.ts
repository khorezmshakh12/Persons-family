// Operation HQ › Statistika sub-views (owner, 2026-12-15: «ma'lumot juda ko'p»).
// Pure so the permission gate is unit-tested.
//   * Umumiy, Lidlar — student and lead figures: operations.stats (statsPeople).
//   * Moliya — company money (operations.statsMoney) and the students' month
//     payment cards that moved here from O'quvchilar (ops money, `money`);
//     inside it the company figures still need statsMoney.

export type OpsStatsSub = 'gen' | 'leads' | 'money';

export const OPS_STATS_SUBS: { v: OpsStatsSub; n: string }[] = [
  { v: 'gen', n: 'subGen' },
  { v: 'leads', n: 'subLeads' },
  { v: 'money', n: 'subMoney' },
];

export function opsStatsSubs(a: {
  statsPeople: boolean;
  statsMoney: boolean;
  money: boolean;
}): OpsStatsSub[] {
  return OPS_STATS_SUBS.map((s) => s.v).filter((v) =>
    v === 'money' ? a.statsMoney || a.money : a.statsPeople,
  );
}
