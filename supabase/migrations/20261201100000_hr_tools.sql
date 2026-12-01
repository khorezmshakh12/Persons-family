-- HR tools (owner, 2026-12-01):
--  1. company_news.auto_key — an automatic post (birthday / work anniversary)
--     is inserted at most once per key, even if the cron runs twice.
--  2. one_on_ones.next_on — the next 1:1 date; next_reminded_on stamps the
--     reminder so it is sent once.
--  3. Monthly anonymous pulse survey. Answers carry no user id and no
--     timestamp; pulse_done only records that someone answered this month,
--     so an answer can never be linked back to a person.
begin;

alter table company_news add column if not exists auto_key text;
create unique index if not exists uq_company_news_auto_key on company_news (auto_key) where auto_key is not null;

alter table one_on_ones add column if not exists next_on date;
alter table one_on_ones add column if not exists next_reminded_on date;

create table if not exists pulse_responses (
  id      uuid primary key default gen_random_uuid(),
  month   text not null check (month ~ '^\d{4}-\d{2}$'),
  q1      int not null check (q1 between 1 and 5),
  q2      int not null check (q2 between 1 and 5),
  q3      int not null check (q3 between 1 and 5),
  q4      int not null check (q4 between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 1000)
);
create index if not exists idx_pulse_responses_month on pulse_responses (month);

create table if not exists pulse_done (
  month   text not null check (month ~ '^\d{4}-\d{2}$'),
  user_id uuid not null references profiles(id) on delete cascade,
  primary key (month, user_id)
);

commit;
