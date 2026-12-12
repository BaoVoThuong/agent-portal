-- =====================================================================
-- Staff Performance Dashboard — tổng quan Task + Enrollment (2026-12-12, lần 2)
--
-- Sau khi Bảo xem bản đầu: dashboard phải toàn diện về Task và Enrollment (2 tab),
-- không chỉ công của CS. Thêm:
--   staff_perf_daily          + 2 cột cuối: tasks_created (người tạo task),
--                               records_added (người thêm hồ sơ Enrollment)
--   staff_perf_task_daily     MỚI: số Task cả công ty theo ngày × danh mục
--   staff_perf_now            + khoá 'backlog' (task trong Backlog theo danh mục)
--   staff_perf_program_daily  MỚI: số Enrollment cả công ty theo ngày × chương trình
--   staff_perf_range          + tham số p_completed, + khoá 'added' (hồ sơ thêm mới
--                               trong khoảng theo chương trình × Agent × người thêm,
--                               kèm kết quả hiện tại)
-- Chạy SAU 2026-12-12-staff-performance.sql. Idempotent. Bản staff_perf_range cũ
-- (6 tham số) bị xoá vì đổi chữ ký.
-- =====================================================================

begin;

drop function if exists public.staff_perf_range(date, date, text, uuid[], uuid[], jsonb);

-- Mỗi phần tử: [day, email, received, done, done_late_sla, done_late_due, reopened,
--               comments, moved_forward, moved_back, reached_enrolled, completed, lost,
--               tasks_created, records_added]
-- p_order: { option_id: thứ tự } — stage không có thứ tự thì không tính tới/lùi.
create or replace function public.staff_perf_daily(
  p_program text, p_reached uuid[], p_completed uuid[], p_lost uuid[], p_order jsonb)
