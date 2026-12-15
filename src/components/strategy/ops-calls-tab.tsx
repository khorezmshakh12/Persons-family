'use client';

import { useState } from 'react';
import type { OpsData } from './operations-workspace';
import { OpsCalls } from './ops-calls';
import { ReminderQueue } from './ops-reminder-queue';
import { StudentCardDrawer } from './ops-student-card';
import { playSound } from './suite-shell';

/**
 * Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): everything about reaching
 * a parent in one tab — today's call queue (debtors by days late, planned
 * calls, broken promises), the call results feed, and the Telegram payment
 * reminder queue that used to sit under the students list. A row opens the
 * same student card as O'quvchilar.
 */
export function OpsCallsTab({ data }: { data: OpsData }) {
  const [open, setOpen] = useState<{ id: string; pane?: string } | null>(null);
  const openCard = (id: string, pane?: string) => {
    playSound('open');
    setOpen({ id, pane });
  };
  const current = open ? data.students.rows.find((s) => s.id === open.id) : undefined;
  return (
    <div className="flex flex-col gap-[18px]">
      <OpsCalls calls={data.calls} canEdit={data.canEdit} onOpenStudent={(id) => openCard(id)} />
      <ReminderQueue data={data} onOpen={openCard} />
      {current && open && <StudentCardDrawer key={current.id} s={current} data={data} pane={open.pane} onClose={() => setOpen(null)} />}
    </div>
  );
}
