-- =====================================================================
-- Yêu cầu khách gửi từ website quảng cáo (website/), thay cho Jotform.
-- Người ngoài (anon) KHÔNG đọc, KHÔNG ghi thẳng được bảng này: chỉ gọi được
-- đúng một hàm submit_website_request, hàm tự kiểm dữ liệu và chặn gửi dồn.
-- Chạy lại không sao.
-- =====================================================================
begin;

create table if not exists public.website_requests (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  kind         text not null check (kind in ('contact', 'quote')),
  name         text not null,
  phone        text not null,
  email        text,
  products     text[] not null default '{}',
  message      text,
  details      jsonb not null default '{}'::jsonb,
  -- Câu đồng ý nhận cuộc gọi và tin nhắn khách đã tick, giữ nguyên văn làm bằng chứng
  consent      boolean not null default false,
  consent_text text,
  -- Băm địa chỉ mạng, chỉ dùng để chặn gửi dồn; không lưu địa chỉ thật
  sender_hash  text
);
create index if not exists website_requests_created_idx on public.website_requests (created_at desc);
create index if not exists website_requests_sender_idx on public.website_requests (sender_hash, created_at desc);

alter table public.website_requests enable row level security;
revoke all on public.website_requests from public, anon, authenticated;
grant select, insert, update, delete on public.website_requests to service_role;

create or replace function public.submit_website_request(payload jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  headers  jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  sender   text  := md5('eps-website:' || coalesce(headers->>'cf-connecting-ip', split_part(headers->>'x-forwarded-for', ',', 1), ''));
  v_kind   text  := payload->>'kind';
  v_name   text  := btrim(coalesce(payload->>'name', ''));
  v_phone  text  := btrim(coalesce(payload->>'phone', ''));
  v_email  text  := nullif(btrim(coalesce(payload->>'email', '')), '');
  v_msg    text  := nullif(btrim(coalesce(payload->>'message', '')), '');
  v_ok     boolean := coalesce(payload->>'consent', '') = 'true';
  v_items  text[] := '{}';
begin
  if payload is null or jsonb_typeof(payload) <> 'object' or length(payload::text) > 12000 then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if v_kind is null or v_kind not in ('contact', 'quote')
     or length(v_name) not between 2 and 120
     or length(v_phone) > 40
     or length(regexp_replace(v_phone, '\D', '', 'g')) not between 10 and 15
     or (v_email is not null and (length(v_email) > 200 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
     or length(coalesce(v_msg, '')) > 4000 then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  if jsonb_typeof(payload->'products') = 'array' then
    select coalesce(array_agg(left(x, 60)), '{}') into v_items
    from (select x from jsonb_array_elements_text(payload->'products') as t(x) limit 12) s;
  end if;

  -- Mỗi người gửi tối đa 5 lần trong 10 phút; cả website tối đa 300 lần một giờ
  if (select count(*) from public.website_requests
      where sender_hash = sender and created_at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.website_requests
         where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too many requests' using errcode = 'P0001';
  end if;

  insert into public.website_requests (kind, name, phone, email, products, message, details, consent, consent_text, sender_hash)
  values (v_kind, v_name, v_phone, v_email, v_items, v_msg,
          case when jsonb_typeof(payload->'details') = 'object' then payload->'details' else '{}'::jsonb end,
          v_ok, case when v_ok then left(payload->>'consent_text', 1000) end, sender);
end $$;

revoke all on function public.submit_website_request(jsonb) from public, authenticated;
grant execute on function public.submit_website_request(jsonb) to anon, service_role;

commit;

notify pgrst, 'reload schema';

-- Kiểm: anon chỉ gọi được hàm, không đọc/ghi được bảng
select has_table_privilege('anon', 'public.website_requests', 'select') as anon_read,
       has_table_privilege('anon', 'public.website_requests', 'insert') as anon_write,
       has_function_privilege('anon', 'public.submit_website_request(jsonb)', 'execute') as anon_submit;
