-- Agenix: the in-site AI assistant (owner, 2026-12-10).
--  A button in the bottom-right corner of every page opens a chat with an AI
--  model. The CEO enters the company's AI key once (Settings › AI va API);
--  every staff member then uses Agenix within their own permissions and the
--  level the CEO gave them (ai_access), through the same tools as the API.
--
--  agenix_settings: one row. The AI key is stored ENCRYPTED (AES-256-GCM,
--    lib/agenix/crypto.ts); only its last 4 characters are kept in clear.
--  agenix_usage: messages and tokens per person per day, for the daily limit
--    and for the CEO to see who uses how much.
--  api_audit.source: 'api' (a personal API key) or 'agenix' (the corner chat).
begin;

create table if not exists agenix_settings (
  id          boolean primary key default true check (id),
  api_key_enc text,
  key_hint    text,
  model       text not null default 'claude-opus-5-5',
  daily_limit int  not null default 50 check (daily_limit between 0 and 1000),
  updated_by  uuid references profiles(id) on delete set null,
  updated_at  timestamptz not null default now()
);
insert into agenix_settings (id) values (true) on conflict (id) do nothing;

create table if not exists agenix_usage (
  user_id       uuid not null references profiles(id) on delete cascade,
  day           date not null,
  messages      int not null default 0,
  input_tokens  bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (user_id, day)
);

alter table api_audit add column if not exists source text not null default 'api';

commit;
