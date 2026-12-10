-- Agenix: any Claude key (owner, 2026-12-10).
--  The CEO may use a key from a gateway or reseller, not only Anthropic's own
--  `sk-ant-…` key. base_url is that provider's API address (null = Anthropic).
--  Additive and nullable: nothing existing changes.
begin;
alter table agenix_settings add column if not exists base_url text;
commit;
