-- AI / API access (owner, 2026-12-10).
--  An AI model (Claude, ChatGPT, …) reaches the site's DATA through an API
--  key, acting as the key's owner and never beyond that person's own
--  permissions in the site. It never reaches code, SQL or settings.
--
--  ai_access: the level the CEO grants each person. No row = 'read'
--    (everyone starts read-only); the CEO is always 'edit'.
--  api_keys:  personal keys. Only the SHA-256 hash is stored; the key itself
--    is shown once, when it is made.
--  api_audit: every call an AI makes, for the CEO to review.
begin;

create table if not exists ai_access (
  user_id    uuid primary key references profiles(id) on delete cascade,
  level      text not null check (level in ('off', 'read', 'edit')),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists api_keys (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references profiles(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  prefix       text not null,
  key_hash     text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid references profiles(id) on delete set null
);
create index if not exists idx_api_keys_user on api_keys (user_id) where revoked_at is null;

create table if not exists api_audit (
  id      bigserial primary key,
  key_id  uuid references api_keys(id) on delete set null,
  user_id uuid references profiles(id) on delete set null,
  tool    text not null,
  args    jsonb not null default '{}'::jsonb,
  ok      boolean not null,
  error   text,
  at      timestamptz not null default now()
);
create index if not exists idx_api_audit_at on api_audit (at desc);
create index if not exists idx_api_audit_user on api_audit (user_id, at desc);

commit;
