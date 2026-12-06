-- Slack bot đọc mọi bảng public (Phase 1b, 2026-12-06). Bảo duyệt: bot trả lời câu hỏi data / phân tích
-- bằng SQL chỉ đọc (eps-slack-bot src/tools/data-tools.ts). Trước: role slack_bot_reader chỉ đọc 11 bảng
-- cấu hình + một số cột portal_account.
-- Mọi bảng public bật RLS nên mỗi bảng cần thêm policy select cho role này, không thì bot thấy 0 dòng.
-- Không bao giờ cho đọc: portal_account.password_hash, push_subscriptions.{auth,p256dh,endpoint}.
-- Chạy lại được (idempotent) khi có bảng mới. Hoàn tác: 2026-12-06-slack-bot-read-all.rollback.sql.
-- Test (DB tạm): 2026-12-06-slack-bot-read-all-test.sql

begin;

do $$
declare
  t record;
  deny constant text[] := array[
    'portal_account.password_hash',
    'push_subscriptions.auth', 'push_subscriptions.p256dh', 'push_subscriptions.endpoint'];
  cols text;
begin
  for t in
    select c.oid, c.relname, c.relrowsecurity, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  loop
    if exists (select 1 from pg_attribute a
               where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
                 and (t.relname || '.' || a.attname) = any (deny)) then
      execute format('revoke select on public.%I from slack_bot_reader', t.relname);
      select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
      from pg_attribute a
      where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
        and (t.relname || '.' || a.attname) <> all (deny);
      execute format('grant select (%s) on public.%I to slack_bot_reader', cols, t.relname);
    else
      execute format('grant select on public.%I to slack_bot_reader', t.relname);
    end if;
    if t.relkind in ('r', 'p') and t.relrowsecurity then
      execute format('drop policy if exists slack_bot_reader_select on public.%I', t.relname);
      execute format('create policy slack_bot_reader_select on public.%I for select to slack_bot_reader using (true)', t.relname);
    end if;
  end loop;
end $$;

commit;
