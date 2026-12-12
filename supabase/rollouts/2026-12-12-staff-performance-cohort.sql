-- =====================================================================
-- Staff Performance Dashboard — một mẫu chung (2026-12-12, lần 3)
--
-- Bảo xem bản 2: số khó hiểu vì không cùng mẫu (181 hồ sơ thêm mới nhưng 1.201 lần
-- tiến stage của cả hồ sơ cũ; "đang mở" không theo filter). Quyết định: chọn khoảng
-- ngày nào thì chỉ tính hồ sơ / task TẠO trong khoảng đó, giống Enrollment Overview.
--
-- Vì dữ liệu nhỏ (~1.550 hồ sơ, ~860 task), hai hàm mới trả từng hồ sơ / task dạng
-- gọn; trang tự lọc theo ngày tạo và tính mọi số từ cùng một danh sách:
--   staff_perf_records  mỗi hồ sơ Enrollment (stage, người phụ trách, Agent, người
--                       thêm, lần đầu tới Enrolled, số lần tiến/lùi, stage xa nhất)
--   staff_perf_tasks    mỗi task (trạng thái, người làm, trễ SLA, Due Date, thời gian
--                       làm, đường đi, số lần mở lại, đang ở stage từ khi nào)
--   staff_perf_stage_moves mỗi lần enrollment / task vào một stage (bảng stage × ngày)
--   staff_perf_thresholds  ngưỡng "kẹt quá lâu" của từng stage Enrollment và trạng thái task
-- Xoá 5 hàm cũ không còn dùng: staff_perf_daily, staff_perf_task_daily,
-- staff_perf_program_daily, staff_perf_range, staff_perf_now.
-- Chạy SAU hai rollout 2026-12-12-staff-performance*.sql. Idempotent.
-- =====================================================================

begin;

drop function if exists public.staff_perf_daily(text, uuid[], uuid[], uuid[], jsonb);
drop function if exists public.staff_perf_task_daily();
drop function if exists public.staff_perf_program_daily(uuid[], uuid[], uuid[], jsonb);
drop function if exists public.staff_perf_range(date, date, text, uuid[], uuid[], uuid[], jsonb);
drop function if exists public.staff_perf_range(date, date, text, uuid[], uuid[], jsonb);
drop function if exists public.staff_perf_now(text, uuid[], int);

-- { taskStageP90: { status: giây }, thresholds: { stage_id: giây } }
-- Task: p90 thời gian nằm ở mỗi trạng thái, 90 ngày qua. Enrollment: p90 thời gian
-- nằm ở stage trước khi rời đi, 90 ngày qua, khi có ít nhất 5 lần; ít hơn thì dùng
-- số ngày của Enrollment Overview (p_threshold_days).
create or replace function public.staff_perf_thresholds(p_open uuid[], p_threshold_days int)
returns jsonb
language sql stable
set search_path = public
as $$
  with task_p90 as (
    select stage, percentile_cont(0.9) within group (order by duration_seconds) as secs
    from task_stage_cycles
    where ended_at >= now() - interval '90 days' and duration_seconds is not null and stage <> 'backlog'
    group by stage
  ),
  stage_p90 as (
    select stage_id, count(*) as n, percentile_cont(0.9) within group (order by duration_seconds) as secs
    from enrollment_stage_cycles
    where kind = 'dwell' and source = 'live' and ended_at >= now() - interval '90 days' and duration_seconds is not null
    group by stage_id
  )
  select jsonb_build_object(
    'taskStageP90', (select coalesce(jsonb_object_agg(stage, round(secs)), '{}'::jsonb) from task_p90),
    'thresholds', (select coalesce(jsonb_object_agg(o.id, round(case when m.n >= 5 then m.secs else p_threshold_days * 86400 end)), '{}'::jsonb)
                   from enrollment_options o left join stage_p90 m on m.stage_id = o.id
                   where o.id = any(p_open))
  );
$$;