returns jsonb
language sql stable
set search_path = public
as $$
  with t as (
    select id, assignee_email, reporter_email, status, created_at, closed_at, custom_values
    from tasks where archived_at is null
  ),
  -- Task tạo mới / hồ sơ Enrollment thêm mới: tính cho người tạo.
  tcr as (
    select (created_at at time zone 'America/Chicago')::date as d, lower(reporter_email) as e, count(*) as n
    from t group by 1, 2
  ),
  radd as (
    select (r.created_at at time zone 'America/Chicago')::date as d, lower(r.created_by_email) as e, count(*) as n
    from enrollment_records r
    where r.archived_at is null and (p_program is null or r.program = p_program)
    group by 1, 2
  ),
  rec as (
    select (c.assigned_at at time zone 'America/Chicago')::date as d, lower(c.email) as e, count(*) as n
    from task_assignment_cycles c join t on t.id = c.task_id
    group by 1, 2
  ),
  done as (
    select (t.closed_at at time zone 'America/Chicago')::date as d, o.e,
      count(*) as n,
      count(*) filter (where exists (select 1 from task_overdue_events v where v.task_id = t.id)) as late,
      count(*) filter (where (t.custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
        and (t.closed_at at time zone 'America/Chicago')::date > (t.custom_values->>'due_date')::date) as due_late
    from t cross join lateral staff_perf_task_owners(t.id, t.closed_at, t.assignee_email) as o(e)
    where t.status = 'done' and t.closed_at is not null
    group by 1, 2
  ),
  reop as (
    select (a.created_at at time zone 'America/Chicago')::date as d, o.e, count(*) as n
    from task_activity a join t on t.id = a.task_id
    cross join lateral staff_perf_task_owners(t.id, a.created_at, t.assignee_email) as o(e)
    where a.type = 'task_reopened'
    group by 1, 2
  ),
  com as (
    select d, e, sum(n) as n from (
      select (a.created_at at time zone 'America/Chicago')::date as d, lower(a.actor_email) as e, count(*) as n
      from task_activity a join t on t.id = a.task_id
      where a.type = 'comment_added' and a.actor_email is not null
      group by 1, 2
      union all
      select (a.created_at at time zone 'America/Chicago')::date, lower(a.actor_email), count(*)
      from enrollment_activity a join enrollment_records r on r.id = a.record_id
      where a.type = 'comment_added' and a.actor_email is not null and r.archived_at is null
        and (p_program is null or r.program = p_program)
      group by 1, 2
    ) x group by 1, 2
  ),
  h as (
    select h.record_id, h.changed_at, h.to_option_id as tt,
      lower(coalesce(r.responsible_enroll_email, h.changed_by_email)) as e,
      (p_order->>(h.from_option_id::text))::int as fo,
      (p_order->>(h.to_option_id::text))::int as too
    from enrollment_stage_history h
    join enrollment_records r on r.id = h.record_id
    where r.archived_at is null and (p_program is null or r.program = p_program)
  ),
  enr as (
    select (changed_at at time zone 'America/Chicago')::date as d, e,
      count(*) filter (where not (tt = any(p_lost)) and too > fo) as mv,
      count(*) filter (where not (tt = any(p_lost)) and too < fo) as bk,
      count(*) filter (where tt = any(p_completed)) as cp,
      count(*) filter (where tt = any(p_lost)) as lo
    from h where e is not null
    group by 1, 2
  ),
  first_reach as (
    select distinct on (record_id) record_id, changed_at, e
    from h where tt = any(p_reached)
    order by record_id, changed_at
  ),
  reach as (
    select (changed_at at time zone 'America/Chicago')::date as d, e, count(*) as n
    from first_reach where e is not null group by 1, 2
  ),
  keys as (
    select d, e from rec union select d, e from done union select d, e from reop
    union select d, e from com union select d, e from enr union select d, e from reach
    union select d, e from tcr union select d, e from radd
  )
  select coalesce(jsonb_agg(jsonb_build_array(
      k.d, k.e, coalesce(rec.n, 0), coalesce(done.n, 0), coalesce(done.late, 0), coalesce(done.due_late, 0),
      coalesce(reop.n, 0), coalesce(com.n, 0), coalesce(enr.mv, 0), coalesce(enr.bk, 0),
      coalesce(reach.n, 0), coalesce(enr.cp, 0), coalesce(enr.lo, 0),
      coalesce(tcr.n, 0), coalesce(radd.n, 0)) order by k.d, k.e), '[]'::jsonb)
  from keys k
  left join rec using (d, e) left join done using (d, e) left join reop using (d, e)
  left join com using (d, e) left join enr using (d, e) left join reach using (d, e)
  left join tcr using (d, e) left join radd using (d, e)
  where k.e is not null;
$$;

-- Số Task cả công ty theo (ngày Texas, danh mục) — mỗi task tính một lần, không chia người.
-- Mỗi phần tử: [day, category_id, created, done, done_late_sla, done_late_due, reopened, cancelled]
create or replace function public.staff_perf_task_daily()
returns jsonb
language sql stable
set search_path = public
as $$
  with t as (
    select id, category_id, status, created_at, closed_at, custom_values
    from tasks where archived_at is null
  ),
  cr as (
    select (created_at at time zone 'America/Chicago')::date as d, category_id as c, count(*) as n
    from t group by 1, 2
  ),
  dn as (
    select (closed_at at time zone 'America/Chicago')::date as d, category_id as c, count(*) as n,
      count(*) filter (where exists (select 1 from task_overdue_events v where v.task_id = t.id)) as late,
      count(*) filter (where (custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
        and (closed_at at time zone 'America/Chicago')::date > (custom_values->>'due_date')::date) as due_late
    from t where status = 'done' and closed_at is not null group by 1, 2
  ),
  cn as (
    select (closed_at at time zone 'America/Chicago')::date as d, category_id as c, count(*) as n
    from t where status = 'cancel' and closed_at is not null group by 1, 2
  ),
  ro as (
    select (a.created_at at time zone 'America/Chicago')::date as d, t.category_id as c, count(*) as n
    from task_activity a join t on t.id = a.task_id
    where a.type = 'task_reopened' group by 1, 2
  ),
  keys as (select d, c from cr union select d, c from dn union select d, c from cn union select d, c from ro)
  select coalesce(jsonb_agg(jsonb_build_array(
      k.d, k.c, coalesce(cr.n, 0), coalesce(dn.n, 0), coalesce(dn.late, 0), coalesce(dn.due_late, 0),
      coalesce(ro.n, 0), coalesce(cn.n, 0)) order by k.d), '[]'::jsonb)
  from keys k
  left join cr on cr.d = k.d and cr.c is not distinct from k.c
  left join dn on dn.d = k.d and dn.c is not distinct from k.c
  left join cn on cn.d = k.d and cn.c is not distinct from k.c
  left join ro on ro.d = k.d and ro.c is not distinct from k.c;
$$;

-- Số Enrollment cả công ty theo (ngày Texas, chương trình) — không chia người, đếm cả
-- hồ sơ không có người phụ trách. Mỗi phần tử:
-- [day, program, added, moved_forward, moved_back, reached_enrolled, completed, lost]
create or replace function public.staff_perf_program_daily(
  p_reached uuid[], p_completed uuid[], p_lost uuid[], p_order jsonb)
returns jsonb
language sql stable
set search_path = public
as $$
  with r as (
    select id, program, created_at from enrollment_records where archived_at is null
  ),
  added as (
    select (created_at at time zone 'America/Chicago')::date as d, program as p, count(*) as n
    from r group by 1, 2
  ),
  h as (
    select h.record_id, h.changed_at, h.to_option_id as tt, r.program as p,
      (p_order->>(h.from_option_id::text))::int as fo,
      (p_order->>(h.to_option_id::text))::int as too
    from enrollment_stage_history h join r on r.id = h.record_id
  ),
  ev as (
    select (changed_at at time zone 'America/Chicago')::date as d, p,
      count(*) filter (where not (tt = any(p_lost)) and too > fo) as mv,
      count(*) filter (where not (tt = any(p_lost)) and too < fo) as bk,
      count(*) filter (where tt = any(p_completed)) as cp,
      count(*) filter (where tt = any(p_lost)) as lo
    from h group by 1, 2
  ),
  first_reach as (
    select distinct on (record_id) record_id, changed_at, p
    from h where tt = any(p_reached)
    order by record_id, changed_at
  ),
  reach as (
    select (changed_at at time zone 'America/Chicago')::date as d, p, count(*) as n
    from first_reach group by 1, 2
  ),
  keys as (select d, p from added union select d, p from ev union select d, p from reach)
  select coalesce(jsonb_agg(jsonb_build_array(
      k.d, k.p, coalesce(added.n, 0), coalesce(ev.mv, 0), coalesce(ev.bk, 0),
      coalesce(reach.n, 0), coalesce(ev.cp, 0), coalesce(ev.lo, 0)) order by k.d, k.p), '[]'::jsonb)
  from keys k left join added using (d, p) left join ev using (d, p) left join reach using (d, p);
$$;

-- Số của một khoảng ngày Texas [p_from, p_to] mà không cộng dồn từ số ngày được.
create or replace function public.staff_perf_range(
  p_from date, p_to date, p_program text, p_reached uuid[], p_completed uuid[], p_lost uuid[], p_order jsonb)
returns jsonb
language sql stable
set search_path = public
as $$
  with bounds as (
    select (p_from::timestamp at time zone 'America/Chicago') as lo,
           ((p_to + 1)::timestamp at time zone 'America/Chicago') as hi
  ),
  t as (
    select id, display_number, title, category_id, priority, status, assignee_email,
           created_at, closed_at, in_progress_seconds, custom_values
    from tasks where archived_at is null
  ),
  -- Chu kỳ stage đã kết thúc trong khoảng, gán cho người được giao lúc kết thúc.
  cyc as (
    select o.e, c.stage, c.to_status, c.duration_seconds
    from task_stage_cycles c join t on t.id = c.task_id
    cross join lateral staff_perf_task_owners(t.id, c.ended_at, t.assignee_email) as o(e), bounds b
    where c.ended_at >= b.lo and c.ended_at < b.hi and c.stage <> 'backlog' and c.duration_seconds is not null
  ),
  cyc_agg as (
    select e, stage, to_status, count(*) as n,
      percentile_cont(0.5) within group (order by duration_seconds) as med,
      grouping(e, stage, to_status) as g
    from cyc group by grouping sets ((e, stage, to_status), (e, stage), (stage, to_status), (stage))
  ),
  task_path as (
    select c.task_id,
      case
        when bool_or(c.stage = 'billing') then 'billing'
        when count(*) filter (where c.stage = 'in_progress') > 1 then 'loop'
        when bool_or(c.stage = 'waiting') then 'waiting'
        else 'direct'
      end as path,
      count(*) filter (where c.stage = 'done' and c.to_status is not null) as reopened
    from task_stage_cycles c group by c.task_id
  ),
  done as (
    select t.id, t.category_id, t.priority,
      extract(epoch from t.closed_at - t.created_at) as lead,
      coalesce(t.in_progress_seconds, 0) as handling,
      ((t.custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$') as has_due,
      exists (select 1 from task_overdue_events v where v.task_id = t.id) as late,
      ((t.custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
        and (t.closed_at at time zone 'America/Chicago')::date > (t.custom_values->>'due_date')::date) as due_late,
      coalesce(p.path, 'direct') as path, coalesce(p.reopened, 0) as reopened, o.e
    from t left join task_path p on p.task_id = t.id
    cross join lateral staff_perf_task_owners(t.id, t.closed_at, t.assignee_email) as o(e), bounds b
    where t.status = 'done' and t.closed_at >= b.lo and t.closed_at < b.hi
  ),
  -- Công ty đếm mỗi task một lần (task giao nhiều người có nhiều dòng trong done).
  done_agg as (
    select e, category_id, priority, path, count(distinct id) as n,
      count(distinct id) filter (where late) as late, count(distinct id) filter (where due_late) as due_late,
      count(distinct id) filter (where reopened > 0) as reopened,
      count(distinct id) filter (where has_due) as with_due,
      percentile_cont(0.5) within group (order by handling) as med_handling,
      percentile_cont(0.5) within group (order by lead) as med_lead,
      grouping(e, category_id, priority, path) as g
    from done
    group by grouping sets ((e), (), (e, category_id), (category_id), (e, priority), (priority), (e, path), (path))
  ),
  touched as (
    select t.*,
      greatest(t.created_at, coalesce((select max(coalesce(c.ended_at, c.started_at)) from task_stage_cycles c where c.task_id = t.id), t.created_at)) as last_at
    from t, bounds b
    where (t.created_at >= b.lo and t.created_at < b.hi)
       or exists (select 1 from task_stage_cycles c where c.task_id = t.id
                  and ((c.started_at >= b.lo and c.started_at < b.hi) or (c.ended_at >= b.lo and c.ended_at < b.hi)))
  ),
  log as (
    select x.id, x.display_number, x.title, x.category_id, x.priority, x.status, x.created_at, x.last_at,
      (select coalesce(jsonb_agg(lower(a.email)), '[]'::jsonb) from task_assignees a where a.task_id = x.id) as owners,
      (select coalesce(jsonb_agg(jsonb_build_array(c.stage, extract(epoch from c.started_at)::bigint, extract(epoch from c.ended_at)::bigint) order by c.started_at), '[]'::jsonb)
         from task_stage_cycles c where c.task_id = x.id and c.stage not in ('backlog')) as segs,
      exists (select 1 from task_overdue_events v where v.task_id = x.id) as late,
      (lower(coalesce(x.assignee_email, ''))) as fallback_owner
    from touched x order by x.last_at desc limit 150
  ),
  reopens as (
    select a.task_id, t.display_number, t.category_id, a.created_at, a.meta->>'reason' as reason,
      (select coalesce(jsonb_agg(o.e), '[]'::jsonb) from staff_perf_task_owners(t.id, a.created_at, t.assignee_email) as o(e)) as owners
    from task_activity a join t on t.id = a.task_id, bounds b
    where a.type = 'task_reopened' and a.created_at >= b.lo and a.created_at < b.hi
    order by a.created_at desc limit 300
  ),
  h as (
    select h.record_id, r.program, h.from_option_id, h.to_option_id, h.changed_at,
      lower(coalesce(r.responsible_enroll_email, h.changed_by_email)) as e,
      extract(epoch from h.changed_at - coalesce(
        lag(h.changed_at) over (partition by h.record_id order by h.changed_at), r.created_at)) as dwell,
      r.created_at
    from enrollment_stage_history h
    join enrollment_records r on r.id = h.record_id
    where r.archived_at is null and (p_program is null or r.program = p_program)
  ),
  steps as (
    select x.e, x.program, x.from_option_id,
      count(*) filter (where x.dir = 1) as fw, count(*) filter (where x.dir = -1) as bk,
      count(*) filter (where x.dir = 0) as lo,
      percentile_cont(0.5) within group (order by x.dwell) filter (where x.dir = 1) as med,
      grouping(x.e) as g
    from (
      select h.*, case
        when h.to_option_id = any(p_lost) then 0
        when (p_order->>(h.to_option_id::text))::int > (p_order->>(h.from_option_id::text))::int then 1
        when (p_order->>(h.to_option_id::text))::int < (p_order->>(h.from_option_id::text))::int then -1
      end as dir
      from h, bounds b
      where h.changed_at >= b.lo and h.changed_at < b.hi and h.from_option_id is not null
    ) x
    where x.dir is not null
    group by grouping sets ((x.e, x.program, x.from_option_id), (x.program, x.from_option_id))
  ),
  first_reach as (
    select distinct on (record_id) record_id, changed_at, e, created_at
    from h where to_option_id = any(p_reached)
    order by record_id, changed_at
  ),
  reach as (
    select f.e, count(*) as n,
      percentile_cont(0.5) within group (order by extract(epoch from f.changed_at - f.created_at)) as med,
      grouping(f.e) as g
    from first_reach f, bounds b
    where f.changed_at >= b.lo and f.changed_at < b.hi
    group by grouping sets ((f.e), ())
  ),
  -- Hồ sơ thêm mới trong khoảng và kết quả hiện tại của chúng (theo chương trình × Agent × người thêm).
  added as (
    select r.program, lower(r.agent_email) as agent, lower(r.created_by_email) as creator, count(*) as n,
      count(*) filter (where coalesce(r.stage_id = any(p_reached), false)
        or exists (select 1 from enrollment_stage_history x where x.record_id = r.id and x.to_option_id = any(p_reached))) as reached,
      count(*) filter (where coalesce(r.stage_id = any(p_completed), false)) as completed,
      count(*) filter (where coalesce(r.stage_id = any(p_lost), false)) as lost,
      count(*) filter (where r.closed_at is null and not coalesce(r.stage_id = any(p_lost) or r.stage_id = any(p_completed), false)) as open
    from enrollment_records r, bounds b
    where r.archived_at is null and (p_program is null or r.program = p_program)
      and r.created_at >= b.lo and r.created_at < b.hi
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'added', (select coalesce(jsonb_agg(jsonb_build_array(program, agent, creator, n, reached, completed, lost, open)), '[]'::jsonb) from added),
    'cycles', (select coalesce(jsonb_agg(jsonb_build_array(e, stage, to_status, n, round(med), g)), '[]'::jsonb) from cyc_agg),
    'done', (select coalesce(jsonb_agg(jsonb_build_array(e, category_id, priority, path, n, late, due_late, reopened,
              with_due, round(med_handling), round(med_lead), g)), '[]'::jsonb) from done_agg),
    'log', (select coalesce(jsonb_agg(jsonb_build_array(id, display_number, left(title, 90), category_id, priority, status, extract(epoch from created_at)::bigint,
              extract(epoch from last_at)::bigint, owners, segs, late, fallback_owner) order by last_at desc), '[]'::jsonb) from log),
    'reopens', (select coalesce(jsonb_agg(jsonb_build_array(task_id, display_number, category_id, extract(epoch from created_at)::bigint, reason, owners)
              order by created_at desc), '[]'::jsonb) from reopens),
    'steps', (select coalesce(jsonb_agg(jsonb_build_array(e, program, from_option_id, fw, bk, lo, round(med), g)), '[]'::jsonb) from steps),
    'reach', (select coalesce(jsonb_agg(jsonb_build_array(e, n, round(med), g)), '[]'::jsonb) from reach)
  );
$$;

-- Số lúc gọi: task đang mở, hồ sơ đang giữ theo stage, ngưỡng kẹt.
-- p_open: option id của các stage còn đang làm (không Final, không mất).
-- Ngưỡng kẹt một stage = p90 thời gian ở stage đó của các lần đã rời stage trong
-- 90 ngày (≥ 5 mẫu), thiếu mẫu thì p_threshold_days ngày. Không dùng 2 × median:
-- median chỉ thấy hồ sơ đã rời stage (thường là hồ sơ nhanh) nên quá thấp —
-- 6-Enrolled median 0,9 ngày trong khi hồ sơ đang nằm đó median 10 ngày.
-- Task dùng cùng luật (taskStageP90).
create or replace function public.staff_perf_now(p_program text, p_open uuid[], p_threshold_days int)
returns jsonb
language sql stable
set search_path = public
as $$
  with open_tasks as (
    select t.id, t.display_number, t.title, t.category_id, t.priority, t.status, t.created_at,
      coalesce(case t.status
        when 'todo' then t.todo_started_at
        when 'in_progress' then t.in_progress_at
        when 'waiting' then t.waiting_started_at
        when 'billing' then t.billing_started_at end, t.created_at) as since,
      (t.status = 'in_progress' and t.overdue_flagged_at is not null) as sla_overdue,
      ((t.custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
        and (t.custom_values->>'due_date')::date < (now() at time zone 'America/Chicago')::date) as due_overdue,
      coalesce((select jsonb_agg(lower(a.email)) from task_assignees a where a.task_id = t.id),
               case when t.assignee_email is null then '[]'::jsonb else jsonb_build_array(lower(t.assignee_email)) end) as owners
    from tasks t
    where t.archived_at is null and t.status in ('todo', 'in_progress', 'waiting', 'billing')
  ),
  task_med as (
    select stage, percentile_cont(0.9) within group (order by duration_seconds) as med
    from task_stage_cycles
    where ended_at >= now() - interval '90 days' and duration_seconds is not null and stage <> 'backlog'
    group by stage
  ),
  stage_med as (
    select stage_id, count(*) as n, percentile_cont(0.9) within group (order by duration_seconds) as med
    from enrollment_stage_cycles
    where kind = 'dwell' and source = 'live' and ended_at >= now() - interval '90 days' and duration_seconds is not null
    group by stage_id
  ),
  thresholds as (
    select o.id as stage_id,
      case when m.n >= 5 then m.med else p_threshold_days * 86400 end as secs
    from enrollment_options o left join stage_med m on m.stage_id = o.id
    where o.id = any(p_open)
  ),
  recs as (
    select lower(r.responsible_enroll_email) as e, r.program, r.stage_id,
      coalesce(r.stage_entered_at, r.created_at) as entered,
      coalesce(r.last_work_activity_at, r.last_activity_at, r.created_at) as touched,
      th.secs
    from enrollment_records r join thresholds th on th.stage_id = r.stage_id
    where r.archived_at is null and r.closed_at is null and (p_program is null or r.program = p_program)
  ),
  backlog as (
    select category_id, count(*) as n, extract(epoch from min(created_at))::bigint as oldest
    from tasks where archived_at is null and status = 'backlog'
    group by category_id
  )
  select jsonb_build_object(
    -- [category_id, n, oldest created epoch]
    'backlog', (select coalesce(jsonb_agg(jsonb_build_array(category_id, n, oldest)), '[]'::jsonb) from backlog),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_array(id, display_number, left(title, 90), category_id, priority, status,
               extract(epoch from created_at)::bigint, extract(epoch from since)::bigint, sla_overdue, due_overdue, owners)), '[]'::jsonb) from open_tasks),
    'taskStageP90', (select coalesce(jsonb_object_agg(stage, round(med)), '{}'::jsonb) from task_med),
    'records', (select coalesce(jsonb_agg(jsonb_build_array(e, program, stage_id, n, stuck, silent, oldest)), '[]'::jsonb) from (
               select e, program, stage_id, count(*) as n,
                 count(*) filter (where extract(epoch from now() - entered) > secs) as stuck,
                 count(*) filter (where now() - touched > make_interval(days => p_threshold_days)) as silent,
                 extract(epoch from min(entered))::bigint as oldest
               from recs group by e, program, stage_id) g),
    'thresholds', (select coalesce(jsonb_object_agg(stage_id, round(secs)), '{}'::jsonb) from thresholds)
  );
$$;

revoke all on function public.staff_perf_daily(text, uuid[], uuid[], uuid[], jsonb) from public, anon, authenticated;
revoke all on function public.staff_perf_task_daily() from public, anon, authenticated;
revoke all on function public.staff_perf_now(text, uuid[], int) from public, anon, authenticated;
revoke all on function public.staff_perf_program_daily(uuid[], uuid[], uuid[], jsonb) from public, anon, authenticated;
revoke all on function public.staff_perf_range(date, date, text, uuid[], uuid[], uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.staff_perf_daily(text, uuid[], uuid[], uuid[], jsonb) to service_role;
grant execute on function public.staff_perf_task_daily() to service_role;
grant execute on function public.staff_perf_now(text, uuid[], int) to service_role;
grant execute on function public.staff_perf_program_daily(uuid[], uuid[], uuid[], jsonb) to service_role;
grant execute on function public.staff_perf_range(date, date, text, uuid[], uuid[], uuid[], jsonb) to service_role;

commit;

-- Kiểm
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
  has_function_privilege('anon', p.oid, 'execute') as anon_can
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'staff_perf_%' order by 1;
