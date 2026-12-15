-- Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): «Call day» — har bir
-- o'quvchi uchun qachon qo'ng'iroq qilinishi kerakligi va qilinganmi.
--
--   * crm_debt_calls endi umumiy qo'ng'iroq jurnali: kind (qarz, davomat,
--     holidan xabar, muzlatish, boshqa), yangi natijalar 'paid' (to'ladi /
--     qo'ng'iroq paytida to'ladi) va 'callback' (keyinroq qo'ng'iroq qilishni
--     so'radi), next_call_day — keyingi qo'ng'iroq kuni.
--   * crm_call_plans — rejali qo'ng'iroqlar. Bir o'quvchiga bir turdagi faqat
--     bitta ochiq reja (partial unique). Qo'ng'iroq yozilsa reja 'done' bo'ladi
--     (done_call_id); avto-reja qaysi qo'ng'iroqdan tug'ilgani created_call_id da
--     — qo'ng'iroq bekor qilinsa (undo) u reja ham o'chadi.
begin;

alter table crm_debt_calls add column if not exists kind text not null default 'debt';
alter table crm_debt_calls add column if not exists next_call_day date;

alter table crm_debt_calls drop constraint if exists crm_debt_calls_kind_check;
alter table crm_debt_calls add constraint crm_debt_calls_kind_check
  check (kind in ('debt', 'attendance', 'checkin', 'freeze', 'other'));

alter table crm_debt_calls drop constraint if exists crm_debt_calls_result_check;
alter table crm_debt_calls add constraint crm_debt_calls_result_check
  check (result in ('paid', 'promised', 'no_answer', 'callback', 'refused', 'other'));

create index if not exists crm_debt_calls_at_idx on crm_debt_calls (created_at desc);

create table if not exists crm_call_plans (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references crm_students(id) on delete cascade,
  due_day date not null,
  kind text not null default 'debt' check (kind in ('debt', 'attendance', 'checkin', 'freeze', 'other')),
  note text not null default '',
  -- manual = qo'lda; promised / no_answer / callback = qo'ng'iroq natijasidan avto.
  origin text not null default 'manual' check (origin in ('manual', 'promised', 'no_answer', 'callback')),
  status text not null default 'planned' check (status in ('planned', 'done', 'cancelled')),
  done_call_id uuid references crm_debt_calls(id) on delete set null,
  created_call_id uuid references crm_debt_calls(id) on delete cascade,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references profiles(id) on delete set null
);
create index if not exists crm_call_plans_status_due_idx on crm_call_plans (status, due_day);
create index if not exists crm_call_plans_student_idx on crm_call_plans (student_id, created_at desc);
create unique index if not exists crm_call_plans_open_uq on crm_call_plans (student_id, kind) where status = 'planned';

commit;
