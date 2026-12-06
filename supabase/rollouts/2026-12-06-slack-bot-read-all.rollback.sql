-- Hoàn tác 2026-12-06-slack-bot-read-all.sql: trả slack_bot_reader về đúng quyền trước đó
-- (11 bảng cấu hình + các cột cũ của portal_account, policy slack_bot_reader_select trên 12 bảng đó).

begin;

do $$
declare
  t record;
  keep constant text[] := array[
    'agent_members', 'enrollment_option_sets', 'enrollment_options', 'permissions', 'portal_account', 'positions',
    'role_permissions', 'roles', 'slack_bot_users', 'table_column', 'table_column_option', 'user_roles'];
begin
  for t in
    select c.relname, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') and c.relname <> all (keep)
  loop
    execute format('revoke select on public.%I from slack_bot_reader', t.relname);
    if t.relkind in ('r', 'p') then
      execute format('drop policy if exists slack_bot_reader_select on public.%I', t.relname);
    end if;
  end loop;
end $$;

revoke select on public.portal_account from slack_bot_reader;
grant select (id, email, name, is_active, agent_id, position_id, manager_id, created_at) on public.portal_account to slack_bot_reader;

commit;
