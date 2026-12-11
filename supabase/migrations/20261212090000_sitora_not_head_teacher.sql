-- ==========================================================================
-- Owner, 2026-12-12: «Sitorani head teacherlikdan olib qo'y». Undoes
-- 20261114100000_sitora_head_teacher: her primary position goes back to the
-- teaching role that migration kept as her extra position (teacher if none
-- is left), and head_teacher is gone from her positions entirely.
-- Her live sessions end (sessions_revoked_at), so her next sign-in carries
-- the new role in the login claim too.
-- Only runs when exactly one active Sitora is head_teacher; otherwise
-- changes nothing and says so (then use the ✕ on the «Lavozimlar» page).
-- Undo: the 20261114100000 migration's body, or «Lavozimlar» → add.
-- ==========================================================================

begin;

do $$
declare
  n int;
  uid uuid;
  next_role staff_role;
begin
  select count(*) into n from profiles
  where is_active and first_name ilike 'sitora%' and role = 'head_teacher';

  if n <> 1 then
    raise notice 'sitora_not_head_teacher: % active head_teacher Sitora profiles found, nothing changed', n;
    return;
  end if;

  select id into uid from profiles
  where is_active and first_name ilike 'sitora%' and role = 'head_teacher';

  select role into next_role from profile_roles
  where user_id = uid and role <> 'head_teacher'
  order by granted_at, role
  limit 1;
  next_role := coalesce(next_role, 'teacher'::staff_role);

  if exists (select 1 from pg_trigger where tgname = 'protect_profile_fields_trigger') then
    execute 'alter table profiles disable trigger protect_profile_fields_trigger';
  end if;

  update profiles set role = next_role, sessions_revoked_at = now() where id = uid;

  if exists (select 1 from pg_trigger where tgname = 'protect_profile_fields_trigger') then
    execute 'alter table profiles enable trigger protect_profile_fields_trigger';
  end if;

  delete from profile_roles where user_id = uid and role in ('head_teacher', next_role);

  raise notice 'sitora_not_head_teacher: % head_teacher -> %', uid, next_role;
end $$;

commit;