-- Mỗi phần tử: [id, program, created epoch, stage_id, responsible, agent, created_by,
--   first reached-Enrolled epoch, stage entered epoch, last work epoch,
--   moves forward, moves back, furthest stage order, closed epoch]
-- p_order: { option_id: thứ tự } — stage không có thứ tự thì không tính tới/lùi.
create or replace function public.staff_perf_records(p_program text, p_reached uuid[], p_lost uuid[], p_order jsonb)
returns jsonb
language sql stable
set search_path = public
as $$
  with r as (
    select id, program, created_at, stage_id, responsible_enroll_email, agent_email, created_by_email,
      coalesce(stage_entered_at, created_at) as entered,
      coalesce(last_work_activity_at, last_activity_at, created_at) as touched,
      closed_at
    from enrollment_records
    where archived_at is null and (p_program is null or program = p_program)
  ),
  h as (
    select h.record_id, h.changed_at, h.to_option_id,
      (p_order->>(h.from_option_id::text))::int as fo,
      (p_order->>(h.to_option_id::text))::int as too
    from enrollment_stage_history h join r on r.id = h.record_id
  ),
  agg as (
    select record_id,
      min(changed_at) filter (where to_option_id = any(p_reached)) as reached_at,
      count(*) filter (where not (to_option_id = any(p_lost)) and too > fo) as fw,
      count(*) filter (where not (to_option_id = any(p_lost)) and too < fo) as bk,
      max(too) filter (where not (to_option_id = any(p_lost))) as max_order
    from h group by record_id
  )
  select coalesce(jsonb_agg(jsonb_build_array(
      r.id, r.program, extract(epoch from r.created_at)::bigint, r.stage_id,
      lower(r.responsible_enroll_email), lower(r.agent_email), lower(r.created_by_email),
      extract(epoch from a.reached_at)::bigint, extract(epoch from r.entered)::bigint, extract(epoch from r.touched)::bigint,
      coalesce(a.fw, 0), coalesce(a.bk, 0), a.max_order, extract(epoch from r.closed_at)::bigint)), '[]'::jsonb)
  from r left join agg a on a.record_id = r.id;
$$;

-- Mỗi phần tử: [id, number, title, category_id, priority, status, created epoch, closed epoch,
--   reporter, owners, went overdue (SLA), due_date, work seconds, path, times reopened,
--   current stage since epoch, SLA overdue now]
-- owners: task Done → người được giao lúc Done (staff_perf_task_owners); còn lại → người đang được giao.
create or replace function public.staff_perf_tasks()
returns jsonb
language sql stable
set search_path = public
as $$
  with t as (
    select * from tasks where archived_at is null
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
  )
  select coalesce(jsonb_agg(jsonb_build_array(
      t.id, t.display_number, left(t.title, 80), t.category_id, t.priority, t.status,
      extract(epoch from t.created_at)::bigint, extract(epoch from t.closed_at)::bigint,
      lower(t.reporter_email),
      case when t.status = 'done' and t.closed_at is not null
        then (select coalesce(jsonb_agg(o.e), '[]'::jsonb) from staff_perf_task_owners(t.id, t.closed_at, t.assignee_email) as o(e))
        else coalesce((select jsonb_agg(lower(a.email)) from task_assignees a where a.task_id = t.id),
                      case when t.assignee_email is null then '[]'::jsonb else jsonb_build_array(lower(t.assignee_email)) end)
      end,
      exists (select 1 from task_overdue_events v where v.task_id = t.id),
      case when (t.custom_values->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$' then t.custom_values->>'due_date' end,
      coalesce(t.in_progress_seconds, 0),
      coalesce(p.path, 'direct'), coalesce(p.reopened, 0),
      extract(epoch from coalesce(case t.status
        when 'todo' then t.todo_started_at
        when 'in_progress' then t.in_progress_at
        when 'waiting' then t.waiting_started_at
        when 'billing' then t.billing_started_at end, t.created_at))::bigint,
      (t.status = 'in_progress' and t.overdue_flagged_at is not null))), '[]'::jsonb)
  from t left join task_path p on p.task_id = t.id;
$$;

-- { enrollment: [[record_id, epoch, to_option_id]], task: [[task_id, epoch, stage]] }
-- Mỗi lần vào một stage, kể cả stage đầu tiên lúc được thêm / tạo.
create or replace function public.staff_perf_stage_moves()
returns jsonb
language sql stable
set search_path = public
as $$
  select jsonb_build_object(
    'enrollment', (select coalesce(jsonb_agg(jsonb_build_array(h.record_id, extract(epoch from h.changed_at)::bigint, h.to_option_id)), '[]'::jsonb)
                   from enrollment_stage_history h join enrollment_records r on r.id = h.record_id
                   where r.archived_at is null and h.to_option_id is not null),
    'task', (select coalesce(jsonb_agg(jsonb_build_array(c.task_id, extract(epoch from c.started_at)::bigint, c.stage)), '[]'::jsonb)
             from task_stage_cycles c join tasks t on t.id = c.task_id
             where t.archived_at is null)
  );
$$;

revoke all on function public.staff_perf_records(text, uuid[], uuid[], jsonb) from public, anon, authenticated;
revoke all on function public.staff_perf_tasks() from public, anon, authenticated;
revoke all on function public.staff_perf_thresholds(uuid[], int) from public, anon, authenticated;
revoke all on function public.staff_perf_stage_moves() from public, anon, authenticated;
grant execute on function public.staff_perf_records(text, uuid[], uuid[], jsonb) to service_role;
grant execute on function public.staff_perf_tasks() to service_role;
grant execute on function public.staff_perf_thresholds(uuid[], int) to service_role;
grant execute on function public.staff_perf_stage_moves() to service_role;

notify pgrst, 'reload schema';

commit;

-- Kiểm
select p.proname, pg_get_function_identity_arguments(p.oid) as args,
  has_function_privilege('anon', p.oid, 'execute') as anon_can
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname like 'staff_perf_%' order by 1;
