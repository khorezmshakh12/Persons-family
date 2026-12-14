-- Dam olish kunlari va bot boshqaruvi (owner, 2026-12-14).
--
-- work_calendar  — bitta qator: haftalik dam olish kunlari (checklist talab
--                  qilinmaydi, kunlik hisobotlar yuborilmaydi) va haftalik
--                  "botlar jim" kunlari. 0 = yakshanba … 6 = shanba.
-- off_days       — aniq sana: dam olish kuni va/yoki botlar jim.
-- bot_switches   — har bir rejali bot (cron) uchun yoqish/o'chirish va
--                  o'chiq hafta kunlari.
--
-- Pul bilan bog'liq ish (oylik yechim, muzlatishdan chiqarish) hech qachon
-- to'xtamaydi: jim kunda faqat xabar yuborilmaydi (lib/cron-log.ts).
begin;

create table if not exists work_calendar (
  id boolean primary key default true check (id),
  weekly_off smallint[] not null default '{0}',
  bots_weekly_off smallint[] not null default '{}',
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into work_calendar (id) values (true) on conflict (id) do nothing;

create table if not exists off_days (
  day date primary key,
  day_off boolean not null default true,
  bots_off boolean not null default false,
  note text not null default '' check (char_length(note) <= 200),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (day_off or bots_off)
);

create table if not exists bot_switches (
  job text primary key check (char_length(job) <= 80),
  enabled boolean not null default true,
  off_weekdays smallint[] not null default '{}',
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

commit;
