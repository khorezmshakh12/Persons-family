-- ==========================================================================
-- Re-arm overdue star penalties for open tasks whose deadline lies strictly
-- after a stale `star_penalty_applied_at` stamp (either from a prior CEO
-- rejection or from a deadline that was subsequently extended).
--
-- Idempotent: re-running after the new deadline passes and stamps
-- `star_penalty_applied_at >= deadline` matches zero rows.
-- ==========================================================================

begin;

update tasks
set star_penalty_applied_at = null
where status <> 'done'
  and star_penalty > 0
  and star_penalty_applied_at is not null
  and deadline > star_penalty_applied_at;

commit;
