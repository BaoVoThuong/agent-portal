-- Scratch-only test for 2026-12-06-slack-bot-read-all.sql. Run with ON_ERROR_STOP=1 in a disposable
-- database that has role slack_bot_reader, after creating the fixture below and running the rollout.
-- Kiểm: bảng thường đọc được và thấy dòng (qua RLS); cột cấm thì không đọc được.
do $$
begin
  set local role slack_bot_reader;
  if (select count(*) from public.health_mart) <> 2 then
    raise exception 'reader must see every health_mart row through RLS';
  end if;
  if (select count(*) from public.portal_account where name is not null) <> 1 then
    raise exception 'reader must read portal_account columns other than password_hash';
  end if;
  begin
    perform password_hash from public.portal_account;
    raise exception 'password_hash must not be readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform endpoint from public.push_subscriptions;
    raise exception 'push endpoint must not be readable';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;
