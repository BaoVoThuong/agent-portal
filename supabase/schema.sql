-- Run this once in the Supabase SQL editor to set up the database.

create extension if not exists "pgcrypto";

do $$
begin
  if to_regclass('public.health_mart') is not null
    and to_regclass('public.health_raw_data') is null then
    alter table public.health_mart rename to health_raw_data;
  end if;
end $$;


create table if not exists portal_account (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text,
  password_hash text,
  role text not null default 'agent',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table portal_account
add column if not exists role text not null default 'agent';

alter table portal_account
add column if not exists is_active boolean not null default true;

alter table portal_account
add column if not exists created_at timestamptz not null default now();

alter table portal_account
add column if not exists agent_id text;

-- agent_id là duy nhất khi có giá trị (account cũ có thể null).
create unique index if not exists portal_account_agent_id_key
  on portal_account (agent_id)
  where agent_id is not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'portal_account_role_check'
  ) then
    alter table portal_account
    add constraint portal_account_role_check check (role in ('admin', 'agent'));
  end if;
end $$;

create index if not exists portal_account_email_idx on portal_account (email);
create index if not exists portal_account_active_idx on portal_account (is_active);

-- Position catalog (rollout 2026-10-16-positions.sql). `kind` says which
-- Agent/Assistant facts a Position stands for; it never grants or removes a
-- permission. System rows are found by system_key, never by name, and cannot
-- be edited or deleted.
create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('agent', 'assistant', 'cs', 'other')),
  system_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists positions_name_key on positions (lower(btrim(name)));

insert into positions (name, kind, system_key) values
  ('Agent', 'agent', 'agent'),
  ('Assistant', 'assistant', 'assistant'),
  ('Customer Service', 'cs', 'cs'),
  ('CS Manager', 'cs', 'cs_manager')
on conflict (system_key) do nothing;

-- Rename / re-kind a Position only while nobody holds it. FOR UPDATE on the
-- row blocks the FOR KEY SHARE lock that assigning it to an account takes, so
-- an assignment either commits first (and is seen below) or waits.
create or replace function public.update_unused_position(
  p_id uuid,
  p_name text,
  p_kind text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_system_key text;
begin
  select system_key into current_system_key
  from public.positions
  where id = p_id
  for update;
  if not found then
    raise exception 'POSITION_NOT_FOUND';
  end if;
  if current_system_key is not null then
    raise exception 'POSITION_SYSTEM';
  end if;
  if exists (select 1 from public.portal_account where position_id = p_id) then
    raise exception 'POSITION_IN_USE';
  end if;

  update public.positions
  set name = btrim(p_name), kind = p_kind, updated_at = now()
  where id = p_id;
end;
$$;

revoke all on function public.update_unused_position(uuid, text, text) from public, anon, authenticated;
grant execute on function public.update_unused_position(uuid, text, text) to service_role;

-- One primary Position per account. A Position in use cannot be deleted.
alter table portal_account
add column if not exists position_id uuid references positions(id) on delete restrict;
create index if not exists portal_account_position_idx on portal_account (position_id);

-- Direct manager: the management tree only. Grants nothing.
alter table portal_account
add column if not exists manager_id uuid references portal_account(id) on delete set null;
create index if not exists portal_account_manager_idx on portal_account (manager_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'portal_account_manager_not_self'
      and conrelid = 'public.portal_account'::regclass
  ) then
    alter table portal_account
      add constraint portal_account_manager_not_self
      check (manager_id is null or manager_id <> id);
  end if;
end $$;

create or replace function public.portal_account_manager_no_cycle()
returns trigger
language plpgsql
as $$
declare
  walker uuid;
  hops integer := 0;
begin
  if new.manager_id is null then return new; end if;

  -- Đi ngược lên từ manager mới. Nếu gặp lại chính mình thì phép gán này đóng
  -- một vòng.
  walker := new.manager_id;
  while walker is not null loop
    if walker = new.id then
      raise exception 'PORTAL_ACCOUNT_MANAGER_CYCLE'
        using hint = 'Không thể đặt người này làm manager: sẽ tạo thành vòng lặp trong sơ đồ tổ chức.';
    end if;

    -- Chốt chặn cuối: nếu dữ liệu ĐANG có sẵn một vòng từ trước (do lỗi nào đó
    -- lọt qua), vòng while này sẽ không bao giờ dừng. 100 cấp là quá thừa cho
    -- một tổ chức vài chục người, nên chạm tới ngưỡng nghĩa là dữ liệu đã hỏng.
    hops := hops + 1;
    if hops > 100 then
      raise exception 'PORTAL_ACCOUNT_MANAGER_CHAIN_TOO_DEEP'
        using hint = 'Chuỗi manager quá sâu hoặc đã có vòng lặp sẵn trong dữ liệu.';
    end if;

    select manager_id into walker from portal_account where id = walker;
  end loop;

  return new;
end $$;

drop trigger if exists portal_account_manager_no_cycle on portal_account;
create trigger portal_account_manager_no_cycle
  before insert or update of manager_id on portal_account
  for each row
  when (new.manager_id is not null)
  execute function public.portal_account_manager_no_cycle();

create table if not exists login_attempts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip text,
  success boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists login_attempts_email_idx
  on login_attempts (email, created_at);

create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  is_system boolean not null default false,
  is_active boolean not null default true,
  -- The role new Google sign-ups receive. At most one (partial unique index).
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table roles add column if not exists is_default boolean not null default false;
create unique index if not exists roles_single_default_idx on roles (is_default) where is_default;

create table if not exists permissions (
  key text primary key,
  label text not null,
  description text,
  group_key text not null,
  group_label text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table permissions
add column if not exists description text;

create table if not exists role_permissions (
  role_id uuid not null references roles(id) on delete cascade,
  permission_key text not null references permissions(key) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (role_id, permission_key)
);

create table if not exists user_roles (
  user_id uuid not null references portal_account(id) on delete cascade,
  role_id uuid not null references roles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, role_id)
);

create index if not exists roles_active_idx on roles (is_active);
create index if not exists permissions_group_idx on permissions (group_key, sort_order);
create index if not exists role_permissions_role_idx on role_permissions (role_id);
create index if not exists role_permissions_permission_idx on role_permissions (permission_key);
create index if not exists user_roles_user_idx on user_roles (user_id);
create index if not exists user_roles_role_idx on user_roles (role_id);

create or replace function replace_role_permissions(
  target_role_id uuid,
  permission_keys text[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from role_permissions
  where role_id = target_role_id;

  insert into role_permissions (role_id, permission_key)
  select target_role_id, permission_key
  from unnest(coalesce(permission_keys, array[]::text[])) as permission_key
  on conflict (role_id, permission_key) do nothing;
end;
$$;

create or replace function replace_user_roles(
  target_user_id uuid,
  role_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  selected_role_id uuid;
begin
  select role_id into selected_role_id
  from unnest(coalesce(role_ids, array[]::uuid[])) with ordinality as selected(role_id, sort_order)
  order by sort_order
  limit 1;

  delete from user_roles
  where user_id = target_user_id;

  if selected_role_id is null then
    return;
  end if;

  insert into user_roles (user_id, role_id)
  values (target_user_id, selected_role_id)
  on conflict (user_id) do update set
    role_id = excluded.role_id,
    created_at = now();
end;
$$;

-- Account Manager writes in one transaction (review 2026-10-12, Codex 2 + 3).
--
-- Before: PATCH /api/admin/users/[id] replaced user_roles, THEN updated
-- portal_account in a second request. If the update failed (e.g. the trigger
-- that blocks deactivating an Agent who still owns Personal leads), the API
-- answered 409 but the role had already changed. The "at least one active
-- Admin" rule was a read before the write, so two concurrent demotions could
-- both pass it.
--
-- Now one RPC per write. Both take the same advisory lock and check the Admin
-- rule AFTER writing, inside the transaction, so a failure rolls everything
-- back. Only adds functions. Run BEFORE deploying the code that calls them.

create or replace function public.assert_active_admin_remains()
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- "Admin" is the one role known by name (src/lib/rbac/admin-role.ts).
  if not exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id and r.is_active
    join public.portal_account a on a.id = ur.user_id and a.is_active
    where lower(btrim(r.name)) = 'admin'
  ) then
    raise exception 'LAST_ADMIN';
  end if;
end;
$$;

-- Position S2 (rollout 2026-10-16-account-position-write.sql): update_account_atomic
-- also writes Position, the Agents an Assistant supports and the manager, and
-- projects them onto task_agents / agent_members exactly as the old Agent
-- membership API did. (The CS Manager guard was dropped 2026-10-17.)
create or replace function public.update_account_atomic(
  p_user_id uuid,
  p_patch jsonb,
  p_role_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
  v_email text;
  v_old_position uuid;
  v_old_manager uuid;
  v_old_kind text;
  v_new_position uuid;
  v_new_kind text;
  v_final_kind text;
  v_old_assists text[];
  v_desired text[];
  v_expected jsonb;
  v_manager uuid;
  v_membership_change boolean;
begin
  -- Every write that can remove an Admin takes this lock, so two concurrent
  -- demotions cannot both see "another Admin remains".
  perform pg_advisory_xact_lock(hashtextextended('portal_account:admin_invariant', 0));

  p_patch := coalesce(p_patch, '{}'::jsonb);
  v_membership_change := p_patch ?| array['position_id', 'assisted_agent_emails'];
  if v_membership_change then
    -- Same lock as create_agent_membership_atomic.
    perform pg_advisory_xact_lock(hashtextextended('assistant-memberships', 0));
  end if;

  select lower(btrim(a.email)), a.position_id, a.manager_id
    into v_email, v_old_position, v_old_manager
  from public.portal_account a
  where a.id = p_user_id
  for update;
  if not found then
    raise exception 'USER_NOT_FOUND';
  end if;

  select kind into v_old_kind from public.positions where id = v_old_position;
  v_old_assists := array(
    select distinct lower(btrim(m.agent_email))
    from public.agent_members m
    where lower(btrim(m.cs_email)) = v_email and m.is_assistant
    order by 1
  );

  if p_patch ? 'expected' then
    v_expected := p_patch->'expected';
    if nullif(v_expected->>'position_id', '')::uuid is distinct from v_old_position
      or nullif(v_expected->>'manager_id', '')::uuid is distinct from v_old_manager
      or array(
           select distinct lower(btrim(x))
           from jsonb_array_elements_text(coalesce(v_expected->'assisted_agent_emails', '[]'::jsonb)) x
           order by 1
         ) is distinct from v_old_assists
    then
      raise exception 'ACCOUNT_CONFIG_CONFLICT';
    end if;
  end if;

  if p_patch ? 'manager_id' then
    v_manager := nullif(p_patch->>'manager_id', '')::uuid;
    if v_manager is distinct from v_old_manager and v_manager is not null
      and not exists (select 1 from public.portal_account where id = v_manager and is_active)
    then
      raise exception 'MANAGER_INVALID';
    end if;
  end if;

  update public.portal_account set
    email = case when p_patch ? 'email' then p_patch->>'email' else email end,
    name = case when p_patch ? 'name' then p_patch->>'name' else name end,
    agent_id = case when p_patch ? 'agent_id' then p_patch->>'agent_id' else agent_id end,
    is_active = case when p_patch ? 'is_active' then (p_patch->>'is_active')::boolean else is_active end,
    password_hash = case when p_patch ? 'password_hash' then p_patch->>'password_hash' else password_hash end,
    manager_id = case when p_patch ? 'manager_id' then nullif(p_patch->>'manager_id', '')::uuid else manager_id end
  where id = p_user_id;

  if p_role_id is not null then
    perform public.replace_user_roles(p_user_id, array[p_role_id]);
  end if;

  v_final_kind := v_old_kind;
  if p_patch ? 'position_id' then
    v_new_position := nullif(p_patch->>'position_id', '')::uuid;
    if v_new_position is not null then
      select kind into v_new_kind from public.positions where id = v_new_position;
      if not found then
        raise exception 'POSITION_NOT_FOUND';
      end if;
    end if;

    if v_new_position is distinct from v_old_position then
      -- Leaving the Agent group: exactly delete_task_agent_atomic.
      if v_old_kind = 'agent' and v_new_kind is distinct from 'agent' then
        delete from public.agent_members where lower(btrim(agent_email)) = v_email;
        delete from public.task_agents where lower(btrim(email)) = v_email;
      end if;
      -- Leaving the Assistant group: drop this person's Assistant links.
      if v_old_kind = 'assistant' and v_new_kind is distinct from 'assistant' then
        delete from public.agent_members
        where lower(btrim(cs_email)) = v_email and is_assistant;
      end if;
      -- Joining the Agent group: the old "Add Agent".
      if v_new_kind = 'agent' and v_old_kind is distinct from 'agent' then
        if exists (
          select 1 from public.agent_members
          where lower(btrim(cs_email)) = v_email and is_assistant
        ) then
          raise exception 'AGENT_ASSISTANT_CONFLICT';
        end if;
        insert into public.task_agents (email) values (v_email)
        on conflict (email) do nothing;
      end if;

      update public.portal_account set position_id = v_new_position where id = p_user_id;
    end if;
    v_final_kind := v_new_kind;
  end if;

  if p_patch ? 'assisted_agent_emails' then
    v_desired := array(
      select distinct lower(btrim(x))
      from jsonb_array_elements_text(p_patch->'assisted_agent_emails') x
      where btrim(x) <> ''
      order by 1
    );
    if v_final_kind is distinct from 'assistant' then
      if cardinality(v_desired) > 0 then
        raise exception 'ASSISTANT_AGENTS_NEED_ASSISTANT_POSITION';
      end if;
    else
      if cardinality(v_desired) = 0 then
        raise exception 'ASSISTANT_NEEDS_AGENT';
      end if;
      if v_email = any(v_desired) then
        raise exception 'ASSISTANT_SELF_MEMBERSHIP';
      end if;
      if exists (select 1 from public.task_agents where lower(btrim(email)) = v_email) then
        raise exception 'AGENT_ASSISTANT_CONFLICT';
      end if;
      -- Same eligibility create_agent_membership_atomic checked: an Agent on
      -- the roster with an active account, and an active Assistant account.
      if exists (
        select 1 from unnest(v_desired) d
        where d <> all(v_old_assists)
          and not exists (
            select 1
            from public.task_agents t
            join public.portal_account acc on lower(btrim(acc.email)) = d and acc.is_active
            where lower(btrim(t.email)) = d
          )
      ) then
        raise exception 'ASSISTANT_AGENT_INELIGIBLE';
      end if;
      if v_desired is distinct from v_old_assists and not exists (
        select 1 from public.portal_account where id = p_user_id and is_active
      ) then
        raise exception 'ASSISTANT_ACCOUNT_INELIGIBLE';
      end if;

      delete from public.agent_members
      where lower(btrim(cs_email)) = v_email and is_assistant
        and lower(btrim(agent_email)) <> all(v_desired);

      -- A legacy non-Assistant row for the same pair is promoted in place,
      -- as create_agent_membership_atomic did.
      update public.agent_members set is_assistant = true
      where lower(btrim(cs_email)) = v_email and not is_assistant
        and lower(btrim(agent_email)) = any(v_desired);

      insert into public.agent_members (agent_email, cs_email, is_assistant)
      select d, v_email, true
      from unnest(v_desired) d
      where not exists (
        select 1 from public.agent_members m
        where lower(btrim(m.agent_email)) = d and lower(btrim(m.cs_email)) = v_email
      );
    end if;
  elsif v_final_kind = 'assistant' and v_old_kind is distinct from 'assistant' then
    raise exception 'ASSISTANT_NEEDS_AGENT';
  end if;

  perform public.assert_active_admin_remains();

  select jsonb_build_object(
           'id', a.id, 'email', a.email, 'name', a.name, 'agent_id', a.agent_id,
           'is_active', a.is_active, 'created_at', a.created_at,
           'position_id', a.position_id, 'manager_id', a.manager_id)
    into result
  from public.portal_account a
  where a.id = p_user_id;
  return result;
end;
$$;

create or replace function public.delete_account_atomic(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('portal_account:admin_invariant', 0));
  -- user_roles rows go with it (on delete cascade).
  delete from public.portal_account where id = p_user_id;
  if not found then
    raise exception 'USER_NOT_FOUND';
  end if;
  perform public.assert_active_admin_remains();
end;
$$;

revoke all on function public.assert_active_admin_remains() from public, anon, authenticated;
revoke all on function public.update_account_atomic(uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.update_account_atomic(uuid, jsonb, uuid) to service_role;
revoke all on function public.delete_account_atomic(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_atomic(uuid) to service_role;

-- Role Manager writes in one transaction (review 2026-10-12, Codex 3).
-- Before: POST inserted the role, then replaced its permissions in a second
-- request — a failure left a role with no permissions; PATCH could rename or
-- disable a role and then fail on its permissions. Only adds functions. Run
-- BEFORE deploying the code that calls them.

create or replace function public.create_role_atomic(
  p_name text,
  p_description text,
  p_is_active boolean,
  p_permission_keys text[]
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_role_id uuid;
begin
  insert into public.roles (name, description, is_active, is_system)
  values (p_name, p_description, coalesce(p_is_active, true), false)
  returning id into new_role_id;

  perform public.replace_role_permissions(new_role_id, p_permission_keys);
  return new_role_id;
end;
$$;

create or replace function public.update_role_atomic(
  p_role_id uuid,
  p_patch jsonb,
  p_permission_keys text[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  p_patch := coalesce(p_patch, '{}'::jsonb);
  update public.roles set
    name = case when p_patch ? 'name' then p_patch->>'name' else name end,
    description = case when p_patch ? 'description' then p_patch->>'description' else description end,
    is_active = case when p_patch ? 'is_active' then (p_patch->>'is_active')::boolean else is_active end,
    updated_at = now()
  where id = p_role_id;
  if not found then
    raise exception 'ROLE_NOT_FOUND';
  end if;

  -- null = permissions unchanged; an empty array clears them.
  if p_permission_keys is not null then
    perform public.replace_role_permissions(p_role_id, p_permission_keys);
  end if;
end;
$$;

revoke all on function public.create_role_atomic(text, text, boolean, text[]) from public, anon, authenticated;
grant execute on function public.create_role_atomic(text, text, boolean, text[]) to service_role;
revoke all on function public.update_role_atomic(uuid, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.update_role_atomic(uuid, jsonb, text[]) to service_role;

create or replace function public.delete_role_atomic(
  p_role_id uuid,
  p_move_to_role_id uuid,
  p_actor_email text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_source public.roles%rowtype;
  v_target public.roles%rowtype;
  v_actor_permissions text[];
  v_holders integer;
  v_moved integer := 0;
begin
  -- Role writes lock the same rows. The FK lock on roles also prevents a new
  -- user_roles link to the source while it is being moved and deleted.
  perform 1 from public.roles
  where id in (p_role_id, p_move_to_role_id)
  order by id for update;

  select * into v_source from public.roles where id = p_role_id;
  if not found then raise exception 'ROLE_NOT_FOUND'; end if;
  if lower(btrim(v_source.name)) = 'admin' then
    raise exception 'ROLE_PROTECTED';
  end if;

  select coalesce(array_agg(distinct rp.permission_key), array[]::text[])
    into v_actor_permissions
  from public.portal_account a
  join public.user_roles ur on ur.user_id = a.id
  join public.roles r on r.id = ur.role_id and r.is_active
  join public.role_permissions rp on rp.role_id = r.id
  where lower(btrim(a.email)) = lower(btrim(p_actor_email)) and a.is_active;
  if not ('management.role_manager' = any(v_actor_permissions)) then
    raise exception 'ROLE_MANAGER_REQUIRED';
  end if;

  select count(*) into v_holders from public.user_roles where role_id = p_role_id;
  if v_holders > 0 then
    if p_move_to_role_id is null or p_move_to_role_id = p_role_id then
      raise exception 'ROLE_STILL_HELD';
    end if;
    select * into v_target from public.roles where id = p_move_to_role_id;
    if not found or not v_target.is_active then
      raise exception 'ROLE_MOVE_TARGET_INVALID';
    end if;
    -- Moving holders also touches their current access, so enforce the same
    -- ceiling on the source role as Account Manager uses for an account.
    if exists (
      select 1 from public.role_permissions rp
      where rp.role_id = p_role_id
        and rp.permission_key <> 'settings.access'
        and not (
          rp.permission_key = any(v_actor_permissions)
          or (rp.permission_key = 'task.work' and 'task.manage' = any(v_actor_permissions))
          or (rp.permission_key = 'lead.work' and 'lead.manage' = any(v_actor_permissions))
        )
    ) then
      raise exception 'ROLE_MOVE_FORBIDDEN';
    end if;
    if exists (
      select 1 from public.role_permissions rp
      where rp.role_id = p_move_to_role_id
        and rp.permission_key <> 'settings.access'
        and not (
          rp.permission_key = any(v_actor_permissions)
          or (rp.permission_key = 'task.work' and 'task.manage' = any(v_actor_permissions))
          or (rp.permission_key = 'lead.work' and 'lead.manage' = any(v_actor_permissions))
        )
    ) then
      raise exception 'ROLE_MOVE_FORBIDDEN';
    end if;

    update public.user_roles
    set role_id = p_move_to_role_id, created_at = now()
    where role_id = p_role_id;
    get diagnostics v_moved = row_count;
  end if;

  delete from public.roles where id = p_role_id;
  perform public.assert_active_admin_remains();
  return v_moved;
end;
$$;

revoke all on function public.delete_role_atomic(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.delete_role_atomic(uuid, uuid, text) to service_role;

-- First Google sign-in creates the account WITHOUT a role (2026-10-17): it has
-- no permissions and sees "No Access" until an admin sets its Accessibility.
-- Email is stored exactly as Google sends it — the RBAC lookup matches it
-- verbatim. The name still says "default role" so deployed code keeps working.

create or replace function public.create_account_with_default_role(
  p_email text,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_user_id uuid;
begin
  insert into public.portal_account (email, name, password_hash, is_active)
  values (p_email, p_name, 'google-auth', true)
  returning id into new_user_id;

  return new_user_id;
end;
$$;

revoke all on function public.create_account_with_default_role(text, text) from public, anon, authenticated;
grant execute on function public.create_account_with_default_role(text, text) to service_role;


insert into permissions (key, label, description, group_key, group_label, sort_order)
values
  ('customer_registration.health', 'Health Registration', 'View and manage Health registration records.', 'customer_registration', 'Customer Registration', 100),
  ('customer_registration.pc', 'P&C Registration', 'View and manage P&C registration records.', 'customer_registration', 'Customer Registration', 200),
  ('customer_registration.view_all', 'Registration - View All Agents', 'See every agent''s entries in Health and P&C Customer Registration.', 'customer_registration', 'Customer Registration', 300),
  ('automation.health_statement', 'Health Statement', 'Access and run the Health Statement tool.', 'automation', 'Automation', 100),
  ('automation.pc_statement', 'P&C Statement', 'Access and run the P&C Statement tool.', 'automation', 'Automation', 200),
  ('automation.provider_finder', 'Provider Finder', 'Access and run the Provider Finder tool.', 'automation', 'Automation', 300),
  ('automation.provider_manage', 'Provider List - Manage', 'Add and delete provider addresses, change the Provider List columns, and export / import the Provider List. Needs Provider Finder as well.', 'automation', 'Automation', 350),
  ('agent_dashboard.health', 'Agent - Health', 'View Health dashboard. Scope limited to own data unless View All Agents is granted.', 'dashboard', 'Dashboard', 100),
  ('agent_dashboard.pc', 'Agent - P&C', 'View P&C dashboard. Scope limited to own data unless View All Agents is granted.', 'dashboard', 'Dashboard', 200),
  ('company_dashboard.health', 'Company - Health', 'View the company-wide Health Sales Dashboard.', 'dashboard', 'Dashboard', 300),
  ('company_dashboard.pc', 'Company - P&C', 'View the company-wide P&C Sales Dashboard.', 'dashboard', 'Dashboard', 400),
  ('staff_dashboard.view', 'Staff Performance', 'View the Staff Performance dashboard: every staff member''s Task and Enrollment work, by day, by period and all time.', 'dashboard', 'Dashboard', 450),
  ('company.view_all', 'View All Agents', 'See all agents'' data in the Agent Dashboard.', 'dashboard', 'Dashboard', 500),
  ('management.account_manager', 'Account Manager', 'Create accounts, assign roles, update status, reset passwords, and manage Agents and Assistants.', 'management', 'Management', 100),
  ('management.notification_alerts', 'Notification Alerts', 'Turn notification sounds, pop-ups and push on or off for each user. Mentions and assignments still alert.', 'management', 'Management', 150),
  ('management.role_manager', 'Role Manager', 'Create roles and manage role permissions.', 'management', 'Management', 200),
  ('timeoff.user', 'Time Off - User', 'Request personal leave, view own requests, and see the shared availability calendar.', 'time_off', 'Time Off', 100),
  ('timeoff.admin', 'Time Off - Admin', 'Review team leave, manage balances, view leave history, and manage company days off.', 'time_off', 'Time Off', 200),
  ('settings.access', 'Settings', 'Access account settings and change own password.', 'settings', 'Settings', 100),
  ('task.manage', 'Tasks - Manage', 'Full control of Health CS tasks and Enrollment: every record, the backlog, create, assign, delete, CS Overview, SLA and table configuration. Includes Tasks - Work.', 'tasks', 'Tasks', 100),
  ('task.work', 'Tasks - Work', 'Work on Health CS tasks and Enrollment records you are part of. Puts you in the CS assignment pool.', 'tasks', 'Tasks', 200),
  ('task.export', 'Tasks - Export', 'Export the Health CS task and Enrollment tables to Excel.', 'tasks', 'Tasks', 300),
  ('task.import', 'Tasks - Import', 'Import Enrollment tables from Excel. Separate from Export because it overwrites rows in bulk.', 'tasks', 'Tasks', 350),
  ('lead.manage', 'Manage Leads', 'Import, assign and manage every lead, Lead settings and the Lead table configuration. Includes Work Leads.', 'leads', 'Lead Management', 100),
  ('lead.work', 'Work Leads', 'See and log interactions on leads assigned to you.', 'leads', 'Lead Management', 200),
  ('health_licensing.manage', 'State Licensing - Manage', 'Everything in State Licensing - View, plus: add, edit and remove appointments and their agents, and change the product columns.', 'health_licensing', 'State Licensing', 100),
  ('health_licensing.view', 'State Licensing - View', 'Open the Health State Licensing Map and see every appointment and its history.', 'health_licensing', 'State Licensing', 200)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  group_key = excluded.group_key,
  group_label = excluded.group_label,
  sort_order = excluded.sort_order;

with permission_key_migrations (old_key, new_key) as (
  values
    ('performance.own', 'agent_dashboard.health'),
    ('performance.all', 'agent_dashboard.health'),
    ('agent_performance.health.own', 'agent_dashboard.health'),
    ('agent_performance.health.all', 'agent_dashboard.health'),
    ('agent_performance.pc.own', 'agent_dashboard.pc'),
    ('agent_performance.pc.all', 'agent_dashboard.pc'),
    ('sales_performance.access', 'company_dashboard.health'),
    ('dashboard.health.own', 'agent_dashboard.health'),
    ('dashboard.health.all', 'agent_dashboard.health'),
    ('dashboard.pc.own', 'agent_dashboard.pc'),
    ('dashboard.pc.all', 'agent_dashboard.pc'),
    ('sales_dashboard.health', 'company_dashboard.health'),
    ('sales_dashboard.pc', 'company_dashboard.pc'),
    ('customer_registration.health.own', 'customer_registration.health'),
    ('customer_registration.health.all', 'customer_registration.health'),
    ('customer_registration.pc.own', 'customer_registration.pc'),
    ('customer_registration.pc.all', 'customer_registration.pc')
)
insert into role_permissions (role_id, permission_key)
select rp.role_id, migrations.new_key
from role_permissions rp
join permission_key_migrations migrations on migrations.old_key = rp.permission_key
on conflict (role_id, permission_key) do nothing;

delete from permissions
where key not in (
  'customer_registration.health',
  'customer_registration.pc',
  'customer_registration.view_all',
  'automation.health_statement',
  'automation.pc_statement',
  'automation.provider_finder',
  'automation.provider_manage',
  'agent_dashboard.health',
  'agent_dashboard.pc',
  'company_dashboard.health',
  'company_dashboard.pc',
  'company.view_all',
  'management.account_manager',
  'management.notification_alerts',
  'management.role_manager',
  'timeoff.user',
  'timeoff.admin',
  'settings.access',
  'task.manage',
  'task.work',
  'task.export',
  'task.import',
  'lead.manage',
  'lead.work',
  'health_licensing.manage',
  'health_licensing.view'
);

do $$
declare
  legacy_admin_role_id uuid;
  admin_role_id uuid;
begin
  select id into legacy_admin_role_id
  from roles
  where name = 'Super Admin';

  select id into admin_role_id
  from roles
  where name = 'Admin';

  if legacy_admin_role_id is not null and admin_role_id is null then
    update roles
    set name = 'Admin',
        description = 'Full access to every portal area.',
        is_system = true,
        is_active = true,
        updated_at = now()
    where id = legacy_admin_role_id;
  elsif legacy_admin_role_id is not null and admin_role_id is not null then
    insert into role_permissions (role_id, permission_key)
    select admin_role_id, permission_key
    from role_permissions
    where role_id = legacy_admin_role_id
    on conflict (role_id, permission_key) do nothing;

    insert into user_roles (user_id, role_id)
    select user_id, admin_role_id
    from user_roles
    where role_id = legacy_admin_role_id
    on conflict (user_id, role_id) do nothing;

    delete from roles
    where id = legacy_admin_role_id;
  end if;
end $$;

insert into roles (name, description, is_system, is_active)
values
  ('Admin', 'Full access to every portal area.', true, true),
  ('Agent', 'Default access for regular agents.', false, true)
on conflict (name) do update set
  description = excluded.description,
  is_system = excluded.is_system,
  is_active = excluded.is_active,
  updated_at = now();

delete from role_permissions rp
using roles r
where rp.role_id = r.id
  and r.name in ('Admin', 'Agent');

-- Admin is the fixed, full-access role (view-only in Role Manager). Work keys
-- are left out because Manage includes them (normalizeExclusivePermissionKeys).
insert into role_permissions (role_id, permission_key)
select r.id, p.key
from roles r
cross join permissions p
where r.name = 'Admin'
  and p.key not in ('task.work', 'lead.work')
on conflict (role_id, permission_key) do nothing;

insert into role_permissions (role_id, permission_key)
select r.id, p.key
from roles r
join permissions p on p.key in (
  'customer_registration.health',
  'customer_registration.pc',
  'automation.health_statement',
  'automation.pc_statement',
  'automation.provider_finder',
  'agent_dashboard.health',
  'settings.access',
  'timeoff.user'
)
where r.name = 'Agent'
on conflict (role_id, permission_key) do nothing;

-- No role is the default (2026-10-17): accounts without a role stay without
-- one. Only legacy admins are backfilled, so a fresh database has an Admin.
update roles set is_default = false where is_default;

insert into user_roles (user_id, role_id)
select a.id, r.id
from portal_account a
join roles r on r.name = 'Admin'
where a.role = 'admin'
and not exists (
  select 1
  from user_roles ur
  where ur.user_id = a.id
)
on conflict (user_id, role_id) do nothing;

with ranked_user_roles as (
  select
    ur.ctid,
    row_number() over (
      partition by ur.user_id
      order by
        case when r.name = 'Admin' then 0 else 1 end,
        ur.created_at,
        r.name
    ) as role_rank
  from user_roles ur
  join roles r on r.id = ur.role_id
)
delete from user_roles ur
using ranked_user_roles ranked
where ur.ctid = ranked.ctid
  and ranked.role_rank > 1;

create unique index if not exists user_roles_one_role_per_user_idx
  on user_roles (user_id);

do $$
begin
  if to_regclass('public.entries') is not null
    and to_regclass('public.health_entries') is null then
    alter table public.entries rename to health_entries;
  end if;
end $$;

create table if not exists health_entries (
  id uuid primary key default gen_random_uuid(),
  agent_email text not null,
  agent_name text,
  selected_agent text,
  carrier_name text not null,
  state text not null,
  zipcode text not null,
  effective_date date not null,
  customer_name text not null,
  policy_id text not null,
  number_of_members integer,
  fub_link text,
  created_at timestamptz not null default now()
);

-- selected_agent: agent chosen from health_mart for this entry (the submitter
-- stays in agent_email / agent_name). Added after the table already existed.
alter table health_entries
add column if not exists selected_agent text;

create index if not exists health_entries_agent_email_idx on health_entries (agent_email);
create index if not exists health_entries_created_at_idx on health_entries (created_at desc);

create table if not exists pc_entries (
  id uuid primary key default gen_random_uuid(),
  agent_email text not null,
  agent_name text,
  selected_agent text,
  agency text not null,
  insured_name text not null,
  address text not null,
  type text not null,
  company text not null,
  policy_number text not null,
  pay_plan text not null,
  premium text not null,
  effective_date date not null,
  expired_date date not null,
  created_at timestamptz not null default now()
);

-- selected_agent: agent chosen from pc_mart for this P&C entry (the submitter
-- stays in agent_email / agent_name).
alter table pc_entries
add column if not exists selected_agent text;

create index if not exists pc_entries_agent_email_idx on pc_entries (agent_email);
create index if not exists pc_entries_created_at_idx on pc_entries (created_at desc);

create table if not exists dashboard_filter_defaults (
  dashboard_key text not null,
  filter_key text not null default 'report_month_range',
  default_type text not null default 'latest_n_months',
  start_month date,
  end_month date,
  rolling_months integer,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dashboard_key, filter_key),
  constraint dashboard_filter_defaults_default_type_check
    check (
      default_type in (
        'all',
        'current_year',
        'fixed_range',
        'latest_n_months'
      )
    ),
  constraint dashboard_filter_defaults_rolling_months_check
    check (rolling_months is null or (rolling_months between 1 and 120))
);

create index if not exists dashboard_filter_defaults_dashboard_idx
  on dashboard_filter_defaults (dashboard_key);

with dashboard_key_migrations (old_key, new_key) as (
  values
    ('agent_performance_health', 'agent_dashboard_health'),
    ('sales_performance_health', 'company_dashboard_health'),
    ('sales_performance_pc', 'company_dashboard_pc'),
    ('company_dashboard_health', 'company_dashboard_health'),
    ('company_dashboard_pc', 'company_dashboard_pc')
)
insert into dashboard_filter_defaults (
  dashboard_key,
  filter_key,
  default_type,
  start_month,
  end_month,
  rolling_months,
  updated_by,
  created_at,
  updated_at
)
select
  migrations.new_key,
  defaults.filter_key,
  defaults.default_type,
  defaults.start_month,
  defaults.end_month,
  defaults.rolling_months,
  defaults.updated_by,
  defaults.created_at,
  defaults.updated_at
from dashboard_filter_defaults defaults
join dashboard_key_migrations migrations on migrations.old_key = defaults.dashboard_key
on conflict (dashboard_key, filter_key) do nothing;

with dashboard_key_migrations (old_key, new_key) as (
  values
    ('agent_performance_health', 'agent_dashboard_health'),
    ('sales_performance_health', 'company_dashboard_health'),
    ('sales_performance_pc', 'company_dashboard_pc'),
    ('company_dashboard_health', 'company_dashboard_health'),
    ('company_dashboard_pc', 'company_dashboard_pc')
)
delete from dashboard_filter_defaults defaults
using dashboard_key_migrations migrations
where defaults.dashboard_key = migrations.old_key;

insert into dashboard_filter_defaults (
  dashboard_key,
  filter_key,
  default_type,
  rolling_months
)
values
  (
    'agent_dashboard_health',
    'report_month_range',
    'latest_n_months',
    12
  ),
  (
    'company_dashboard_health',
    'report_month_range',
    'latest_n_months',
    12
  ),
  (
    'agent_dashboard_pc',
    'report_month_range',
    'latest_n_months',
    12
  ),
  (
    'company_dashboard_pc',
    'report_month_range',
    'latest_n_months',
    12
  )
on conflict (dashboard_key, filter_key) do nothing;

create table if not exists health_payment_summary (
  agent text,
  carrier_name text,
  customer_id text,
  customer_name text,
  effective_date text,
  paid_to_date text,
  gross_compensation numeric,
  transaction_id text,
  statement text
);

create table if not exists provider_address (
  source_sheet_id text not null,
  source_gid text not null,
  source_row_number integer not null,
  source_row_hash text not null,
  facility text,
  doctors text,
  npi text,
  practices_as text,
  accepting_new_patients text,
  business_hours text,
  phone text,
  street text,
  city text,
  state text,
  zip_code text,
  obamacare text,
  medicare text,
  other_plans text,
  verified_by text,
  date text,
  raw_row jsonb not null,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  -- Provider List (16/09/2026) ghi thẳng vào bảng này. Dòng thêm tay mang phân
  -- vùng ('portal', 'manual') nên lượt sync — vốn xoá theo đúng cặp
  -- (source_sheet_id, source_gid) của Sheet rồi chèn lại — không chạm tới được.
  -- Dòng đến từ Sheet thì ngược lại: `id` đổi mỗi đêm và sửa tay sẽ mất, cho
  -- tới khi luồng sync được tắt.
  id uuid not null default gen_random_uuid(),
  custom_values jsonb not null default '{}'::jsonb,
  created_by_email text,
  updated_by_email text,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (source_sheet_id, source_gid, source_row_number)
);

create index if not exists provider_address_npi_idx
  on provider_address (npi);

create unique index if not exists provider_address_id_idx
  on provider_address (id);

create index if not exists provider_address_active_idx
  on provider_address (archived_at, updated_at desc);

create index if not exists provider_address_city_idx
  on provider_address (city);

create index if not exists provider_address_zip_code_idx
  on provider_address (zip_code);

alter table provider_address
add column if not exists facility text,
add column if not exists doctors text,
add column if not exists npi text,
add column if not exists practices_as text,
add column if not exists accepting_new_patients text,
add column if not exists business_hours text,
add column if not exists phone text,
add column if not exists street text,
add column if not exists city text,
add column if not exists state text,
add column if not exists zip_code text,
add column if not exists obamacare text,
add column if not exists medicare text,
add column if not exists other_plans text,
add column if not exists verified_by text,
add column if not exists date text;

create table if not exists pc_raw_data (
  source_sheet_id text not null,
  source_gid text not null,
  source_row_number integer not null,
  source_row_hash text not null,
  agent text,
  agency text,
  insured_name text,
  zipcode text,
  type text,
  company text,
  policy_number text,
  premium text,
  true_premium text,
  effective_date text,
  expired_date text,
  carrier_commission text,
  paid_producer text,
  statement_number text,
  raw_row jsonb not null,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (source_sheet_id, source_gid, source_row_number)
);

create index if not exists pc_raw_data_policy_number_idx
  on pc_raw_data (policy_number);

create index if not exists pc_raw_data_statement_number_idx
  on pc_raw_data (statement_number);

alter table pc_raw_data
add column if not exists agent text,
add column if not exists agency text,
add column if not exists insured_name text,
add column if not exists zipcode text,
add column if not exists type text,
add column if not exists company text,
add column if not exists policy_number text,
add column if not exists premium text,
add column if not exists true_premium text,
add column if not exists effective_date text,
add column if not exists expired_date text,
add column if not exists carrier_commission text,
add column if not exists paid_producer text,
add column if not exists statement_number text;

-- ZIP -> city/state reference table. Row data is imported separately.
-- zip is numeric so source values like "601.0" match pc_mart.zipcode.
create table if not exists zipcode_lookup (
  zip numeric primary key,
  city text,
  state text
);

create table if not exists pc_mart (
  agent_id text,
  agent_name text,
  agency_id text,
  agency_name text,
  insured_name text,
  zipcode integer,
  type text,
  company text,
  policy_number text,
  premium double precision,
  effective_date date,
  expired_date date,
  carrier_commission double precision,
  paid_producer text,
  statement_number text,
  true_premium double precision,
  expired_month_year text,
  effective_month_year text,
  status text,
  city text,
  state text,
  agent_commission_rate double precision,
  total_commission double precision,
  agent_commission_amount double precision,
  eps_commission_amount double precision
);

create index if not exists pc_mart_policy_number_idx
  on pc_mart (policy_number);

create index if not exists pc_mart_effective_date_idx
  on pc_mart (effective_date);

create index if not exists pc_mart_statement_number_idx
  on pc_mart (statement_number);

create table if not exists health_raw_data (
  source_sheet_id text not null,
  source_gid text not null,
  source_row_number integer not null,
  source_row_hash text not null,
  deal_name text,
  deal_stage text,
  state text,
  carrier text,
  plan_name text,
  primary_member_id text,
  agent text,
  broker_effective text,
  paid_to_date text,
  report_month text,
  month_report text,
  carriers_messer_paid text,
  agent_received text,
  eps_override text,
  eps_override_received text,
  eps_split text,
  pay_rate_level text,
  transaction_id text,
  messer_statement text,
  num_client text,
  raw_row jsonb not null,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (source_sheet_id, source_gid, source_row_number)
);

create index if not exists health_raw_data_carrier_idx
  on health_raw_data (carrier);

create index if not exists health_raw_data_report_month_idx
  on health_raw_data (month_report);

alter table health_raw_data
add column if not exists deal_name text,
add column if not exists deal_stage text,
add column if not exists state text,
add column if not exists carrier text,
add column if not exists plan_name text,
add column if not exists primary_member_id text,
add column if not exists agent text,
add column if not exists broker_effective text,
add column if not exists paid_to_date text,
add column if not exists report_month text,
add column if not exists month_report text,
add column if not exists carriers_messer_paid text,
add column if not exists agent_received text,
add column if not exists eps_override text,
add column if not exists eps_override_received text,
add column if not exists eps_split text,
add column if not exists pay_rate_level text,
add column if not exists transaction_id text,
add column if not exists messer_statement text,
add column if not exists num_client text;

create table if not exists health_mart (
  deal_name text,
  deal_stage text,
  state text,
  carrier text,
  plan_name text,
  primary_member_id text,
  agent text,
  broker_effective_date date,
  paid_to_date date,
  paid_to_date_raw text,
  report_month date,
  carriers_messer_paid double precision,
  agent_received double precision,
  eps_override double precision,
  eps_override_received double precision,
  eps_split double precision,
  pay_rate_level text,
  transaction_id text,
  messer_statement text,
  num_client integer,
  report_month_label text
);

alter table health_mart
add column if not exists paid_to_date_raw text;

create index if not exists health_mart_carrier_idx
  on health_mart (carrier);

create index if not exists health_mart_report_month_idx
  on health_mart (report_month);

create index if not exists health_mart_primary_member_id_idx
  on health_mart (primary_member_id);

drop function if exists refresh_health_mart();
drop function if exists parse_health_date(text);
drop function if exists parse_health_date_token(text);
drop function if exists parse_health_money(text);
drop function if exists parse_health_int(text);

create or replace function parse_health_date_token(value text)
returns date
language plpgsql
immutable
set search_path = public, extensions, pg_temp
as $$
declare
  text_value text := btrim(value);
  first_number integer;
  second_number integer;
  third_number integer;
  parsed_month integer;
  parsed_year integer;
begin
  if nullif(text_value, '') is null then
    return null;
  end if;

  begin
    if text_value ~ '^\d{4}/\d{1,2}/\d{1,2}$' then
      return make_date(
        split_part(text_value, '/', 1)::integer,
        split_part(text_value, '/', 2)::integer,
        split_part(text_value, '/', 3)::integer
      );
    elsif text_value ~ '^\d{1,2}/\d{1,2}/\d{4}$' then
      first_number := split_part(text_value, '/', 1)::integer;
      second_number := split_part(text_value, '/', 2)::integer;
      third_number := split_part(text_value, '/', 3)::integer;

      -- Source data is normally MM/DD/YYYY. Treat values with a first
      -- component above 12 as the unambiguous DD/MM/YYYY exception.
      if first_number > 12 and second_number between 1 and 12 then
        return make_date(third_number, second_number, first_number);
      end if;

      return make_date(third_number, first_number, second_number);
    elsif text_value ~ '^\d{1,2}/\d{1,2}/\d{2}$' then
      -- Năm 2 chữ số, vd ô Paid To Date "7/31/26 - 7/31/26" (2026-12-06): luôn là 20yy,
      -- cùng luật MM/DD với ngoại lệ DD/MM như năm 4 chữ số ở trên.
      first_number := split_part(text_value, '/', 1)::integer;
      second_number := split_part(text_value, '/', 2)::integer;
      third_number := 2000 + split_part(text_value, '/', 3)::integer;

      if first_number > 12 and second_number between 1 and 12 then
        return make_date(third_number, second_number, first_number);
      end if;

      return make_date(third_number, first_number, second_number);
    elsif text_value ~ '^\d{1,2}/\d{4}$' then
      return make_date(
        split_part(text_value, '/', 2)::integer,
        split_part(text_value, '/', 1)::integer,
        1
      );
    elsif text_value ~ '^\d{4}-\d{1,2}-\d{1,2}$' then
      return make_date(
        split_part(text_value, '-', 1)::integer,
        split_part(text_value, '-', 2)::integer,
        split_part(text_value, '-', 3)::integer
      );
    elsif text_value ~ '^\d{8}$' then
      return make_date(
        substring(text_value from 1 for 4)::integer,
        substring(text_value from 5 for 2)::integer,
        substring(text_value from 7 for 2)::integer
      );
    elsif text_value ~* '^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)-\d{2}$' then
      parsed_month := case lower(left(text_value, 3))
        when 'jan' then 1
        when 'feb' then 2
        when 'mar' then 3
        when 'apr' then 4
        when 'may' then 5
        when 'jun' then 6
        when 'jul' then 7
        when 'aug' then 8
        when 'sep' then 9
        when 'oct' then 10
        when 'nov' then 11
        when 'dec' then 12
      end;
      parsed_year := 2000 + right(text_value, 2)::integer;

      return (
        make_date(parsed_year, parsed_month, 1)
        + interval '1 month - 1 day'
      )::date;
    end if;
  exception when others then
    return null;
  end;

  return null;
end;
$$;

create or replace function parse_health_date(value text)
returns date
language plpgsql
immutable
as $$
declare
  normalized_value text := regexp_replace(
    btrim(coalesce(value, '')),
    '[[:space:]]*/[[:space:]]*',
    '/',
    'g'
  );
  parsed_date date;
begin
  if nullif(normalized_value, '') is null then
    return null;
  end if;

  select max(parse_health_date_token(part))
  into parsed_date
  from regexp_split_to_table(normalized_value, '[[:space:],;|]+') as parts(part);

  return parsed_date;
end;
$$;

create or replace function parse_health_money(value text)
returns double precision
language sql
immutable
as $$
  select case
    when nullif(regexp_replace(btrim(coalesce(value, '')), '[\$,]', '', 'g'), '') ~ '^-?\d+(\.\d+)?$'
      then nullif(regexp_replace(btrim(coalesce(value, '')), '[\$,]', '', 'g'), '')::double precision
    else null
  end;
$$;

create or replace function parse_health_int(value text)
returns integer
language sql
immutable
as $$
  select case
    when btrim(coalesce(value, '')) ~ '^-?\d+$'
      then btrim(value)::integer
    else null
  end;
$$;

drop function if exists refresh_pc_mart();
drop function if exists parse_pc_date(text);

create or replace function parse_pc_date(value text)
returns date
language plpgsql
immutable
as $$
declare
  text_value text := regexp_replace(
    regexp_replace(replace(btrim(coalesce(value, '')), '.', '/'), '[^0-9/]', '', 'g'),
    '(\d{4})\d+$',
    '\1'
  );
begin
  if nullif(text_value, '') is null then
    return null;
  end if;

  begin
    if text_value ~ '^\d{1,2}/\d{1,2}/\d{4}$' then
      return to_date(text_value, 'MM/DD/YYYY');
    end if;
  exception when others then
    return null;
  end;

  return null;
end;
$$;

create or replace function refresh_pc_mart()
returns void
language sql
security definer
as $$
  truncate table pc_mart;

  insert into pc_mart (
    agent_id,
    agent_name,
    agency_id,
    agency_name,
    insured_name,
    zipcode,
    type,
    company,
    policy_number,
    premium,
    effective_date,
    expired_date,
    carrier_commission,
    paid_producer,
    statement_number,
    true_premium,
    expired_month_year,
    effective_month_year,
    status,
    city,
    state,
    agent_commission_rate,
    total_commission,
    agent_commission_amount,
    eps_commission_amount
  )
  with clean_excel as (
    select
      upper(btrim(agent)) as agent,
      upper(btrim(split_part(agency, '-', 1))) as agency,
      insured_name,
      parse_health_int(max(zipcode)::text) as zipcode,
      -- Line of Service chuẩn. Giá trị lạ (kể cả tên hãng ghi nhầm vào cột Type)
      -- thành null và hiện là "Unspecified"; line mới phải thêm vào đây.
      case
        when upper(btrim(type)) in ('AUTO', 'ATUO', 'CAR') then 'AUTO'
        when upper(btrim(type)) in ('HOME', 'HO3', 'HOB', 'HOMEOWNER') then 'HOME'
        when upper(btrim(type)) in ('DWELLING', 'DWELING', 'DWELLING FIRE', 'DF', 'DP', 'DP3', 'TDP 3', 'LANDLORD', 'VACANT', 'RENTAL') then 'DWELLING'
        when upper(btrim(type)) in ('COMMERCIAL', 'COMERCIAL', 'COMERICAL', 'COMMERICAL', 'COMM', 'BOP', 'GL', 'AUTO COMERCIAL') then 'COMMERCIAL'
        when upper(btrim(type)) = 'FLOOD' then 'FLOOD'
        when upper(btrim(type)) = 'RENTER' then 'RENTERS'
        when upper(btrim(type)) in ('UMBRELLA', 'UMBREALLA') then 'UMBRELLA'
        when upper(btrim(type)) in ('MOTORCYCLE', 'MOTOCYCLE') then 'MOTORCYCLE'
        when upper(btrim(type)) in ('MOBILE HOME', 'MOBI HOME') then 'MOBILE HOME'
        when upper(btrim(type)) = 'TXWIND' then 'WIND'
      end as type,
      case
        when upper(btrim(company)) ~ 'ARI|AMERICAN\s*RISK' then 'AMERICAN RISK'
        when upper(btrim(company)) ~ 'ALLSTATE' then 'ALLSTATE'
        when upper(btrim(company)) ~ 'ATTUNE' then 'ATTUNE'
        when upper(btrim(company)) ~ 'CLEAR\s*COVER' then 'CLEARCOVER'
        when upper(btrim(company)) ~ 'COMMER' then 'COMMERCIAL'
        when upper(btrim(company)) ~ 'ELEPHANT' then 'ELEPHANT'
        when upper(btrim(company)) ~ 'FARMERS' then 'FARMERS'
        when upper(btrim(company)) ~ 'GEICO' then 'GEICO'
        when upper(btrim(company)) ~ 'HAR.?FORD' then 'HARTFORD'
        when upper(btrim(company)) ~ 'HISCOX' then 'HISCOX'
        when upper(btrim(company)) ~ 'HOME.*AMERICA|HOA' then 'HOMEOWNERS OF AMERICA'
        when upper(btrim(company)) ~ 'LLOYD' then 'LLOYD OF LONDON'
        when upper(btrim(company)) ~ 'NAT.*GEN|NATIONAL\s*GENERAL' then 'NATIONAL GENERAL'
        when upper(btrim(company)) ~ 'NAT.*SUM|NATIONAL\s*SUMMIT' then 'NATIONAL SUMMIT'
        when upper(btrim(company)) ~ 'OCCIDENTAL' then 'OCCIDENTAL'
        when upper(btrim(company)) ~ 'ORCHID' then 'ORCHID'
        when upper(btrim(company)) ~ 'PROGRESSIVE' then 'PROGRESSIVE'
        when upper(btrim(company)) ~ 'RLI' then 'RLI'
        when upper(btrim(company)) ~ 'ROOT' then 'ROOT'
        when upper(btrim(company)) ~ 'SAFECO' then 'SAFECO'
        when upper(btrim(company)) ~ 'SAFEPOINT' then 'SAFEPOINT'
        when upper(btrim(company)) ~ 'SAFEPORT' then 'SAFEPORT'
        when upper(btrim(company)) ~ 'SAGE|SAG|SURE' then 'SAGESURE'
        when upper(btrim(company)) ~ 'STATE\s*AUTO' then 'STATE AUTO'
        when upper(btrim(company)) ~ 'STEADILY' then 'STEADILY'
        when upper(btrim(company)) ~ 'TAPCO' then 'TAPCO'
        when upper(btrim(company)) ~ 'TOWERHILL' then 'TOWERHILL'
        when upper(btrim(company)) ~ 'TRAVELERS' then 'TRAVELERS'
        when upper(btrim(company)) ~ 'TX.*FAIR' then 'TX FAIR PLAN'
        when upper(btrim(company)) ~ 'TX.*WIND' then 'TX WINDSTORM'
        when upper(btrim(company)) ~ 'WELLINGTON' then 'WELLINGTON'
        when upper(btrim(company)) ~ 'WRIGHT' then 'WRIGHT FLOOD'
        when upper(btrim(company)) ~ 'CENTURY' then 'CENTURY SURETY'
        else upper(btrim(company))
      end as company,
      policy_number,
      round(sum(parse_health_money(premium))::numeric, 2)::double precision as premium,
      round(sum(parse_health_money(true_premium))::numeric, 2)::double precision as true_premium,
      parse_pc_date(effective_date) as effective_date,
      parse_pc_date(expired_date) as expired_date,
      case
        when nullif(replace(btrim(coalesce(carrier_commission, '')), '%', ''), '') ~ '^-?\d+(\.\d+)?$'
          then nullif(replace(btrim(coalesce(carrier_commission, '')), '%', ''), '')::double precision / 100
        else null
      end as carrier_commission,
      to_char(
        case
          when paid_producer ~ '\d{4}$' then parse_pc_date(paid_producer)
          else parse_pc_date(concat(paid_producer, '/2025'))
        end,
        'MM/DD/YYYY'
      ) as paid_producer,
      statement_number
    from pc_raw_data
    group by
      agent,
      agency,
      type,
      company,
      policy_number,
      effective_date,
      expired_date,
      carrier_commission,
      insured_name,
      paid_producer,
      statement_number
  ),
  rn_excel as (
    select
      *,
      row_number() over (partition by policy_number order by effective_date) as rn
    from clean_excel
  ),
  base as (
    select
      case
        -- f.agent đã viết hoa ở clean_excel (upper(btrim(agent))). Tên so ở đây phải viết hoa,
        -- không thì agent_id trống và FIONA bị tính 0.75 thay vì 0.60 (lỗi từ 03f050d, sửa 2026-12-06).
        when f.agent = 'FIONA HUYNH' then 'EPS1001'
        when f.agent = 'LINH LE' then 'EPS1002'
        when f.agent = 'NAM NGUYEN' then 'EPS1003'
        when f.agent = 'VUONG PHAM' then 'EPS1004'
      end as agent_id,
      f.agent as agent_name,
      case
        when f.agency = 'DP' then 'EPSA001'
        when f.agency = 'TWFG' then 'EPSA002'
      end as agency_id,
      case
        when f.agency = 'DP' then 'DP'
        when f.agency = 'TWFG' then 'TWFG'
      end as agency_name,
      f.insured_name,
      f.zipcode,
      f.type,
      f.company,
      f.policy_number,
      f.premium,
      f.effective_date,
      f.expired_date,
      f.carrier_commission,
      f.paid_producer,
      f.statement_number,
      coalesce(f.true_premium, f.premium) as true_premium,
      to_char(f.expired_date, 'YYYY-MM') as expired_month_year,
      to_char(f.effective_date, 'YYYY-MM') as effective_month_year,
      case
        when f.premium < 0 then 'CANCEL'
        when f.rn = 1 then 'NEW'
        else 'RENEWAL'
      end as status,
      z.city as city,
      z.state as state
    from rn_excel f
    left join zipcode_lookup z on z.zip = f.zipcode
    where not (f.agent is null and f.agency is null and f.policy_number is null)
  ),
  monetary as (
    select
      b.*,
      case when b.agent_id = 'EPS1001' then 0.60 else 0.75 end as agent_commission_rate,
      round((
        b.carrier_commission * b.true_premium *
        case
          when b.agency_name = 'DP' then 0.75
          when b.agency_name = 'TWFG' then 0.80
          else 0
        end
      )::numeric, 2)::double precision as total_commission
    from base b
  ),
  final as (
    select
      m.*,
      round((m.agent_commission_rate * m.total_commission)::numeric, 2)::double precision as agent_commission_amount,
      round((m.total_commission - (m.agent_commission_rate * m.total_commission))::numeric, 2)::double precision as eps_commission_amount
    from monetary m
  )
  select
    agent_id,
    agent_name,
    agency_id,
    agency_name,
    insured_name,
    zipcode,
    type,
    company,
    policy_number,
    premium,
    effective_date,
    expired_date,
    carrier_commission,
    paid_producer,
    statement_number,
    true_premium,
    expired_month_year,
    effective_month_year,
    status,
    city,
    state,
    agent_commission_rate,
    total_commission,
    agent_commission_amount,
    eps_commission_amount
  from final;
$$;

create or replace function refresh_health_mart()
returns void
language sql
security definer
as $$
  truncate table health_mart;

  insert into health_mart (
    deal_name,
    deal_stage,
    state,
    carrier,
    plan_name,
    primary_member_id,
    agent,
    broker_effective_date,
    paid_to_date,
    paid_to_date_raw,
    report_month,
    carriers_messer_paid,
    agent_received,
    eps_override,
    eps_override_received,
    eps_split,
    pay_rate_level,
    transaction_id,
    messer_statement,
    num_client,
    report_month_label
  )
  select
    btrim(r.deal_name),
    upper(btrim(r.deal_stage)),
    upper(btrim(r.state)),
    upper(btrim(r.carrier)),
    upper(btrim(r.plan_name)),
    upper(btrim(r.primary_member_id)),
    upper(btrim(r.agent)),
    parse_health_date(r.broker_effective),
    parse_health_date(r.paid_to_date),
    btrim(r.paid_to_date),
    date_trunc('month', parse_health_date(r.month_report))::date,
    parse_health_money(r.carriers_messer_paid),
    parse_health_money(r.agent_received),
    parse_health_money(r.eps_override),
    parse_health_money(r.eps_override_received),
    parse_health_money(r.eps_split),
    upper(btrim(r.pay_rate_level)),
    upper(btrim(r.transaction_id)),
    btrim(r.messer_statement),
    parse_health_int(r.num_client::text),
    to_char(date_trunc('month', parse_health_date(r.month_report))::date, 'YYYY-MM')
  from health_raw_data r
  where not (
    r.deal_name is null
    and btrim(r.deal_name) <> ''
    and r.primary_member_id is null
  );
$$;

create index if not exists health_payment_summary_agent_idx
  on health_payment_summary (agent);

alter table health_payment_summary
add column if not exists agent text;

alter table health_payment_summary
add column if not exists carrier_name text;

alter table health_payment_summary
add column if not exists customer_id text;

alter table health_payment_summary
add column if not exists customer_name text;

alter table health_payment_summary
add column if not exists effective_date text;

alter table health_payment_summary
add column if not exists paid_to_date text;

alter table health_payment_summary
add column if not exists gross_compensation numeric;

alter table health_payment_summary
add column if not exists transaction_id text;

alter table health_payment_summary
add column if not exists statement text;

alter table health_payment_summary
drop column if exists id cascade,
drop column if exists run_id cascade,
drop column if exists statement_number cascade,
drop column if exists carrier_input cascade,
drop column if exists month_report cascade,
drop column if exists uploaded_file_name cascade,
drop column if exists source_row_number cascade,
drop column if exists source_row_hash cascade,
drop column if exists source_sheet_name cascade,
drop column if exists raw_row cascade,
drop column if exists synced_at cascade,
drop column if exists created_at cascade,
drop column if exists source_sheet_id cascade,
drop column if exists source_gid cascade;

create or replace function clear_health_payment_summary()
returns void
language sql
security definer
as $$
  truncate table health_payment_summary;
$$;

create or replace function replace_health_payment_summary(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inserted_count integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;

  if jsonb_array_length(p_rows) > 100000 then
    raise exception 'p_rows exceeds the maximum replacement size';
  end if;

  truncate table public.health_payment_summary;

  insert into public.health_payment_summary (
    agent, carrier_name, customer_id, customer_name, effective_date,
    paid_to_date, gross_compensation, transaction_id, statement
  )
  select payload.agent, payload.carrier_name, payload.customer_id,
    payload.customer_name, payload.effective_date, payload.paid_to_date,
    payload.gross_compensation, payload.transaction_id, payload.statement
  from jsonb_to_recordset(p_rows) as payload(
    agent text,
    carrier_name text,
    customer_id text,
    customer_name text,
    effective_date text,
    paid_to_date text,
    gross_compensation numeric,
    transaction_id text,
    statement text
  );

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function replace_health_payment_summary(jsonb) from public, anon, authenticated;
grant execute on function replace_health_payment_summary(jsonb) to service_role;

-- ============================================================
-- Task Board (customer-service work tracking)
-- ============================================================
create table if not exists task_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  color text,
  position integer not null default 0,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  fub_link text,
  status text not null default 'backlog'
    check (status in ('backlog','todo','in_progress','waiting','billing','done','cancel')),
  priority text not null default 'medium'
    check (priority in ('low','medium','high','urgent')),
  category_id uuid references task_categories(id) on delete set null,
  agent_email text,
  assignee_email text,
  reporter_email text not null,
  done_reviewed_by_email text,
  done_reviewed_at timestamptz,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  custom_values jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  constraint tasks_backlog_no_assignee
    check (status <> 'backlog' or assignee_email is null),
  -- Mặt còn lại của bất biến: task ngoài backlog BẮT BUỘC có assignee.
  constraint tasks_nonbacklog_has_assignee
    check (status = 'backlog' or assignee_email is not null)
);

-- A category can remain referenced by historical tasks after it is archived,
-- but new references must point to an active category. Keep this invariant in
-- the same transaction as both atomic task commands so no route pre-read can
-- race a concurrent archive.
create or replace function enforce_active_task_category()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.category_id is not null then
    if tg_op = 'INSERT' or new.category_id is distinct from old.category_id then
      if not exists (
        select 1
        from task_categories c
        where c.id = new.category_id
          and c.is_active = true
      ) then
        raise exception 'TASK_CATEGORY_INACTIVE';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_active_category_guard on tasks;
create trigger tasks_active_category_guard
before insert or update of category_id on tasks
for each row execute function enforce_active_task_category();

revoke all on function enforce_active_task_category() from public, anon, authenticated;

alter table tasks
add column if not exists agent_email text;

alter table tasks
add column if not exists fub_link text;

alter table tasks
add column if not exists done_reviewed_by_email text;

alter table tasks
add column if not exists done_reviewed_at timestamptz;

alter table tasks add column if not exists in_progress_at timestamptz;
alter table tasks add column if not exists custom_values jsonb not null default '{}'::jsonb;

-- Set the first time a cron detection pass (see /api/cron/check-overdue)
-- notices the task has crossed its SLA deadline; cleared whenever
-- the task leaves/reopens from its overdue run. This is what makes
-- "this task went overdue" a permanent,
-- tamper-resistant fact in the activity log instead of something that
-- disappears the instant someone bounces the status back and forth — needed
-- now that overdue counts feed into KPI.
alter table tasks add column if not exists overdue_flagged_at timestamptz;

-- SLA minutes resolved and locked in the moment in_progress_at is (re)stamped
-- (each start into In Progress) — NOT recomputed from the task's
-- current priority/category afterwards. Without this, an agent owner or the
-- task's reporter (both allowed to edit priority/category) could silently
-- lower the priority on an already-overdue task and make it stop counting as
-- overdue with no reason required, defeating the same KPI integrity goal as
-- the status-bounce and reopen-reason protections above. Null means "not
-- started yet" or a pre-migration row — isTaskOverdue falls back to live
-- resolution for those.
alter table tasks add column if not exists sla_minutes integer;

-- Permanent tally of how many times this task has gone overdue. Unlike
-- overdue_flagged_at, this never resets, including once the task reaches
-- Done/Cancel. Powers historical "was overdue" indicators once the live
-- In Progress overdue state no longer applies.
alter table tasks add column if not exists overdue_count integer not null default 0;

-- Stage timestamps used for operational clocks and reminders. Assignment time
-- lives in task_assignees.created_at; these columns cover the stages that are
-- owned by the task row itself. A `*_started_at` is non-null ONLY while the
-- task is currently in that stage (marks the current stint's start); it's
-- cleared when the task leaves the stage.
alter table tasks add column if not exists todo_started_at timestamptz;
alter table tasks add column if not exists todo_reminded_at timestamptz;
alter table tasks add column if not exists waiting_started_at timestamptz;
alter table tasks add column if not exists waiting_reminded_at timestamptz;
alter table tasks add column if not exists billing_started_at timestamptz;
alter table tasks add column if not exists billing_reminded_at timestamptz;
alter table tasks add column if not exists overdue_reminded_at timestamptz;
alter table tasks add column if not exists overdue_unlocked_at timestamptz;
alter table tasks add column if not exists reopened_at timestamptz;
alter table tasks add column if not exists closed_at timestamptz;

-- Bumped on every meaningful action (status change, comment, assignment,
-- edit). Powers the "stale task" reminder and the card-ordering "recent
-- activity" tier. Backfilled from updated_at for existing rows.
alter table tasks add column if not exists last_activity_at timestamptz;
update tasks set last_activity_at = coalesce(updated_at, created_at)
where last_activity_at is null;

-- Actor paired with the last activity timestamp. Keeping this on the parent
-- row makes list consumers deterministic even when an activity feed is
-- eventually pruned, and lets atomic collaboration commands update the pair
-- under the same row lock.
alter table tasks add column if not exists last_activity_by_email text;
alter table tasks add column if not exists client_request_id uuid;

create unique index if not exists tasks_client_request_id_key
  on tasks (reporter_email, client_request_id)
  where client_request_id is not null;

-- Clamp optimistic-concurrency and last-activity tokens at the database
-- column so application clocks cannot move either value backwards.
create or replace function tasks_updated_at_monotonic()
returns trigger language plpgsql as $$
begin
  -- Correct a genuine regression only. `is distinct from` is load-bearing: in a
  -- BEFORE UPDATE row trigger a column absent from the SET clause carries the
  -- OLD value into NEW, so a bare `<=` matched every write that left updated_at
  -- alone -- the six cron reminder writes and mark_task_overdue_atomic -- and
  -- bumped it by 1us. Both concurrency checks compare updated_at by exact
  -- equality, so that silently invalidated every open client's token and
  -- produced 409s on tasks nobody had edited.
  --
  -- A write that SUPPLIES updated_at equal to the old value is still advanced:
  -- two writers in the same microsecond must not share one version.
  if new.updated_at is distinct from old.updated_at
     and new.updated_at <= old.updated_at then
    new.updated_at := old.updated_at + interval '1 microsecond';
  end if;
  if new.last_activity_at is not null
     and old.last_activity_at is not null
     and new.last_activity_at < old.last_activity_at then
    new.last_activity_at := old.last_activity_at;
    new.last_activity_by_email := old.last_activity_by_email;
  end if;
  return new;
end $$;

drop trigger if exists tasks_updated_at_monotonic on tasks;
create trigger tasks_updated_at_monotonic
  before update on tasks
  for each row execute function tasks_updated_at_monotonic();

-- Anti-duplicate markers for the new cron reminders (mirror the existing
-- overdue_reminded_at / todo_reminded_at / waiting_reminded_at). Cleared when
-- the relevant clock restarts so the reminder can re-arm.
alter table tasks add column if not exists due_soon_notified_at timestamptz;
alter table tasks add column if not exists stale_reminded_at timestamptz;
alter table tasks add column if not exists qc_reminded_at timestamptz;

-- Cumulative time (seconds) a task has spent in each stage across ALL visits,
-- banked when the task leaves that stage. Display time in a stage = the
-- accumulator + (now - *_started_at) while currently in it. This is what makes
-- the stage clocks consistent across every allowed stage transition.
--
-- in_progress_seconds is historical/KPI time only. Active SLA overdue uses
-- the current in_progress_at stint before any Waiting or Billing. Once a task
-- has entered either of those two parked stages, later In Progress time is
-- plain effort tracking without active SLA.
alter table tasks add column if not exists todo_seconds integer not null default 0;
alter table tasks add column if not exists in_progress_seconds integer not null default 0;
alter table tasks add column if not exists waiting_seconds integer not null default 0;
alter table tasks add column if not exists billing_seconds integer not null default 0;

update tasks
set todo_started_at = coalesce(updated_at, created_at)
where status = 'todo'
  and todo_started_at is null;

update tasks
set waiting_started_at = coalesce(updated_at, created_at)
where status = 'waiting'
  and waiting_started_at is null;

update tasks
set closed_at = coalesce(updated_at, created_at)
where status in ('done', 'cancel')
  and closed_at is null;

alter table tasks drop column if exists waiting_reason;

do $$
begin
  if exists (
    select 1 from pg_constraint where conname = 'tasks_status_check'
  ) then
    alter table tasks drop constraint tasks_status_check;
  end if;

  alter table tasks
  add constraint tasks_status_check
  check (status in ('backlog','todo','in_progress','waiting','billing','done','cancel'));
end $$;

drop index if exists tasks_due_date_idx;

alter table tasks
drop column if exists due_date;

-- Durable human-facing key. UUIDs remain the internal/API identifier; this
-- sequence-backed number is the only value rendered as CS-... in the UI.
create sequence if not exists tasks_display_number_seq;
alter table tasks add column if not exists display_number bigint;
do $$
declare
  max_number bigint;
begin
  select max(display_number) into max_number from tasks;
  if max_number is not null then
    perform setval('tasks_display_number_seq', max_number, true);
  end if;
end $$;
with missing as (
  select id, row_number() over (order by created_at, id) as row_number
  from tasks
  where display_number is null
), current_max as (
  select coalesce(max(display_number), 0) as value from tasks
)
update tasks as target
set display_number = current_max.value + missing.row_number
from missing, current_max
where target.id = missing.id;
do $$
declare
  max_number bigint;
begin
  select max(display_number) into max_number from tasks;
  if max_number is not null then
    perform setval('tasks_display_number_seq', max_number, true);
  end if;
end $$;
alter table tasks alter column display_number set default nextval('tasks_display_number_seq');
alter table tasks alter column display_number set not null;
create unique index if not exists tasks_display_number_key on tasks (display_number);

-- Áp bất biến "non-backlog phải có assignee" cho DB đã tồn tại (create table
-- if not exists ở trên không thêm constraint vào bảng cũ).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tasks_nonbacklog_has_assignee'
  ) then
    alter table tasks
    add constraint tasks_nonbacklog_has_assignee
    check (status = 'backlog' or assignee_email is not null);
  end if;
end $$;

create index if not exists tasks_assignee_idx on tasks (assignee_email);
create index if not exists tasks_agent_email_idx on tasks (agent_email);
create index if not exists tasks_status_position_idx on tasks (status, position);
create index if not exists tasks_done_review_idx on tasks (status, done_reviewed_at);
create index if not exists tasks_category_idx on tasks (category_id);
create index if not exists tasks_archived_idx on tasks (archived_at);

create table if not exists task_stage_cycles (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  stage text not null check (stage in ('backlog','todo','in_progress','waiting','billing','done','cancel')),
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_seconds integer,
  started_by_email text,
  ended_by_email text,
  responsible_start_email text,
  responsible_end_email text,
  from_status text,
  to_status text,
  sla_minutes integer,
  due_at timestamptz,
  meta jsonb,
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at),
  check (duration_seconds is null or duration_seconds >= 0)
);

create index if not exists task_stage_cycles_task_idx
  on task_stage_cycles (task_id, started_at desc);

drop index if exists task_stage_cycles_open_idx;
create unique index task_stage_cycles_open_idx
  on task_stage_cycles (task_id)
  where ended_at is null;

insert into task_stage_cycles (
  task_id,
  stage,
  started_at,
  started_by_email,
  sla_minutes,
  due_at,
  meta
)
select
  t.id,
  t.status,
  case
    when t.status = 'todo' then coalesce(t.todo_started_at, t.updated_at, t.created_at)
    when t.status = 'in_progress' then coalesce(t.in_progress_at, t.updated_at, t.created_at)
    when t.status = 'waiting' then coalesce(t.waiting_started_at, t.updated_at, t.created_at)
    when t.status = 'billing' then coalesce(t.billing_started_at, t.updated_at, t.created_at)
    when t.status in ('done', 'cancel') then coalesce(t.closed_at, t.updated_at, t.created_at)
    else t.created_at
  end,
  t.reporter_email,
  case when t.status = 'in_progress' then t.sla_minutes else null end,
  case
    when t.status = 'in_progress' and t.in_progress_at is not null and t.sla_minutes is not null
      then t.in_progress_at + make_interval(mins => t.sla_minutes)
    else null
  end,
  jsonb_build_object('source', 'backfill')
from tasks t
where not exists (
  select 1 from task_stage_cycles c
  where c.task_id = t.id and c.ended_at is null
);

-- Backfill the stage-time accumulators from any CLOSED cycles already on
-- record. Pre-existing rows only have their current (open) stint, so their
-- accumulators start at 0 and the current stint is measured live from
-- *_started_at — the best we can do without historical cycle data. Going
-- forward every closed stint banks its seconds here. Idempotent: recomputes
-- from the immutable closed-cycle durations, so re-running schema.sql can't
-- double-count.
update tasks t set
  todo_seconds = coalesce((
    select sum(c.duration_seconds) from task_stage_cycles c
    where c.task_id = t.id and c.stage = 'todo' and c.ended_at is not null
  ), 0),
  in_progress_seconds = coalesce((
    select sum(c.duration_seconds) from task_stage_cycles c
    where c.task_id = t.id and c.stage = 'in_progress' and c.ended_at is not null
  ), 0),
  waiting_seconds = coalesce((
    select sum(c.duration_seconds) from task_stage_cycles c
    where c.task_id = t.id and c.stage = 'waiting' and c.ended_at is not null
  ), 0),
  billing_seconds = coalesce((
    select sum(c.duration_seconds) from task_stage_cycles c
    where c.task_id = t.id and c.stage = 'billing' and c.ended_at is not null
  ), 0);

create table if not exists task_overdue_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  stage_cycle_id uuid references task_stage_cycles(id) on delete set null,
  due_at timestamptz not null,
  overdue_at timestamptz not null,
  resolved_at timestamptz,
  overdue_seconds integer,
  resolved_by_email text,
  reason text,
  sla_minutes integer,
  created_at timestamptz not null default now(),
  check (resolved_at is null or resolved_at >= overdue_at),
  check (overdue_seconds is null or overdue_seconds >= 0)
);

create index if not exists task_overdue_events_task_idx
  on task_overdue_events (task_id, overdue_at desc);

create unique index if not exists task_overdue_events_open_idx
  on task_overdue_events (task_id)
  where resolved_at is null;

insert into task_overdue_events (
  task_id,
  stage_cycle_id,
  due_at,
  overdue_at,
  sla_minutes
)
select
  t.id,
  (
    select c.id
    from task_stage_cycles c
    where c.task_id = t.id
      and c.stage = 'in_progress'
      and c.ended_at is null
    order by c.started_at desc
    limit 1
  ),
  t.in_progress_at + make_interval(mins => t.sla_minutes),
  t.overdue_flagged_at,
  t.sla_minutes
from tasks t
where t.status = 'in_progress'
  and t.in_progress_at is not null
  and t.sla_minutes is not null
  and t.overdue_flagged_at is not null
  and not exists (
    select 1 from task_overdue_events e
    where e.task_id = t.id and e.resolved_at is null
  );

-- SLA time budget per priority, optionally overridden per category.
-- category_id = null means "default for this priority, any/no category".
create table if not exists task_sla_rules (
  id uuid primary key default gen_random_uuid(),
  priority text not null check (priority in ('low','medium','high','urgent')),
  category_id uuid references task_categories(id) on delete cascade,
  duration_minutes integer not null check (duration_minutes > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Primary key can't have a nullable column, so enforce one row per
-- (priority, category) with a functional unique index over a sentinel for null.
create unique index if not exists task_sla_rules_priority_category_key
  on task_sla_rules (priority,
    coalesce(category_id, '00000000-0000-0000-0000-000000000000'));

create or replace function save_task_sla_rule_atomic(
  p_priority text,
  p_category_id uuid,
  p_duration_minutes integer,
  p_expected_updated_at timestamptz default null,
  p_has_expected boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  existing_row task_sla_rules%rowtype;
  saved_row task_sla_rules%rowtype;
begin
  if p_priority not in ('low', 'medium', 'high', 'urgent')
    or p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'SLA_RULE_INVALID';
  end if;

  select * into existing_row
  from task_sla_rules
  where priority = p_priority
    and category_id is not distinct from p_category_id
  for update;

  if found then
    if not p_has_expected then raise exception 'SLA_RULE_VERSION_REQUIRED'; end if;
    if p_expected_updated_at is null or existing_row.updated_at is distinct from p_expected_updated_at then
      raise exception 'SLA_RULE_STALE';
    end if;
    update task_sla_rules
    set duration_minutes = p_duration_minutes,
        updated_at = clock_timestamp()
    where id = existing_row.id
    returning * into saved_row;
  else
    if p_has_expected and p_expected_updated_at is not null then
      raise exception 'SLA_RULE_STALE';
    end if;
    insert into task_sla_rules (priority, category_id, duration_minutes, updated_at)
    values (p_priority, p_category_id, p_duration_minutes, clock_timestamp())
    returning * into saved_row;
  end if;

  return jsonb_build_object(
    'id', saved_row.id,
    'priority', saved_row.priority,
    'category_id', saved_row.category_id,
    'duration_minutes', saved_row.duration_minutes,
    'updated_at', saved_row.updated_at
  );
end;
$$;

create or replace function delete_task_sla_rule_atomic(
  p_priority text,
  p_category_id uuid,
  p_expected_updated_at timestamptz default null,
  p_has_expected boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  existing_row task_sla_rules%rowtype;
begin
  if p_priority not in ('low', 'medium', 'high', 'urgent') then
    raise exception 'SLA_RULE_INVALID';
  end if;
  select * into existing_row
  from task_sla_rules
  where priority = p_priority
    and category_id is not distinct from p_category_id
  for update;
  if not found then
    if p_expected_updated_at is not null then raise exception 'SLA_RULE_STALE'; end if;
    return jsonb_build_object('deleted', false);
  end if;
  if not p_has_expected then raise exception 'SLA_RULE_VERSION_REQUIRED'; end if;
  if p_expected_updated_at is null or existing_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'SLA_RULE_STALE';
  end if;
  delete from task_sla_rules where id = existing_row.id;
  return jsonb_build_object('deleted', true);
end;
$$;

revoke all on function save_task_sla_rule_atomic(text, uuid, integer, timestamptz, boolean) from public, anon, authenticated;
revoke all on function delete_task_sla_rule_atomic(text, uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function save_task_sla_rule_atomic(text, uuid, integer, timestamptz, boolean) to service_role;
grant execute on function delete_task_sla_rule_atomic(text, uuid, timestamptz, boolean) to service_role;

-- Seed a default per priority if missing (idempotent).
do $$
declare
  seed record;
begin
  for seed in
    select * from (values
      ('low', 1440),
      ('medium', 480),
      ('high', 240),
      ('urgent', 60)
    ) as s(priority, duration_minutes)
  loop
    if not exists (
      select 1 from task_sla_rules
      where priority = seed.priority and category_id is null
    ) then
      insert into task_sla_rules (priority, category_id, duration_minutes)
      values (seed.priority, null, seed.duration_minutes::integer);
    end if;
  end loop;
end $$;

-- Global reminder thresholds (one row). Managed in the SLA Times modal.
create table if not exists task_reminder_settings (
  id boolean primary key default true check (id),
  due_soon_minutes integer not null default 15 check (due_soon_minutes > 0),
  todo_hours integer not null default 24 check (todo_hours > 0),
  overdue_reminder_hours integer not null default 24 check (overdue_reminder_hours > 0),
  waiting_hours integer not null default 24 check (waiting_hours > 0),
  stale_hours integer not null default 48 check (stale_hours > 0),
  updated_at timestamptz not null default now()
);

alter table task_reminder_settings
add column if not exists todo_hours integer not null default 24 check (todo_hours > 0);

alter table task_reminder_settings
add column if not exists qc_hours integer not null default 24 check (qc_hours > 0);

insert into task_reminder_settings (id)
values (true)
on conflict (id) do nothing;

create or replace function update_task_reminder_setting_atomic(
  p_key text,
  p_value integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  settings_row task_reminder_settings%rowtype;
begin
  if p_key not in ('dueSoonMinutes', 'todoHours', 'overdueReminderHours', 'waitingHours', 'staleHours', 'qcHours')
    or p_value is null or p_value <= 0 then
    raise exception 'REMINDER_SETTING_INVALID';
  end if;
  if (p_key = 'dueSoonMinutes' and p_value > 10080)
    or (p_key <> 'dueSoonMinutes' and p_value > 8760) then
    raise exception 'REMINDER_SETTING_INVALID';
  end if;

  select * into settings_row
  from task_reminder_settings
  where id = true
  for update;
  if not found then
    insert into task_reminder_settings (id) values (true);
    select * into settings_row from task_reminder_settings where id = true for update;
  end if;

  update task_reminder_settings
  set due_soon_minutes = case when p_key = 'dueSoonMinutes' then p_value else due_soon_minutes end,
      todo_hours = case when p_key = 'todoHours' then p_value else todo_hours end,
      overdue_reminder_hours = case when p_key = 'overdueReminderHours' then p_value else overdue_reminder_hours end,
      waiting_hours = case when p_key = 'waitingHours' then p_value else waiting_hours end,
      stale_hours = case when p_key = 'staleHours' then p_value else stale_hours end,
      qc_hours = case when p_key = 'qcHours' then p_value else qc_hours end,
      updated_at = clock_timestamp()
  where id = true
  returning * into settings_row;

  return jsonb_build_object(
    'due_soon_minutes', settings_row.due_soon_minutes,
    'todo_hours', settings_row.todo_hours,
    'overdue_reminder_hours', settings_row.overdue_reminder_hours,
    'waiting_hours', settings_row.waiting_hours,
    'stale_hours', settings_row.stale_hours,
    'qc_hours', settings_row.qc_hours,
    'updated_at', settings_row.updated_at
  );
end;
$$;

revoke all on function update_task_reminder_setting_atomic(text, integer) from public, anon, authenticated;
grant execute on function update_task_reminder_setting_atomic(text, integer) to service_role;

create table if not exists task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  parent_id uuid references task_comments(id) on delete cascade,
  author_email text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Optional request token used by the client to make comment retries safe.
-- Nullable keeps older clients compatible during a rolling deployment.
alter table task_comments add column if not exists client_request_id uuid;

create unique index if not exists task_comments_client_request_id_key
  on task_comments (task_id, author_email, client_request_id)
  where client_request_id is not null;

create index if not exists task_comments_task_idx on task_comments (task_id, created_at);

-- Emoji reactions. No task_id column on purpose: the loader queries by the
-- comment ids it just fetched, and an independent FK to tasks could not prove
-- the reaction's comment belongs to that task. No separate comment_id index
-- either — the unique constraint below already leads with it.
-- RLS comes from the `protected_tables` loop at the end of this file.
create table if not exists task_comment_reactions (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references task_comments(id) on delete cascade,
  reactor_email text not null
    constraint task_comment_reactions_reactor_email_normalized
    check (
      reactor_email <> ''
      and reactor_email = lower(btrim(reactor_email))
    ),
  emoji text not null,
  created_at timestamptz not null default now(),
  -- Makes PUT idempotent via `on conflict do nothing`, so a retry after a lost
  -- response re-adds the reaction instead of toggling it off.
  unique (comment_id, reactor_email, emoji)
);

-- Keep identity canonical even when this idempotent schema is applied over a
-- database created by an earlier reaction rollout.
delete from task_comment_reactions
where btrim(reactor_email) = '';

with ranked as (
  select
    id,
    row_number() over (
      partition by comment_id, lower(btrim(reactor_email)), emoji
      order by created_at, id
    ) as duplicate_number
  from task_comment_reactions
)
delete from task_comment_reactions as reaction
using ranked
where reaction.id = ranked.id
  and ranked.duplicate_number > 1;

update task_comment_reactions
set reactor_email = lower(btrim(reactor_email))
where reactor_email <> lower(btrim(reactor_email));

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'task_comment_reactions'::regclass
      and conname = 'task_comment_reactions_reactor_email_normalized'
  ) then
    alter table task_comment_reactions
      add constraint task_comment_reactions_reactor_email_normalized
      check (
        reactor_email <> ''
        and reactor_email = lower(btrim(reactor_email))
      );
  end if;
end $$;

create or replace function set_task_comment_reaction_atomic(
  p_comment_id uuid,
  p_task_id uuid,
  p_reactor_email text,
  p_emoji text,
  p_present boolean
) returns table (
  comment_id uuid,
  emoji text,
  reactor_email text,
  changed boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_comment_id uuid;
  v_deleted_at timestamptz;
  v_reactor_email text;
  v_changed boolean := false;
  v_row_count integer := 0;
begin
  v_reactor_email := lower(btrim(coalesce(p_reactor_email, '')));
  if v_reactor_email = '' then
    raise exception 'INVALID_REACTOR_EMAIL';
  end if;
  if coalesce(char_length(p_emoji), 0) < 1 or char_length(p_emoji) > 16 then
    raise exception 'INVALID_EMOJI';
  end if;

  select comment.id, comment.deleted_at
  into v_comment_id, v_deleted_at
  from task_comments as comment
  where comment.id = p_comment_id
    and comment.task_id = p_task_id
  for update;
  if not found or v_deleted_at is not null then
    raise exception 'COMMENT_NOT_FOUND';
  end if;

  if p_present then
    insert into task_comment_reactions (comment_id, reactor_email, emoji)
    values (p_comment_id, v_reactor_email, p_emoji)
    on conflict do nothing;
    get diagnostics v_row_count = row_count;
    v_changed := v_row_count > 0;
  else
    delete from task_comment_reactions as reaction
    where reaction.comment_id = p_comment_id
      and reaction.reactor_email = v_reactor_email
      and reaction.emoji = p_emoji;
    get diagnostics v_row_count = row_count;
    v_changed := v_row_count > 0;
  end if;

  return query
  select reaction.comment_id, reaction.emoji, reaction.reactor_email, v_changed
  from task_comment_reactions as reaction
  where reaction.comment_id = p_comment_id
  order by reaction.created_at, reaction.id;
end;
$$;

revoke all on function set_task_comment_reaction_atomic(
  uuid, uuid, text, text, boolean
) from public, anon, authenticated;
grant execute on function set_task_comment_reaction_atomic(
  uuid, uuid, text, text, boolean
) to service_role;

create or replace function task_comment_reactions_for_task(
  p_task_id uuid
) returns table (
  comment_id uuid,
  emoji text,
  reactor_email text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select reaction.comment_id, reaction.emoji, reaction.reactor_email
  from task_comment_reactions as reaction
  join task_comments as comment
    on comment.id = reaction.comment_id
  where comment.task_id = p_task_id
    and comment.deleted_at is null
  order by reaction.created_at, reaction.id;
$$;

revoke all on function task_comment_reactions_for_task(uuid)
  from public, anon, authenticated;
grant execute on function task_comment_reactions_for_task(uuid)
  to service_role;

-- Edit history: one row per edit, holding the body BEFORE that edit.
create table if not exists task_comment_edits (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references task_comments(id) on delete cascade,
  previous_body text not null,
  edited_by text not null,
  edited_at timestamptz not null default now()
);

create index if not exists task_comment_edits_comment_idx
  on task_comment_edits (comment_id, edited_at desc);

create table if not exists task_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  comment_id uuid references task_comments(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  mime_type text,
  size_bytes bigint,
  uploaded_by text,
  created_at timestamptz not null default now()
);

-- Optional upload token makes a retried multipart request return the original
-- attachment instead of creating a second metadata row. Scope it to the task
-- and uploader so two people can legitimately upload the same file.
alter table task_attachments add column if not exists client_request_id uuid;
alter table task_attachments add column if not exists deleted_at timestamptz;

create unique index if not exists task_attachments_client_request_id_key
  on task_attachments (task_id, uploaded_by, client_request_id)
  where client_request_id is not null;

create index if not exists task_attachments_active_idx
  on task_attachments (task_id)
  where deleted_at is null;

-- Comment and attachment writes are intentionally command-only (the atomic
-- RPCs below validate task_id/parent_id together). Keep this narrow index for
-- the command/audit lookups; a trigger would add avoidable write overhead and
-- still could not repair legacy inconsistent rows automatically.
create index if not exists task_attachments_comment_active_idx
  on task_attachments (comment_id)
  where deleted_at is null;

create index if not exists task_attachments_task_idx on task_attachments (task_id);

-- A signed Storage upload is created only after this server-side intent is
-- committed. Detail reads can then recover its attachment row after a reload.
create table if not exists attachment_upload_intents (
  kind text not null check (kind in ('task', 'enrollment', 'lead')),
  record_id uuid not null,
  uploaded_by text not null,
  client_request_id uuid not null,
  comment_id uuid,
  file_name text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  storage_path text not null,
  silent boolean not null default false,
  created_at timestamptz not null default now(),
  next_check_at timestamptz not null default now(),
  completed_at timestamptz,
  failed_at timestamptz,
  failure_reason text,
  primary key (kind, record_id, uploaded_by, client_request_id)
);
create unique index if not exists attachment_upload_intents_path_key
  on attachment_upload_intents (storage_path);
create index if not exists attachment_upload_intents_pending_idx
  on attachment_upload_intents (kind, record_id, next_check_at, created_at)
  where completed_at is null and failed_at is null;
alter table attachment_upload_intents enable row level security;
revoke all on attachment_upload_intents from public, anon, authenticated;
grant select, insert, update, delete on attachment_upload_intents to service_role;

create table if not exists task_activity (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  actor_email text not null,
  type text not null,
  meta jsonb,
  created_at timestamptz not null default now()
);

create index if not exists task_activity_task_idx on task_activity (task_id, created_at);

-- Backfill the actor side of the timestamp pair after the activity table
-- exists. The tie-breaker keeps the result deterministic for same-timestamp
-- historical rows.
-- Use a correlated scalar subquery instead of a FROM LATERAL reference. The
-- PostgreSQL UPDATE target alias is not visible inside a FROM item at this
-- level (42P10), while it is valid in the SET expression and preserves the
-- same deterministic latest-human-actor selection.
update tasks t
set last_activity_by_email = (
  select a.actor_email
  from task_activity a
  where a.task_id = t.id and a.actor_email <> 'system'
  order by a.created_at desc, a.id desc
  limit 1
)
where t.last_activity_by_email is null
  and exists (
    select 1
    from task_activity a
    where a.task_id = t.id and a.actor_email <> 'system'
  );

create or replace function task_list_metadata(task_ids uuid[])
returns table (
  task_id uuid,
  last_activity_by_email text,
  comment_count integer,
  attachment_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    ids.id as task_id,
    t.last_activity_by_email,
    (
      select count(*)::integer
      from task_comments c
      where c.task_id = t.id
        and c.deleted_at is null
    ) as comment_count,
    (
      select count(*)::integer
      from task_attachments att
      where att.task_id = t.id
        and att.deleted_at is null
    ) as attachment_count
  from unnest(task_ids) as ids(id)
  left join tasks t on t.id = ids.id;
$$;

delete from task_activity
where type = 'due_changed';

do $$
begin
  if exists (
    select 1 from pg_constraint where conname = 'task_activity_type_check'
  ) then
    alter table task_activity drop constraint task_activity_type_check;
  end if;

  alter table task_activity
  add constraint task_activity_type_check
  check (
    type in (
      'created',
      'assigned',
      'unassigned',
      'status_changed',
      'reopened',
      'task_reopened',
      'priority_changed',
      'category_changed',
      'agent_changed',
      'done_reviewed',
      'done_review_cleared',
      'edited',
      'comment_added',
      'comment_edited',
      'comment_deleted',
      'attachment_added',
      'attachment_deleted',
      'went_overdue',
      'overdue_unlocked',
      'due_date_overdue'
    )
  ) not valid;
end $$;

-- Read-only reconciliation helpers for task collaboration. They are
-- intentionally reporting-only: repair scripts must use an approved target
-- list rather than guessing from duplicate text or incomplete activity.
create or replace function audit_comment_activity_gaps()
returns table (task_id uuid, comment_count bigint, activity_count bigint)
language sql stable security definer set search_path = public as $$
  select c.task_id, count(*) as comment_count,
    (select count(*) from task_activity a where a.task_id = c.task_id and a.type = 'comment_added')
  from task_comments c
  where c.deleted_at is null
  group by c.task_id
  having count(*) <> (select count(*) from task_activity a where a.task_id = c.task_id and a.type = 'comment_added');
$$;

create or replace function audit_last_activity_mismatch()
returns table (task_id uuid, last_activity_at timestamptz, newest_actor text,
               newest_activity_at timestamptz, newest_type text)
language sql stable security definer set search_path = public as $$
  select t.id, t.last_activity_at, a.actor_email, a.created_at, a.type
  from tasks t join lateral (
    select actor_email, created_at, type from task_activity
    where task_id = t.id order by created_at desc limit 1
  ) a on true
  where a.actor_email = 'system' and t.last_activity_at is not null and a.created_at > t.last_activity_at;
$$;

create or replace function audit_overdue_gaps()
returns table (task_id uuid, has_activity boolean, has_event boolean)
language sql stable security definer set search_path = public as $$
  select t.id,
    exists (select 1 from task_activity a where a.task_id = t.id and a.type = 'went_overdue'),
    exists (select 1 from task_overdue_events e where e.task_id = t.id)
  from tasks t
  where t.overdue_flagged_at is not null and (
    not exists (select 1 from task_activity a where a.task_id = t.id and a.type = 'went_overdue')
    or not exists (select 1 from task_overdue_events e where e.task_id = t.id)
  );
$$;

create or replace function audit_duplicate_comments()
returns table (task_id uuid, author_email text, body text, copies bigint,
               spread_seconds double precision, ids uuid[])
language sql stable security definer set search_path = public as $$
  select task_id, author_email, body, count(*),
    extract(epoch from (max(created_at) - min(created_at))), array_agg(id order by created_at)
  from task_comments
  where deleted_at is null and body <> ''
  group by task_id, author_email, parent_id, body
  having count(*) > 1;
$$;

create or replace function audit_cross_task_comment_links()
returns table (kind text, row_id uuid, task_id uuid, linked_task_id uuid)
language sql stable security definer set search_path = public as $$
  select 'reply_cross_task'::text, child.id, child.task_id, parent.task_id
  from task_comments child
  join task_comments parent on parent.id = child.parent_id
  where child.task_id <> parent.task_id
  union all
  select 'reply_nested'::text, child.id, child.task_id, parent.task_id
  from task_comments child
  join task_comments parent on parent.id = child.parent_id
  where parent.parent_id is not null
  union all
  select 'attachment_cross_task'::text, attachment.id, attachment.task_id, comment.task_id
  from task_attachments attachment
  join task_comments comment on comment.id = attachment.comment_id
  where attachment.task_id <> comment.task_id;
$$;

revoke all on function audit_comment_activity_gaps() from public, anon, authenticated;
revoke all on function audit_last_activity_mismatch() from public, anon, authenticated;
revoke all on function audit_overdue_gaps() from public, anon, authenticated;
revoke all on function audit_duplicate_comments() from public, anon, authenticated;
revoke all on function audit_cross_task_comment_links() from public, anon, authenticated;
grant execute on function audit_comment_activity_gaps() to service_role;
grant execute on function audit_last_activity_mismatch() to service_role;
grant execute on function audit_overdue_gaps() to service_role;
grant execute on function audit_duplicate_comments() to service_role;
grant execute on function audit_cross_task_comment_links() to service_role;

-- Commit attachment metadata removal and its required audit event first. The
-- storage object is returned to the route for best-effort cleanup after the
-- database transaction, so a storage outage can only leave an orphan object,
-- never visible metadata pointing at a missing file.
create or replace function delete_task_attachment_atomic(
  p_attachment_id uuid,
  p_actor_email text
) returns table (storage_path text, task_id uuid, comment_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  v_row task_attachments%rowtype;
  v_task tasks%rowtype;
  v_now timestamptz;
begin
  select * into v_row from task_attachments where id = p_attachment_id for update;
  if not found then raise exception 'ATTACHMENT_NOT_FOUND'; end if;
  select * into v_task from tasks where id = v_row.task_id for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;
  delete from task_attachments where id = p_attachment_id;
  insert into task_activity (task_id, actor_email, type, meta)
  values (v_row.task_id, p_actor_email, 'attachment_deleted',
    jsonb_build_object('attachment_id', p_attachment_id, 'comment_id', v_row.comment_id));
  v_now := greatest(clock_timestamp(), v_task.updated_at + interval '1 microsecond');
  update tasks set updated_at = v_now, last_activity_at = v_now, stale_reminded_at = null
  where id = v_row.task_id;
  storage_path := v_row.storage_path;
  task_id := v_row.task_id;
  comment_id := v_row.comment_id;
  return next;
end $$;

revoke all on function delete_task_attachment_atomic(uuid, text) from public, anon, authenticated;
grant execute on function delete_task_attachment_atomic(uuid, text) to service_role;

-- Create a comment, its required audit row, mention participants, and the
-- parent activity/version bump as one transaction. The task lock is acquired
-- before the idempotency lookup so two concurrent retries cannot both observe
-- a missing request token and race into a unique-index error.
create or replace function create_task_comment_atomic(
  p_task_id uuid,
  p_author_email text,
  p_body text,
  p_parent_id uuid,
  p_client_request_id uuid,
  p_mentions text[]
) returns table (comment jsonb, parent_updated_at timestamptz, was_created boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_comment task_comments%rowtype;
  v_task tasks%rowtype;
  v_now timestamptz;
begin
  select * into v_task
  from tasks
  where id = p_task_id
  for update;
  if not found then
    raise exception 'TASK_NOT_FOUND';
  end if;

  -- A retry returns the committed row and the current parent version without
  -- writing a second activity row or touching task timestamps.
  if p_client_request_id is not null then
    select * into v_comment
    from task_comments
    where task_id = p_task_id
      and author_email = p_author_email
      and client_request_id = p_client_request_id;
    if found then
      comment := to_jsonb(v_comment);
      parent_updated_at := v_task.updated_at;
      was_created := false;
      return next;
      return;
    end if;
  end if;

  if p_parent_id is not null then
    perform 1
    from task_comments
    where id = p_parent_id
      and task_id = p_task_id
      and parent_id is null
      and deleted_at is null;
    if not found then
      raise exception 'INVALID_PARENT';
    end if;
  end if;

  insert into task_comments (
    task_id, parent_id, author_email, body, client_request_id
  ) values (
    p_task_id, p_parent_id, p_author_email, p_body, p_client_request_id
  ) returning * into v_comment;

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id,
    p_author_email,
    'comment_added',
    jsonb_build_object('comment_id', v_comment.id, 'parent_id', p_parent_id)
  );

  if p_mentions is not null and array_length(p_mentions, 1) > 0 then
    insert into task_participants (task_id, email, source)
    select p_task_id, mention_email, 'mention'
    from unnest(p_mentions) as mention_email
    where mention_email is not null and btrim(mention_email) <> ''
    on conflict (task_id, email) do nothing;
  end if;

  v_now := greatest(clock_timestamp(), v_task.updated_at + interval '1 microsecond');
  update tasks
  set updated_at = v_now,
      last_activity_at = v_now,
      last_activity_by_email = p_author_email,
      stale_reminded_at = null
  where id = p_task_id;

  comment := to_jsonb(v_comment);
  parent_updated_at := v_now;
  was_created := true;
  return next;
end;
$$;

revoke all on function create_task_comment_atomic(uuid, text, text, uuid, uuid, text[])
  from public, anon, authenticated;
grant execute on function create_task_comment_atomic(uuid, text, text, uuid, uuid, text[])
  to service_role;

-- Commit attachment metadata and its audit event together. Storage is outside
-- the database transaction, so the route uploads first and compensates only
-- the just-created object if this command fails. On an idempotent replay it
-- returns the original path so the route never deletes the valid first upload.
create or replace function create_task_attachment_atomic(
  p_task_id uuid,
  p_comment_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_uploaded_by text,
  p_client_request_id uuid
) returns table (attachment jsonb, was_created boolean, replayed_path text)
language plpgsql security definer set search_path = public as $$
declare
  v_row task_attachments%rowtype;
  v_task tasks%rowtype;
  v_now timestamptz;
begin
  select * into v_task
  from tasks
  where id = p_task_id
  for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;

  if p_client_request_id is not null then
    select * into v_row
    from task_attachments
    where task_id = p_task_id
      and uploaded_by = p_uploaded_by
      and client_request_id = p_client_request_id;
    if found then
      attachment := to_jsonb(v_row);
      was_created := false;
      replayed_path := v_row.storage_path;
      return next;
      return;
    end if;
  end if;

  -- The task row lock serializes concurrent finalizations. Check the limits
  -- here, after acquiring it, so two 50 MB uploads cannot both pass a stale
  -- application-side count and push the same attachment set over its cap.
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 52428800 then
    raise exception 'ATTACHMENT_FILE_LIMIT';
  end if;
  if (
    select coalesce(sum(size_bytes), 0) + p_size_bytes
    from task_attachments
    where task_id = p_task_id
      and comment_id is not distinct from p_comment_id
      and deleted_at is null
  ) > 262144000 then
    raise exception 'ATTACHMENT_AGGREGATE_LIMIT';
  end if;
  if (
    select count(*)
    from task_attachments
    where task_id = p_task_id
      and comment_id is not distinct from p_comment_id
      and deleted_at is null
  ) >= 50 then
    raise exception 'ATTACHMENT_COUNT_LIMIT';
  end if;

  if p_comment_id is not null then
    perform 1
    from task_comments
    where id = p_comment_id
      and task_id = p_task_id
      and deleted_at is null;
    if not found then raise exception 'INVALID_COMMENT'; end if;
  end if;

  insert into task_attachments (
    task_id, comment_id, storage_path, file_name, mime_type, size_bytes,
    uploaded_by, client_request_id
  ) values (
    p_task_id, p_comment_id, p_storage_path, p_file_name, p_mime_type,
    p_size_bytes, p_uploaded_by, p_client_request_id
  ) returning * into v_row;

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id,
    p_uploaded_by,
    'attachment_added',
    jsonb_build_object('attachment_id', v_row.id, 'comment_id', p_comment_id)
  );

  if p_comment_id is null then
    v_now := greatest(clock_timestamp(), v_task.updated_at + interval '1 microsecond');
    update tasks
    set updated_at = v_now,
        last_activity_at = v_now,
        last_activity_by_email = p_uploaded_by,
        stale_reminded_at = null
    where id = p_task_id;
  end if;

  attachment := to_jsonb(v_row);
  was_created := true;
  replayed_path := null;
  return next;
end;
$$;

revoke all on function create_task_attachment_atomic(uuid, uuid, text, text, text, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function create_task_attachment_atomic(uuid, uuid, text, text, text, bigint, text, uuid)
  to service_role;

-- Compare-and-swap comment edits. The task lock keeps the returned parent
-- version aligned with the activity/timestamp update, while the history and
-- audit inserts remain in the same transaction as the new body.
create or replace function edit_task_comment_atomic(
  p_comment_id uuid,
  p_task_id uuid,
  p_actor_email text,
  p_body text,
  p_expected_updated_at timestamptz,
  p_new_mentions text[]
) returns table (comment jsonb, parent_updated_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_task tasks%rowtype;
  v_row task_comments%rowtype;
  v_now timestamptz;
begin
  select * into v_task from tasks where id = p_task_id for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;

  select * into v_row
  from task_comments
  where id = p_comment_id and task_id = p_task_id
  for update;
  if not found then raise exception 'COMMENT_NOT_FOUND'; end if;
  if v_row.author_email <> p_actor_email then raise exception 'FORBIDDEN'; end if;
  if v_row.deleted_at is not null then raise exception 'COMMENT_DELETED'; end if;
  if p_expected_updated_at is not null and v_row.updated_at <> p_expected_updated_at then
    raise exception 'COMMENT_CONFLICT';
  end if;

  if v_row.body = p_body then
    comment := to_jsonb(v_row);
    parent_updated_at := v_task.updated_at;
    return next;
    return;
  end if;

  insert into task_comment_edits (comment_id, previous_body, edited_by)
  values (p_comment_id, v_row.body, p_actor_email);

  v_now := greatest(clock_timestamp(), v_row.updated_at + interval '1 microsecond');
  update task_comments
  set body = p_body, updated_at = v_now
  where id = p_comment_id
  returning * into v_row;

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id,
    p_actor_email,
    'comment_edited',
    jsonb_build_object('comment_id', p_comment_id)
  );

  if p_new_mentions is not null and array_length(p_new_mentions, 1) > 0 then
    insert into task_participants (task_id, email, source)
    select p_task_id, mention_email, 'mention'
    from unnest(p_new_mentions) as mention_email
    where mention_email is not null and btrim(mention_email) <> ''
    on conflict (task_id, email) do nothing;
  end if;

  v_now := greatest(clock_timestamp(), v_task.updated_at + interval '1 microsecond');
  update tasks
  set updated_at = v_now,
      last_activity_at = v_now,
      last_activity_by_email = p_actor_email,
      stale_reminded_at = null
  where id = p_task_id;

  comment := to_jsonb(v_row);
  parent_updated_at := v_now;
  return next;
end;
$$;

revoke all on function edit_task_comment_atomic(uuid, uuid, text, text, timestamptz, text[])
  from public, anon, authenticated;
grant execute on function edit_task_comment_atomic(uuid, uuid, text, text, timestamptz, text[])
  to service_role;

-- Soft-delete a comment and all linked attachment metadata in one transaction.
-- Replies remain under the deleted-parent placeholder. Storage objects are
-- removed after commit as best-effort, so a storage outage cannot roll back or
-- leave searchable active metadata behind.
create or replace function delete_task_comment_atomic(
  p_comment_id uuid,
  p_task_id uuid,
  p_actor_email text
) returns table (storage_paths text[], attachment_count integer)
language plpgsql security definer set search_path = public as $$
declare
  v_task tasks%rowtype;
  v_row task_comments%rowtype;
  v_paths text[];
  v_now timestamptz;
begin
  select * into v_task from tasks where id = p_task_id for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;
  select * into v_row
  from task_comments
  where id = p_comment_id and task_id = p_task_id
  for update;
  if not found then raise exception 'COMMENT_NOT_FOUND'; end if;
  if v_row.author_email <> p_actor_email then raise exception 'FORBIDDEN'; end if;

  if v_row.deleted_at is not null then
    storage_paths := '{}';
    attachment_count := 0;
    return next;
    return;
  end if;

  select coalesce(array_agg(storage_path order by created_at), '{}')
  into v_paths
  from task_attachments
  where comment_id = p_comment_id and deleted_at is null;

  v_now := greatest(clock_timestamp(), v_task.updated_at + interval '1 microsecond');
  update task_comments
  set deleted_at = v_now, body = ''
  where id = p_comment_id;
  update task_attachments
  set deleted_at = v_now
  where comment_id = p_comment_id and deleted_at is null;

  -- Reactions mean nothing once the body is blanked, and because this is a
  -- SOFT delete the comment row survives, so the FK cascade never collects
  -- them. Without this they leak forever, invisibly.
  delete from task_comment_reactions where comment_id = p_comment_id;

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id,
    p_actor_email,
    'comment_deleted',
    jsonb_build_object(
      'comment_id', p_comment_id,
      'attachment_count', coalesce(array_length(v_paths, 1), 0)
    )
  );

  update tasks
  set updated_at = v_now,
      last_activity_at = v_now,
      last_activity_by_email = p_actor_email,
      stale_reminded_at = null
  where id = p_task_id;

  storage_paths := v_paths;
  attachment_count := coalesce(array_length(v_paths, 1), 0);
  return next;
end;
$$;

revoke all on function delete_task_comment_atomic(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function delete_task_comment_atomic(uuid, uuid, text)
  to service_role;

create table if not exists task_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_email text not null,
  task_id uuid not null references tasks(id) on delete cascade,
  type text not null check (type in ('assigned','mentioned','commented')),
  actor_email text not null,
  comment_id uuid,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists task_notifications_recipient_idx
  on task_notifications (recipient_email, is_read, created_at desc);

-- Web Push subscriptions and per-user notification alert preferences.
-- The service-role API is the only writer; both tables remain protected by the
-- RLS loop below so a leaked client key cannot read devices or preferences.
create table if not exists push_subscriptions (
  endpoint text primary key,
  recipient_email text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0
);

create index if not exists push_subscriptions_recipient_idx
  on push_subscriptions (recipient_email);

create table if not exists notification_preferences (
  email text primary key,
  push_enabled boolean not null default true,
  sound_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by_email text
);

-- Optional free-text detail carried by a notification (e.g. the overdue reason).
alter table task_notifications add column if not exists detail text;

do $$
begin
  if exists (
    select 1 from pg_constraint where conname = 'task_notifications_type_check'
  ) then
    alter table task_notifications drop constraint task_notifications_type_check;
  end if;

  alter table task_notifications
  add constraint task_notifications_type_check
  check (
    type in (
      'assigned',
      'mentioned',
      'commented',
      'reacted',
      'overdue',
      'todo_reminder',
      'overdue_reminder',
      'waiting_reminder',
      'unassigned',
      'reopened',
      'qc_needed',
      'due_soon',
      'stale',
      'overdue_unlocked',
      'qc_stale',
      'sla_escalated',
      'qc_reviewed',
      'cancelled',
      'attachment_added',
      'backlog_attention',
      'due_date_overdue',
      'due_date_overdue_reminder',
      'task_created'
    )
  );
end $$;

-- People who can see a task without being its assignee (e.g. @mentioned in a
-- comment, or explicitly added). Used to widen task visibility for collaboration.
create table if not exists task_participants (
  task_id uuid not null references tasks(id) on delete cascade,
  email text not null,
  source text not null default 'mention'
    check (source in ('mention', 'added')),
  created_at timestamptz not null default now(),
  primary key (task_id, email)
);

create index if not exists task_participants_email_idx
  on task_participants (email);

-- Multi-assignee source of truth for tasks. The legacy tasks.assignee_email
-- column is kept temporarily and mirrored by application code during rollout.
create table if not exists task_assignees (
  task_id uuid not null references tasks(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (task_id, email)
);

create index if not exists task_assignees_email_idx
  on task_assignees (email);

-- Backfill from the legacy single-assignee column (idempotent).
insert into task_assignees (task_id, email)
select id, assignee_email from tasks
where assignee_email is not null
on conflict (task_id, email) do nothing;

-- Phạm vi task của một Agent/Assistant (không có task.manage), tính trong database
-- (rollout 2026-10-16-tasks-visible-to-worker.sql). Thay cho chuỗi `.or(id.in.(...))`
-- trong URL, vốn lớn dần theo lịch sử giao/@mention và làm Task Board sập ở ~150 id
-- (TaskScopeTooLargeError). Điều kiện y hệt `buildWorkerTaskOrs` cũ, so khớp email
-- chính xác. p_agent_emails: các Agent mà người này làm Assistant, do app tính
-- (resolveTaskQueueScope). App lọc archived, sắp theo id, phân trang keyset trên kết quả.
create or replace function public.tasks_visible_to_worker(p_email text, p_agent_emails text[])
returns setof public.tasks
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select t.*
  from public.tasks t
  where nullif(btrim(p_email), '') is not null
    and t.archived_at is null
    and (
      t.assignee_email = p_email
      or t.agent_email = p_email
      or t.reporter_email = p_email
      or t.agent_email = any(coalesce(p_agent_emails, '{}'::text[]))
      or exists (
        select 1 from public.task_assignees a
        where a.task_id = t.id and a.email = p_email
      )
      or exists (
        select 1 from public.task_participants p
        where p.task_id = t.id and p.email = p_email
      )
    );
$$;

revoke all on function public.tasks_visible_to_worker(text, text[]) from public, anon, authenticated;
grant execute on function public.tasks_visible_to_worker(text, text[]) to service_role;

create table if not exists task_assignment_cycles (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  email text not null,
  assigned_at timestamptz not null,
  unassigned_at timestamptz,
  assigned_by_email text,
  unassigned_by_email text,
  source text,
  created_at timestamptz not null default now(),
  check (unassigned_at is null or unassigned_at >= assigned_at)
);

create index if not exists task_assignment_cycles_task_idx
  on task_assignment_cycles (task_id, email, assigned_at desc);

create unique index if not exists task_assignment_cycles_open_idx
  on task_assignment_cycles (task_id, email)
  where unassigned_at is null;

insert into task_assignment_cycles (
  task_id,
  email,
  assigned_at,
  source
)
select
  ta.task_id,
  ta.email,
  ta.created_at,
  'backfill'
from task_assignees ta
where not exists (
  select 1 from task_assignment_cycles c
  where c.task_id = ta.task_id
    and c.email = ta.email
    and c.unassigned_at is null
);

-- Create the task, its initial collaboration history, and assignment/stage
-- cycles as one durable command. Rotation, notifications, and broadcasts stay
-- outside this transaction because they affect other rows/providers. A
-- request token replays the committed task without duplicating any audit row.
create or replace function create_task_atomic(
  p_task jsonb,
  p_assignees text[] default '{}'::text[],
  p_actor_email text default null,
  p_client_request_id uuid default null
)
returns table (task jsonb, was_created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task tasks%rowtype;
  v_now timestamptz := clock_timestamp();
  v_actor text := lower(trim(p_actor_email));
  v_assignees text[];
  v_status text;
  v_started_at timestamptz;
  v_sla_minutes integer;
begin
  if v_actor is null or v_actor = '' then
    raise exception 'TASK_ACTOR_REQUIRED';
  end if;
  if p_task is null or jsonb_typeof(p_task) <> 'object' then
    raise exception 'TASK_PAYLOAD_INVALID';
  end if;
  if btrim(coalesce(p_task->>'title', '')) = '' then
    raise exception 'TASK_TITLE_REQUIRED';
  end if;

  select coalesce(array_agg(distinct lower(trim(input_email.email)) order by lower(trim(input_email.email))), '{}'::text[])
    into v_assignees
  from unnest(coalesce(p_assignees, '{}'::text[])) as input_email(email)
  where btrim(input_email.email) <> '';

  v_status := coalesce(nullif(p_task->>'status', ''), 'backlog');
  if v_status not in ('backlog', 'todo', 'in_progress', 'waiting', 'billing', 'done', 'cancel') then
    raise exception 'TASK_STATUS_INVALID';
  end if;
  v_sla_minutes := nullif(p_task->>'sla_minutes', '')::integer;

  -- ON CONFLICT waits for a concurrent creator to commit, then the replay
  -- SELECT below returns its canonical row. No second activity/cycle is made.
  insert into tasks (
    title, description, fub_link, status, priority, category_id,
    agent_email, assignee_email, reporter_email, custom_values, position,
    last_activity_at, last_activity_by_email, client_request_id,
    todo_started_at, in_progress_at, waiting_started_at, billing_started_at, closed_at,
    sla_minutes, stale_reminded_at, created_at, updated_at
  ) values (
    btrim(p_task->>'title'),
    nullif(btrim(p_task->>'description'), ''),
    nullif(btrim(p_task->>'fub_link'), ''),
    v_status,
    coalesce(nullif(p_task->>'priority', ''), 'medium'),
    nullif(p_task->>'category_id', '')::uuid,
    nullif(lower(trim(p_task->>'agent_email')), ''),
    case when v_status = 'backlog' then null else nullif(lower(trim(p_task->>'assignee_email')), '') end,
    v_actor,
    coalesce(p_task->'custom_values', '{}'::jsonb),
    coalesce(nullif(p_task->>'position', '')::double precision, 0),
    v_now,
    v_actor,
    p_client_request_id,
    nullif(p_task->>'todo_started_at', '')::timestamptz,
    nullif(p_task->>'in_progress_at', '')::timestamptz,
    nullif(p_task->>'waiting_started_at', '')::timestamptz,
    nullif(p_task->>'billing_started_at', '')::timestamptz,
    nullif(p_task->>'closed_at', '')::timestamptz,
    case when v_status = 'in_progress' then v_sla_minutes else null end,
    null,
    v_now,
    v_now
  )
  on conflict (reporter_email, client_request_id) where client_request_id is not null
  do nothing
  returning * into v_task;

  if not found then
    select * into v_task
    from tasks
    where reporter_email = v_actor
      and client_request_id = p_client_request_id
    for update;
    if not found then
      raise exception 'TASK_CREATE_REPLAY_NOT_FOUND';
    end if;
    task := to_jsonb(v_task);
    was_created := false;
    return next;
    return;
  end if;

  if array_length(v_assignees, 1) is not null then
    insert into task_assignees (task_id, email, created_at)
    select v_task.id, assignee_email, v_now
    from unnest(v_assignees) as assignee_email;

    insert into task_assignment_cycles (
      task_id, email, assigned_at, assigned_by_email, source
    )
    select v_task.id, assignee_email, v_now, v_actor, 'create'
    from unnest(v_assignees) as assignee_email;
  end if;

  v_started_at := case v_task.status
    when 'todo' then coalesce(v_task.todo_started_at, v_now)
    when 'in_progress' then coalesce(v_task.in_progress_at, v_now)
    when 'waiting' then coalesce(v_task.waiting_started_at, v_now)
    when 'billing' then coalesce(v_task.billing_started_at, v_now)
    when 'done' then coalesce(v_task.closed_at, v_now)
    when 'cancel' then coalesce(v_task.closed_at, v_now)
    else v_task.created_at
  end;
  insert into task_stage_cycles (
    task_id, stage, started_at, started_by_email, from_status,
    sla_minutes, due_at, meta
  ) values (
    v_task.id,
    v_task.status,
    v_started_at,
    v_actor,
    null,
    case when v_task.status = 'in_progress' then v_task.sla_minutes else null end,
    case when v_task.status = 'in_progress' and v_task.sla_minutes is not null
      then v_started_at + make_interval(mins => v_task.sla_minutes)
      else null end,
    jsonb_build_object('source', 'create')
  );

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    v_task.id,
    v_actor,
    'created',
    case when array_length(v_assignees, 1) is not null
      then jsonb_build_object('assignees', to_jsonb(v_assignees))
      else null end
  );

  task := to_jsonb(v_task);
  was_created := true;
  return next;
end;
$$;

revoke all on function create_task_atomic(jsonb, text[], text, uuid)
  from public, anon, authenticated;
grant execute on function create_task_atomic(jsonb, text[], text, uuid)
  to service_role;

-- Flip a task into overdue exactly once and commit its event/audit rows with
-- that flip. A concurrent cron invocation sees row_count = 0 and must not
-- notify or insert a second event. System bookkeeping deliberately does not
-- move the human last-activity pair.
create or replace function mark_task_overdue_atomic(
  p_task_id uuid,
  p_due_at timestamptz,
  p_sla_minutes integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_updated integer;
begin
  update tasks
  set overdue_flagged_at = v_now,
      overdue_reminded_at = v_now,
      overdue_count = coalesce(overdue_count, 0) + 1
  where id = p_task_id
    and status = 'in_progress'
    and overdue_flagged_at is null;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return false;
  end if;

  insert into task_overdue_events (
    task_id, stage_cycle_id, due_at, overdue_at, sla_minutes
  ) values (
    p_task_id,
    (
      select c.id
      from task_stage_cycles c
      where c.task_id = p_task_id
        and c.stage = 'in_progress'
        and c.ended_at is null
      order by c.started_at desc
      limit 1
    ),
    p_due_at,
    v_now,
    p_sla_minutes
  )
  -- Targets task_overdue_events_open_idx (unique on task_id where resolved_at
  -- is null). The guard above only proves tasks.overdue_flagged_at was null;
  -- it does not prove there is no open event, and those two drifted apart on
  -- 2026-08-16 (60 tasks). The insert then raised a duplicate-key error that
  -- escaped the cron handler and killed the whole sweep every 15 minutes.
  -- Keeping the existing open event is the correct outcome: the task is
  -- already recorded as overdue.
  on conflict (task_id) where resolved_at is null do nothing;

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id,
    'system',
    'went_overdue',
    jsonb_build_object('due_at', p_due_at, 'flagged_at', v_now)
  );
  return true;
end;
$$;

revoke all on function mark_task_overdue_atomic(uuid, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function mark_task_overdue_atomic(uuid, timestamptz, integer)
  to service_role;

-- Generic task PATCH command. The API validates permissions, field shape, SLA
-- transitions, and required fields before calling this function; the
-- function is the transaction boundary for the writes that must describe one
-- mutation consistently: the canonical task row, assignee junction/cycles,
-- stage/overdue history, last-activity token, and task activity entries.
-- Notifications and realtime broadcasts remain best-effort side effects after
-- this command and must never make a committed task mutation look failed.
create or replace function patch_task_atomic(
  p_task_id uuid,
  p_expected_updated_at timestamptz,
  p_patch jsonb,
  p_before_assignees text[] default '{}'::text[],
  p_next_assignees text[] default null,
  p_actor_email text default null,
  p_activity jsonb default '[]'::jsonb,
  p_overdue jsonb default null,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_task tasks%rowtype;
  next_task tasks%rowtype;
  open_stage record;
  open_overdue record;
  activity_entry jsonb;
  next_assignee_email text;
  old_started_at timestamptz;
  next_started_at timestamptz;
  next_sla_minutes integer;
  next_sla_active boolean;
  -- Hậu tố _value để đứng NGOÀI không gian tên cột của task_overdue_events.
  -- Biến tên trần `overdue_at`/`due_at` che mất cột cùng tên của bảng đó, và
  -- PL/pgSQL mặc định variable_conflict = error nên câu SELECT bên dưới hỏng
  -- với 42702 mỗi lần mở khoá task quá hạn. resolved_at_value và
  -- overdue_seconds_value vốn đã theo quy ước này.
  overdue_at_value timestamptz;
  due_at_value timestamptz;
  resolved_at_value timestamptz;
  overdue_seconds_value integer;
  moves_last_activity boolean;
begin
  if p_actor_email is null or btrim(p_actor_email) = '' then
    raise exception 'TASK_ACTOR_REQUIRED';
  end if;

  select * into target_task
  from tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'TASK_NOT_FOUND';
  end if;

  if p_expected_updated_at is null or target_task.updated_at <> p_expected_updated_at then
    raise exception 'TASK_CONFLICT';
  end if;

  -- Reordering a row is a presentation-only mutation. Every other PATCH
  -- represents a human edit (including custom values), and therefore moves
  -- the timestamp/actor pair together. Keep this decision inside the locked
  -- command so callers cannot accidentally update only one side of F10.
  moves_last_activity :=
    coalesce(jsonb_array_length(p_activity), 0) > 0
    or exists (
      select 1
      from jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) as patch_key(key)
      where patch_key.key <> 'position'
    );

  update tasks
  set
    title = case when p_patch ? 'title' then p_patch->>'title' else title end,
    description = case when p_patch ? 'description' then p_patch->>'description' else description end,
    fub_link = case when p_patch ? 'fub_link' then p_patch->>'fub_link' else fub_link end,
    status = case when p_patch ? 'status' then p_patch->>'status' else status end,
    priority = case when p_patch ? 'priority' then p_patch->>'priority' else priority end,
    category_id = case when p_patch ? 'category_id' then (p_patch->>'category_id')::uuid else category_id end,
    custom_values = case when p_patch ? 'custom_values' then p_patch->'custom_values' else custom_values end,
    agent_email = case when p_patch ? 'agent_email' then p_patch->>'agent_email' else agent_email end,
    assignee_email = case when p_patch ? 'assignee_email' then p_patch->>'assignee_email' else assignee_email end,
    done_reviewed_by_email = case when p_patch ? 'done_reviewed_by_email' then p_patch->>'done_reviewed_by_email' else done_reviewed_by_email end,
    done_reviewed_at = case when p_patch ? 'done_reviewed_at' then (p_patch->>'done_reviewed_at')::timestamptz else done_reviewed_at end,
    position = case when p_patch ? 'position' then (p_patch->>'position')::double precision else position end,
    todo_started_at = case when p_patch ? 'todo_started_at' then (p_patch->>'todo_started_at')::timestamptz else todo_started_at end,
    todo_reminded_at = case when p_patch ? 'todo_reminded_at' then (p_patch->>'todo_reminded_at')::timestamptz else todo_reminded_at end,
    todo_seconds = case when p_patch ? 'todo_seconds' then (p_patch->>'todo_seconds')::integer else todo_seconds end,
    in_progress_at = case when p_patch ? 'in_progress_at' then (p_patch->>'in_progress_at')::timestamptz else in_progress_at end,
    in_progress_seconds = case when p_patch ? 'in_progress_seconds' then (p_patch->>'in_progress_seconds')::integer else in_progress_seconds end,
    waiting_started_at = case when p_patch ? 'waiting_started_at' then (p_patch->>'waiting_started_at')::timestamptz else waiting_started_at end,
    waiting_reminded_at = case when p_patch ? 'waiting_reminded_at' then (p_patch->>'waiting_reminded_at')::timestamptz else waiting_reminded_at end,
    waiting_seconds = case when p_patch ? 'waiting_seconds' then (p_patch->>'waiting_seconds')::integer else waiting_seconds end,
    billing_started_at = case when p_patch ? 'billing_started_at' then (p_patch->>'billing_started_at')::timestamptz else billing_started_at end,
    billing_reminded_at = case when p_patch ? 'billing_reminded_at' then (p_patch->>'billing_reminded_at')::timestamptz else billing_reminded_at end,
    billing_seconds = case when p_patch ? 'billing_seconds' then (p_patch->>'billing_seconds')::integer else billing_seconds end,
    overdue_flagged_at = case when p_patch ? 'overdue_flagged_at' then (p_patch->>'overdue_flagged_at')::timestamptz else overdue_flagged_at end,
    overdue_reminded_at = case when p_patch ? 'overdue_reminded_at' then (p_patch->>'overdue_reminded_at')::timestamptz else overdue_reminded_at end,
    overdue_unlocked_at = case when p_patch ? 'overdue_unlocked_at' then (p_patch->>'overdue_unlocked_at')::timestamptz else overdue_unlocked_at end,
    due_soon_notified_at = case when p_patch ? 'due_soon_notified_at' then (p_patch->>'due_soon_notified_at')::timestamptz else due_soon_notified_at end,
    sla_minutes = case when p_patch ? 'sla_minutes' then (p_patch->>'sla_minutes')::integer else sla_minutes end,
    overdue_count = case when p_patch ? 'overdue_count' then (p_patch->>'overdue_count')::integer else overdue_count end,
    closed_at = case when p_patch ? 'closed_at' then (p_patch->>'closed_at')::timestamptz else closed_at end,
    reopened_at = case when p_patch ? 'reopened_at' then (p_patch->>'reopened_at')::timestamptz else reopened_at end,
    updated_at = p_now,
    last_activity_at = case
      when moves_last_activity then p_now
      else last_activity_at
    end,
    last_activity_by_email = case
      when moves_last_activity
        and (last_activity_at is null or p_now >= last_activity_at)
        then p_actor_email
      else last_activity_by_email
    end,
    stale_reminded_at = null
  where id = p_task_id
    and updated_at = p_expected_updated_at
  returning * into next_task;

  if not found then
    raise exception 'TASK_CONFLICT';
  end if;

  -- Keep the legacy primary assignee and junction source of truth in one
  -- transaction. A null p_next_assignees means this PATCH did not reassign.
  if p_next_assignees is not null then
    delete from task_assignees where task_id = p_task_id;
    foreach next_assignee_email in array p_next_assignees loop
      insert into task_assignees (task_id, email, created_at)
      values (p_task_id, next_assignee_email, p_now);
    end loop;

    foreach next_assignee_email in array coalesce(p_before_assignees, '{}'::text[]) loop
      if not (next_assignee_email = any(p_next_assignees)) then
        update task_assignment_cycles
        set unassigned_at = p_now,
            unassigned_by_email = p_actor_email,
            source = 'patch'
        where task_id = p_task_id
          and email = next_assignee_email
          and unassigned_at is null;
      end if;
    end loop;

    foreach next_assignee_email in array p_next_assignees loop
      if not (next_assignee_email = any(coalesce(p_before_assignees, '{}'::text[]))) then
        insert into task_assignment_cycles (
          task_id, email, assigned_at, assigned_by_email, source
        ) values (
          p_task_id, next_assignee_email, p_now, p_actor_email, 'patch'
        );
      end if;
    end loop;
  end if;

  -- Resolve an active overdue event before closing the In Progress stage so
  -- the event can retain its current open stage_cycle_id.
  if p_overdue is not null and jsonb_typeof(p_overdue) = 'object' then
    due_at_value := (p_overdue->>'due_at')::timestamptz;
    resolved_at_value := (p_overdue->>'resolved_at')::timestamptz;
    overdue_seconds_value := greatest(0, round(extract(epoch from (resolved_at_value - due_at_value)))::integer);
    -- Đặt bí danh cho bảng: tham chiếu cột là tường minh kể cả khi có người đổi
    -- tên biến về như cũ.
    select event.id, event.overdue_at into open_overdue
    from task_overdue_events as event
    where event.task_id = p_task_id and event.resolved_at is null
    order by event.overdue_at desc
    limit 1
    for update;

    overdue_at_value := coalesce(
      open_overdue.overdue_at, target_task.overdue_flagged_at, due_at_value);
    if open_overdue.id is not null then
      update task_overdue_events
      set stage_cycle_id = (
            select id from task_stage_cycles
            where task_id = p_task_id and stage = 'in_progress' and ended_at is null
            order by started_at desc limit 1
          ),
          resolved_at = resolved_at_value,
          overdue_seconds = overdue_seconds_value,
          resolved_by_email = p_actor_email,
          reason = p_overdue->>'reason',
          sla_minutes = (p_overdue->>'sla_minutes')::integer
      where id = open_overdue.id;
    else
      insert into task_overdue_events (
        task_id, stage_cycle_id, due_at, overdue_at, resolved_at,
        overdue_seconds, resolved_by_email, reason, sla_minutes
      ) values (
        p_task_id,
        (
          select id from task_stage_cycles
          where task_id = p_task_id and stage = 'in_progress' and ended_at is null
          order by started_at desc limit 1
        ),
        due_at_value,
        overdue_at_value,
        resolved_at_value,
        overdue_seconds_value,
        p_actor_email,
        p_overdue->>'reason',
        (p_overdue->>'sla_minutes')::integer
      ) on conflict do nothing;
    end if;
  end if;

  -- Stage history is required history, not a best-effort notification. Keep
  -- the close/open pair in the same transaction as the task row update.
  if target_task.status <> next_task.status then
    select id, started_at into open_stage
    from task_stage_cycles
    where task_id = p_task_id and ended_at is null
    order by started_at desc
    limit 1
    for update;

    if open_stage.id is not null then
      update task_stage_cycles
      set ended_at = p_now,
          duration_seconds = greatest(0, round(extract(epoch from (p_now - open_stage.started_at)))::integer),
          ended_by_email = p_actor_email,
          to_status = next_task.status
      where id = open_stage.id;
    else
      old_started_at := case target_task.status
        when 'todo' then coalesce(target_task.todo_started_at, target_task.updated_at, target_task.created_at)
        when 'in_progress' then coalesce(target_task.in_progress_at, target_task.updated_at, target_task.created_at)
        when 'waiting' then coalesce(target_task.waiting_started_at, target_task.updated_at, target_task.created_at)
        when 'billing' then coalesce(target_task.billing_started_at, target_task.updated_at, target_task.created_at)
        when 'done' then coalesce(target_task.closed_at, target_task.updated_at, target_task.created_at)
        when 'cancel' then coalesce(target_task.closed_at, target_task.updated_at, target_task.created_at)
        else target_task.created_at
      end;
      insert into task_stage_cycles (
        task_id, stage, started_at, ended_at, duration_seconds,
        ended_by_email, to_status, sla_minutes, due_at, meta
      ) values (
        p_task_id,
        target_task.status,
        old_started_at,
        p_now,
        greatest(0, round(extract(epoch from (p_now - old_started_at)))::integer),
        p_actor_email,
        next_task.status,
        case when target_task.status = 'in_progress'
          and target_task.overdue_count = 0
          and target_task.waiting_started_at is null
          and coalesce(target_task.waiting_seconds, 0) = 0
          and target_task.billing_started_at is null
          and coalesce(target_task.billing_seconds, 0) = 0
          then target_task.sla_minutes else null end,
        case when target_task.status = 'in_progress'
          and target_task.overdue_count = 0
          and target_task.waiting_started_at is null
          and coalesce(target_task.waiting_seconds, 0) = 0
          and target_task.billing_started_at is null
          and coalesce(target_task.billing_seconds, 0) = 0
          and target_task.sla_minutes is not null
          then old_started_at + make_interval(mins => target_task.sla_minutes) else null end,
        jsonb_build_object('source', 'fallback-close')
      );
    end if;

    next_started_at := case next_task.status
      when 'todo' then coalesce(next_task.todo_started_at, p_now)
      when 'in_progress' then coalesce(next_task.in_progress_at, p_now)
      when 'waiting' then coalesce(next_task.waiting_started_at, p_now)
      when 'billing' then coalesce(next_task.billing_started_at, p_now)
      when 'done' then coalesce(next_task.closed_at, p_now)
      when 'cancel' then coalesce(next_task.closed_at, p_now)
      else p_now
    end;
    -- Billing parks a task exactly the way Waiting does, so a task that has
    -- ever been parked no longer carries a meaningful single-stint due date.
    next_sla_active := next_task.status = 'in_progress'
      and target_task.overdue_count = 0
      and target_task.waiting_started_at is null
      and coalesce(target_task.waiting_seconds, 0) = 0
      and target_task.billing_started_at is null
      and coalesce(target_task.billing_seconds, 0) = 0;
    next_sla_minutes := case when next_sla_active then next_task.sla_minutes else null end;
    insert into task_stage_cycles (
      task_id, stage, started_at, started_by_email, from_status,
      sla_minutes, due_at, meta
    ) values (
      p_task_id,
      next_task.status,
      next_started_at,
      p_actor_email,
      target_task.status,
      next_sla_minutes,
      case when next_sla_minutes is not null
        then next_started_at + make_interval(mins => next_sla_minutes)
        else null end,
      null
    );
  end if;

  if jsonb_typeof(p_activity) = 'array' then
    for activity_entry in select value from jsonb_array_elements(p_activity) loop
      insert into task_activity (task_id, actor_email, type, meta)
      values (
        p_task_id,
        p_actor_email,
        activity_entry->>'type',
        case when activity_entry->'meta' = 'null'::jsonb then null else activity_entry->'meta' end
      );
    end loop;
  end if;

  return to_jsonb(next_task);
end;
$$;

create table if not exists task_assignment_rotation (
  email text primary key,
  queue_due_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists task_assignment_rotation_due_idx
  on task_assignment_rotation (queue_due_at, email);

create table if not exists task_assignment_queue_members (
  email text primary key,
  is_enabled boolean not null default true,
  updated_by_email text,
  updated_at timestamptz not null default now()
);

create index if not exists task_assignment_queue_members_enabled_idx
  on task_assignment_queue_members (is_enabled, email);

create or replace function bump_task_assignment_rotation(
  p_email text,
  p_minutes integer,
  p_now timestamptz default now()
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_email text := lower(trim(p_email));
  minutes integer := greatest(0, coalesce(p_minutes, 0));
  next_due_at timestamptz;
begin
  if normalized_email is null or normalized_email = '' then
    raise exception 'ROTATION_EMAIL_REQUIRED';
  end if;

  insert into task_assignment_rotation as rotation (
    email,
    queue_due_at,
    updated_at
  ) values (
    normalized_email,
    p_now + make_interval(mins => minutes),
    p_now
  )
  on conflict (email) do update
  set queue_due_at = greatest(rotation.queue_due_at, p_now) + make_interval(mins => minutes),
      updated_at = p_now
  returning queue_due_at into next_due_at;

  return next_due_at;
end;
$$;

-- People selected as task agents/team owners. This is independent of the
-- legacy portal_account.role value.
create table if not exists task_agents (
  email text not null primary key,
  created_at timestamptz not null default now()
);

-- Which assistants support which task agent (many-to-many). Admin-managed.
-- CS assignees are a company pool; this table only grants assistant/agent-owner
-- task management scope for a specific agent.
create table if not exists agent_members (
  agent_email text not null,
  cs_email text not null,
  created_at timestamptz not null default now(),
  primary key (agent_email, cs_email)
);
create index if not exists agent_members_cs_idx on agent_members (cs_email);
create index if not exists agent_members_agent_idx on agent_members (agent_email);

-- A CS member promoted to "Assistant" for that agent gets the same rights as
-- the agent owner on that agent's tasks (edit content, reopen overdue,
-- reopen, QC review, assign, delete) — a deputy, not just a worker.
alter table agent_members add column if not exists is_assistant boolean not null default false;

-- Admin membership writes are serialized and validated in one transaction. The
-- graph is deliberately one-hop for authorization, but rejecting reachability
-- cycles keeps future scope expansion from creating an accidental privilege
-- loop. Existing non-assistant legacy rows are promoted in place; an active
-- assistant duplicate is reported to the API as a conflict.
create or replace function create_agent_membership_atomic(
  p_agent_email text,
  p_cs_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_agent text := nullif(lower(btrim(p_agent_email)), '');
  normalized_assistant text := nullif(lower(btrim(p_cs_email)), '');
  existing_is_assistant boolean;
begin
  if normalized_agent is null or normalized_assistant is null then
    raise exception using message = 'ASSISTANT_EMAIL_REQUIRED';
  end if;

  if normalized_agent = normalized_assistant then
    raise exception using message = 'ASSISTANT_SELF_MEMBERSHIP';
  end if;

  -- A single lock serializes membership mutations, including concurrent writes
  -- that would otherwise both pass the duplicate/cycle checks.
  perform pg_advisory_xact_lock(hashtextextended('assistant-memberships', 0));

  if not exists (
    select 1
    from task_agents agent
    join portal_account account
      on lower(btrim(account.email)) = normalized_agent
     and account.is_active
    where lower(btrim(agent.email)) = normalized_agent
  ) then
    raise exception using message = 'ASSISTANT_AGENT_INELIGIBLE';
  end if;

  if not exists (
    select 1
    from portal_account account
    where lower(btrim(account.email)) = normalized_assistant
      and account.is_active
  ) then
    raise exception using message = 'ASSISTANT_ACCOUNT_INELIGIBLE';
  end if;

  select is_assistant into existing_is_assistant
  from agent_members
  where lower(btrim(agent_email)) = normalized_agent
    and lower(btrim(cs_email)) = normalized_assistant
  for update;

  if coalesce(existing_is_assistant, false) then
    raise exception using message = 'ASSISTANT_DUPLICATE_MEMBERSHIP';
  end if;

  if exists (
    with recursive reachable(email) as (
      select lower(btrim(member.cs_email))
      from agent_members member
      where lower(btrim(member.agent_email)) = normalized_assistant
        and member.is_assistant
      union
      select lower(btrim(member.cs_email))
      from agent_members member
      join reachable parent on lower(btrim(member.agent_email)) = parent.email
      where member.is_assistant
    )
    select 1 from reachable where email = normalized_agent
  ) then
    raise exception using message = 'ASSISTANT_MEMBERSHIP_CYCLE';
  end if;

  if existing_is_assistant is not null then
    update agent_members
    set agent_email = normalized_agent,
        cs_email = normalized_assistant,
        is_assistant = true
    where lower(btrim(agent_email)) = normalized_agent
      and lower(btrim(cs_email)) = normalized_assistant;
  else
    insert into agent_members (agent_email, cs_email, is_assistant)
    values (normalized_agent, normalized_assistant, true)
    on conflict (agent_email, cs_email)
    do update set is_assistant = true;
  end if;

  return jsonb_build_object(
    'agent_email', normalized_agent,
    'cs_email', normalized_assistant,
    'is_assistant', true
  );
end;
$$;

revoke all on function create_agent_membership_atomic(text, text) from public, anon, authenticated;
grant execute on function create_agent_membership_atomic(text, text) to service_role;

create or replace function delete_task_agent_atomic(p_email text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_email text := nullif(lower(btrim(p_email)), '');
  deleted_agent boolean := false;
begin
  if normalized_email is null then
    raise exception 'AGENT_EMAIL_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('task-agent|' || normalized_email, 0));
  delete from agent_members
  where lower(btrim(agent_email)) = normalized_email;
  delete from task_agents
  where lower(btrim(email)) = normalized_email;
  deleted_agent := found;
  return deleted_agent;
end;
$$;

revoke all on function delete_task_agent_atomic(text) from public, anon, authenticated;
grant execute on function delete_task_agent_atomic(text) to service_role;

-- Atomic admin claim used by the CS workload overview. The task row lock is the
-- concurrency boundary: only one manager can turn a backlog task into a todo
-- assignment, while the legacy assignee column and the junction remain mirrored.
create or replace function assign_unassigned_task(
  p_task_id uuid,
  p_cs_email text,
  p_expected_updated_at timestamptz,
  p_actor_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_task tasks%rowtype;
  normalized_cs_email text := lower(trim(p_cs_email));
  now_iso timestamptz := now();
  rotation_minutes integer;
begin
  if not exists (
    select 1
    from portal_account account
    where lower(trim(account.email)) = normalized_cs_email
      and account.is_active
      and exists (
        select 1
        from user_roles ur
        join role_permissions rp on rp.role_id = ur.role_id
        join roles r on r.id = ur.role_id
        where ur.user_id = account.id
          and rp.permission_key in ('task.work', 'task.manage')
          and r.is_active
          and lower(btrim(r.name)) <> 'admin'
      )
      and not exists (
        select 1 from task_agents ta
        where lower(trim(ta.email)) = normalized_cs_email
      )
      and not exists (
        select 1 from agent_members am
        where lower(trim(am.cs_email)) = normalized_cs_email
          and am.is_assistant
      )
      and not exists (
        select 1 from task_assignment_queue_members queue_member
        where lower(trim(queue_member.email)) = normalized_cs_email
          and not queue_member.is_enabled
      )
  ) then
    raise exception 'INVALID_CS';
  end if;

  select * into target_task
  from tasks
  where id = p_task_id
  for update;

  if not found then
    raise exception 'TASK_NOT_FOUND';
  end if;

  if p_expected_updated_at is not null
    and target_task.updated_at <> p_expected_updated_at then
    raise exception 'ASSIGN_CONFLICT';
  end if;

  if target_task.status <> 'backlog'
    or target_task.assignee_email is not null
    or exists (select 1 from task_assignees ta where ta.task_id = p_task_id) then
    raise exception 'ASSIGN_CONFLICT';
  end if;

  update tasks
  set status = 'todo',
      assignee_email = normalized_cs_email,
      todo_started_at = now_iso,
      todo_reminded_at = null,
      updated_at = now_iso,
      last_activity_at = now_iso,
      last_activity_by_email = p_actor_email,
      stale_reminded_at = null
  where id = p_task_id;

  insert into task_assignees (task_id, email, created_at)
  values (p_task_id, normalized_cs_email, now_iso);

  insert into task_assignment_cycles (
    task_id, email, assigned_at, assigned_by_email, source
  ) values (
    p_task_id, normalized_cs_email, now_iso, p_actor_email, 'overview'
  );

  update task_stage_cycles
  set ended_at = now_iso,
      duration_seconds = greatest(0, extract(epoch from (now_iso - started_at))::integer),
      ended_by_email = p_actor_email,
      to_status = 'todo'
  where task_id = p_task_id
    and ended_at is null;

  insert into task_stage_cycles (
    task_id, stage, started_at, started_by_email, from_status, sla_minutes, due_at, meta
  ) values (
    p_task_id, 'todo', now_iso, p_actor_email, 'backlog', null, null,
    jsonb_build_object('source', 'overview')
  );

  insert into task_activity (task_id, actor_email, type, meta)
  values (
    p_task_id, p_actor_email, 'assigned',
    jsonb_build_object('to', normalized_cs_email, 'source', 'overview')
  );

  select coalesce(
    target_task.sla_minutes,
    (
      select rule.duration_minutes
      from task_sla_rules rule
      where rule.priority = target_task.priority
        and rule.category_id = target_task.category_id
      limit 1
    ),
    (
      select rule.duration_minutes
      from task_sla_rules rule
      where rule.priority = target_task.priority
        and rule.category_id is null
      limit 1
    ),
    case target_task.priority
      when 'urgent' then 60
      when 'high' then 240
      when 'medium' then 480
      else 1440
    end
  ) into rotation_minutes;

  perform bump_task_assignment_rotation(
    normalized_cs_email,
    rotation_minutes,
    now_iso
  );

  return jsonb_build_object(
    'task_id', p_task_id,
    'email', normalized_cs_email,
    'updated_at', now_iso
  );
end;
$$;

revoke all on function assign_unassigned_task(uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function assign_unassigned_task(uuid, text, timestamptz, text) to service_role;

-- Backfill selected task agents from existing groups (idempotent).
insert into task_agents (email)
select distinct agent_email from agent_members
on conflict (email) do nothing;

-- Health Enrollment module. Kept separate from CS task tables to avoid
-- polymorphic collaboration-table risk during task go-live.
create table if not exists enrollment_option_sets (
  id uuid primary key default gen_random_uuid(),
  program text not null default 'aca'
    check (program in ('aca', 'medicare', 'medicaid', 'other_service')),
  key text not null
    check (key in ('stage', 'carrier', 'platform', 'consent', 'payment_status', 'aca_status')),
  label text not null,
  is_stage boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Program split: option sets are scoped per program (ACA vs Medicare), so each
-- program configures its own Stage/Carrier/etc. Migrate an existing single-program
-- table: add the column, drop the old key-only unique, enforce uniqueness per program.
alter table enrollment_option_sets
  add column if not exists program text not null default 'aca';
alter table enrollment_option_sets
  drop constraint if exists enrollment_option_sets_key_key;
alter table enrollment_option_sets
  drop constraint if exists enrollment_option_sets_program_check;
alter table enrollment_option_sets
  add constraint enrollment_option_sets_program_check
  check (program in ('aca', 'medicare', 'medicaid', 'other_service'));
create unique index if not exists enrollment_option_sets_program_key_idx
  on enrollment_option_sets (program, key);

create table if not exists enrollment_options (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references enrollment_option_sets(id) on delete restrict,
  label text not null,
  color text,
  position integer not null default 0,
  is_terminal boolean not null default false,
  treat_as_terminal boolean not null default false,
  triggers_qc boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- Added after the table shipped, so it needs its own ALTER: `create table if
-- not exists` is a no-op on an existing database and would leave the column
-- missing, which the ACA option seed below then fails on.
alter table enrollment_options
  add column if not exists treat_as_terminal boolean not null default false;

create unique index if not exists enrollment_options_active_label_key
  on enrollment_options (set_id, lower(label))
  where archived_at is null;

create index if not exists enrollment_options_set_position_idx
  on enrollment_options (set_id, archived_at, position, label);

create table if not exists table_column (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('cs','aca','medicare','medicaid','other_service','lead_pc','lead_health','lead','provider','licensing')),
  key text not null,
  label text not null,
  type text not null
    check (type in ('text','number','dropdown','multiselect','date','checkbox','link','person')),
  is_system boolean not null default false,
  position integer not null default 0,
  pinned boolean not null default false,
  hidden_default boolean not null default false,
  show_in_detail boolean not null default false,
  required boolean not null default false,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (scope, key)
);

create table if not exists table_column_option (
  id uuid primary key default gen_random_uuid(),
  column_id uuid not null references table_column(id) on delete cascade,
  label text not null,
  color text,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- Version-aware single-statement column reorder. The expected order is
-- compared only after deterministic row locks are acquired, so concurrent
-- Config editors cannot silently overwrite one another.
-- One list of valid table scopes, so widening it is a single edit. Two RPCs
-- used to carry their own copy, and adding the Lead scopes updated the CHECK
-- constraints while leaving both functions rejecting lead_pc/lead_health —
-- column reordering failed with "Invalid column order" and nobody could tell
-- why from the message.
create or replace function is_table_scope(p_scope text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_scope in ('cs', 'aca', 'medicare', 'medicaid', 'other_service', 'lead', 'provider', 'licensing');
$$;

create or replace function reorder_table_columns_atomic(
  p_scope text,
  p_expected_column_keys text[],
  p_column_keys text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_keys text[] := array[]::text[];
  active_count integer := 0;
  duplicate_count integer := 0;
begin
  if not is_table_scope(p_scope)
    or p_expected_column_keys is null
    or p_column_keys is null then
    raise exception 'COLUMN_ORDER_INVALID';
  end if;

  if exists (
    select 1
    from unnest(p_expected_column_keys) as requested(value)
    where requested.value is null or btrim(requested.value) = ''
  ) or exists (
    select 1
    from unnest(p_column_keys) as requested(value)
    where requested.value is null or btrim(requested.value) = ''
  ) then
    raise exception 'COLUMN_ORDER_INVALID';
  end if;

  select count(*) into duplicate_count
  from (
    select value
    from unnest(p_column_keys) as requested(value)
    group by value
    having count(*) > 1
  ) duplicates;
  if duplicate_count > 0 then raise exception 'COLUMN_ORDER_INVALID'; end if;

  -- Lock in a deterministic order before reading current positions.
  perform 1
  from table_column column_row
  where column_row.scope = p_scope
    and column_row.archived_at is null
  order by column_row.id
  for update;

  select count(*) into active_count
  from table_column column_row
  where column_row.scope = p_scope
    and column_row.archived_at is null;

  if cardinality(p_column_keys) <> active_count
    or cardinality(p_expected_column_keys) <> active_count
    or exists (
      select 1
      from unnest(p_column_keys) as requested(value)
      where not exists (
        select 1
        from table_column column_row
        where column_row.scope = p_scope
          and column_row.archived_at is null
          and column_row.key = requested.value
      )
    ) then
    raise exception 'COLUMN_ORDER_INVALID';
  end if;

  select coalesce(
    array_agg(column_row.key order by column_row.position, column_row.label, column_row.key),
    array[]::text[]
  )
  into current_keys
  from table_column column_row
  where column_row.scope = p_scope
    and column_row.archived_at is null;

  if current_keys is distinct from p_expected_column_keys then
    raise exception 'COLUMN_ORDER_STALE';
  end if;

  update table_column column_row
  set position = desired.position,
      updated_at = clock_timestamp()
  from unnest(p_column_keys) with ordinality as desired(key, position)
  where column_row.scope = p_scope
    and column_row.archived_at is null
    and column_row.key = desired.key;

  return jsonb_build_object(
    'scope', p_scope,
    'column_keys', coalesce(
      (select jsonb_agg(column_row.key order by column_row.position, column_row.label, column_row.key)
       from table_column column_row
       where column_row.scope = p_scope and column_row.archived_at is null),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function reorder_table_columns_atomic(text, text[], text[]) from public, anon, authenticated;
grant execute on function reorder_table_columns_atomic(text, text[], text[]) to service_role;

-- Narrow, service-role-only validation context used by Task and Enrollment
-- mutations.  Keeping the metadata lookup and conditional Person matching in
-- one RPC prevents inline edits from adding a metadata query plus a full
-- roster load to the write path.
create or replace function table_config_write_context(
  p_scope text,
  p_mode text,
  p_touched_system_keys text[] default array[]::text[],
  p_touched_custom_keys text[] default array[]::text[],
  p_submitted_custom_values jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  requested_keys text[] := array[]::text[];
  candidate_ids uuid[] := array[]::uuid[];
  columns_json jsonb := '[]'::jsonb;
  options_json jsonb := '[]'::jsonb;
  matched_people jsonb := '[]'::jsonb;
  person_emails text[] := array[]::text[];
begin
  if not is_table_scope(p_scope) then
    raise exception 'WRITE_CONTEXT_SCOPE_INVALID';
  end if;
  if p_mode not in ('create', 'patch') then
    raise exception 'WRITE_CONTEXT_MODE_INVALID';
  end if;
  if cardinality(coalesce(p_touched_system_keys, array[]::text[])) > 100
    or cardinality(coalesce(p_touched_custom_keys, array[]::text[])) > 100
    or exists (
      select 1
      from unnest(array_cat(
        coalesce(p_touched_system_keys, array[]::text[]),
        coalesce(p_touched_custom_keys, array[]::text[])
      )) as requested(value)
      where length(requested.value) > 128
    ) then
    raise exception 'WRITE_CONTEXT_INPUT_TOO_LARGE';
  end if;
  -- These two guards MUST stay separate. PostgreSQL does not promise
  -- left-to-right short-circuiting of OR, so folding them into one condition
  -- lets jsonb_object_keys() run against a non-object and raise 22023 before
  -- the type check can reject it.
  if jsonb_typeof(coalesce(p_submitted_custom_values, '{}'::jsonb)) <> 'object' then
    raise exception 'WRITE_CONTEXT_VALUES_INVALID';
  end if;
  -- There is no jsonb_object_length() in PostgreSQL. The earlier call to it
  -- parsed fine (plpgsql bodies are not resolved at CREATE time) and then
  -- failed at 42883 on every single invocation, which the client mapped to
  -- "Table configuration is temporarily unavailable" and hid the real cause.
  if (select count(*)
      from jsonb_object_keys(coalesce(p_submitted_custom_values, '{}'::jsonb))) > 100 then
    raise exception 'WRITE_CONTEXT_VALUES_INVALID';
  end if;

  select coalesce(array_agg(distinct btrim(value)), array[]::text[])
  into requested_keys
  from unnest(array_cat(
    coalesce(p_touched_system_keys, array[]::text[]),
    coalesce(p_touched_custom_keys, array[]::text[])
  )) as requested(value)
  where nullif(btrim(value), '') is not null;

  select coalesce(array_agg(column_row.id), array[]::uuid[])
  into candidate_ids
  from table_column column_row
  where column_row.scope = p_scope
    and column_row.archived_at is null
    and (
      (p_mode = 'create' and (column_row.required or column_row.key = any(requested_keys)))
      or (p_mode = 'patch' and column_row.key = any(requested_keys))
    );

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', column_row.id,
        'scope', column_row.scope,
        'key', column_row.key,
        'label', column_row.label,
        'type', column_row.type,
        'is_system', column_row.is_system,
        'position', column_row.position,
        'pinned', column_row.pinned,
        'hidden_default', column_row.hidden_default,
        'show_in_detail', column_row.show_in_detail,
        'required', column_row.required,
        'created_by_email', column_row.created_by_email,
        'created_at', column_row.created_at,
        'updated_at', column_row.updated_at,
        'archived_at', column_row.archived_at
      )
      order by column_row.position, column_row.label, column_row.key
    ),
    '[]'::jsonb
  )
  into columns_json
  from table_column column_row
  where column_row.id = any(candidate_ids);

  if cardinality(candidate_ids) > 0 then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', option_row.id,
          'column_id', option_row.column_id,
          'label', option_row.label,
          'color', option_row.color,
          'position', option_row.position,
          'created_at', option_row.created_at,
          'updated_at', option_row.updated_at,
          'archived_at', option_row.archived_at
        )
        order by option_row.column_id, option_row.position, option_row.label, option_row.id
      ),
      '[]'::jsonb
    )
    into options_json
    from table_column_option option_row
    where option_row.column_id = any(candidate_ids)
      and option_row.archived_at is null;
  end if;

  -- This block is deliberately conditional.  Non-Person writes never touch
  -- the account/role tables, keeping the common dropdown/text path cheap.
  select coalesce(array_agg(distinct lower(btrim(entry.value))), array[]::text[])
  into person_emails
  from table_column column_row
  cross join lateral jsonb_each_text(coalesce(p_submitted_custom_values, '{}'::jsonb)) entry
  where cardinality(candidate_ids) > 0
    and column_row.id = any(candidate_ids)
    and column_row.is_system = false
    and column_row.type = 'person'
    and entry.key = column_row.key
    and nullif(btrim(entry.value), '') is not null;

  if cardinality(person_emails) > 0 then
    if p_scope = 'cs' then
      select coalesce(jsonb_agg(lower(btrim(account.email)) order by lower(btrim(account.email))), '[]'::jsonb)
      into matched_people
      from portal_account account
      where account.is_active
        and lower(btrim(account.email)) = any(person_emails)
        and exists (
          select 1
          from user_roles user_role
          join role_permissions permission on permission.role_id = user_role.role_id
          where user_role.user_id = account.id
            and permission.permission_key in ('task.work', 'task.manage')
        );
    else
      select coalesce(jsonb_agg(lower(btrim(account.email)) order by lower(btrim(account.email))), '[]'::jsonb)
      into matched_people
      from portal_account account
      where account.is_active
        and lower(btrim(account.email)) = any(person_emails);
    end if;
  end if;

  return jsonb_build_object(
    'columns', columns_json,
    'options', options_json,
    'matched_person_emails', matched_people
  );
end;
$$;

revoke all on function table_config_write_context(text, text, text[], text[], jsonb)
  from public, anon, authenticated;
grant execute on function table_config_write_context(text, text, text[], text[], jsonb)
  to service_role;

-- Cột hệ thống mà admin được quản lý danh sách lựa chọn. Khớp với
-- ADMIN_MANAGED_SYSTEM_COLUMNS trong src/lib/table-config/system-option-columns.ts
-- (2026-09-18-provider-specialty-multiselect.sql, 2026-10-03-lead-import-fields-system.sql).
create or replace function is_admin_managed_system_column(p_scope text, p_key text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select (p_scope, p_key) in (
    ('provider', 'practices_as'),
    ('provider', 'obamacare'),
    ('provider', 'medicare'),
    ('lead', 'gender'),
    ('lead', 'contact_method'),
    ('lead', 'best_time_to_contact'),
    ('lead', 'insurance_needs')
  );
$$;

create or replace function create_table_column_option(
  p_column_id uuid,
  p_label text,
  p_color text default null,
  p_position integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  column_row table_column%rowtype;
  option_row table_column_option%rowtype;
  next_position integer;
  normalized_label text := nullif(btrim(p_label), '');
begin
  if p_column_id is null or normalized_label is null then
    raise exception 'COLUMN_AND_LABEL_REQUIRED';
  end if;
  if p_color is not null and p_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'INVALID_OPTION_COLOR';
  end if;
  if p_position is not null and (p_position < 0 or p_position > 2147483647) then
    raise exception 'INVALID_OPTION_POSITION';
  end if;

  select * into column_row
  from table_column
  where id = p_column_id
  for update;
  if not found then raise exception 'COLUMN_NOT_FOUND'; end if;
  if column_row.type not in ('dropdown', 'multiselect')
    or (column_row.is_system
        and not is_admin_managed_system_column(column_row.scope, column_row.key))
    or column_row.archived_at is not null then
    raise exception 'CUSTOM_DROPDOWN_REQUIRED';
  end if;

  if p_position is null then
    select coalesce(max(position), 0) + 10 into next_position
    from table_column_option
    where column_id = p_column_id and archived_at is null;
    if next_position < 0 then raise exception 'OPTION_POSITION_OVERFLOW'; end if;
  else
    next_position := p_position;
  end if;

  insert into table_column_option (column_id, label, color, position)
  values (p_column_id, normalized_label, p_color, next_position)
  returning * into option_row;
  return to_jsonb(option_row);
end;
$$;

revoke all on function create_table_column_option(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function create_table_column_option(uuid, text, text, integer) to service_role;

create index if not exists table_column_scope_position_idx
  on table_column (scope, archived_at, position, label);
create index if not exists table_column_option_column_idx
  on table_column_option (column_id, archived_at, position, label);
create unique index if not exists table_column_option_active_label_uniq
  on table_column_option (column_id, lower(btrim(label)))
  where archived_at is null;

alter table table_column
  add column if not exists pinned boolean not null default false;
alter table table_column
  add column if not exists show_in_detail boolean not null default false;

create table if not exists user_table_layout (
  id uuid primary key default gen_random_uuid(),
  user_email text not null,
  scope text not null check (scope in ('cs','aca','medicare','medicaid','other_service','lead_pc','lead_health','lead','provider','licensing')),
  layout jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  unique (user_email, scope)
);

create table if not exists import_request (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('cs','aca','medicare','medicaid','other_service','lead_pc','lead_health','lead')),
  submitted_by_email text not null,
  status text not null default 'pending'
    check (status in ('pending','processing','approved','rejected','failed')),
  match_column_key text not null,
  column_mapping jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  reviewed_by_email text,
  reviewed_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now()
);

create table if not exists import_request_row (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references import_request(id) on delete cascade,
  action text not null check (action in ('add','update','error')),
  target_record_id uuid,
  values jsonb not null default '{}'::jsonb,
  error_text text,
  created_at timestamptz not null default now()
);

create index if not exists user_table_layout_user_scope_idx
  on user_table_layout (user_email, scope);
create index if not exists import_request_pending_idx
  on import_request (scope, status);
create index if not exists import_request_row_req_idx
  on import_request_row (request_id);
alter table import_request
  drop constraint if exists import_request_status_check;
alter table import_request
  add constraint import_request_status_check
  check (status in ('pending','processing','approved','rejected','failed'));

create table if not exists enrollment_records (
  id uuid primary key default gen_random_uuid(),
  program text not null default 'aca'
    check (program in ('aca', 'medicare', 'medicaid', 'other_service')),
  client_name text,
  description text,
  fub_link text,
  due_date date,
  stage_id uuid references enrollment_options(id) on delete restrict,
  carrier_id uuid references enrollment_options(id) on delete restrict,
  -- Carrier nhiều hãng; `carrier_id` luôn = carrier_ids[1] do trigger
  -- enrollment_sync_carrier_ids giữ (2026-09-29-enrollment-multi-carrier.sql).
  carrier_ids uuid[] not null default '{}'::uuid[],
  platform_id uuid references enrollment_options(id) on delete restrict,
  consent_id uuid references enrollment_options(id) on delete restrict,
  payment_status_id uuid references enrollment_options(id) on delete restrict,
  aca_status_id uuid references enrollment_options(id) on delete restrict,
  pcp_2025 text,
  pcp_2026 text,
  caller_email text,
  -- Declared here as well as in the later ADD COLUMN IF NOT EXISTS: the
  -- normalization UPDATE further down runs before that ALTER, so on a database
  -- where this CREATE TABLE actually creates the table the file used to abort
  -- with 42703. Both statements must stay -- this one serves fresh databases,
  -- the ALTER serves databases that predate the column.
  agent_email text,
  responsible_enroll_email text,
  qc_checked_by_email text,
  qc_checked_at timestamptz,
  due_soon_notified_at timestamptz,
  overdue_notified_at timestamptz,
  overdue_reminded_at timestamptz,
  qc_stale_notified_at timestamptz,
  closed_at timestamptz,
  created_by_email text not null,
  created_at timestamptz not null default now(),
  updated_by_email text,
  updated_at timestamptz not null default now(),
  custom_values jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  stage_entered_at timestamptz,
  stage_entered_source text,
  last_activity_at timestamptz,
  last_activity_by_email text,
  last_work_activity_at timestamptz,
  responsible_assigned_at timestamptz
);

-- Durable human-facing key. UUIDs remain the internal/API identifier. Each
-- program has an independent counter: ACA-*, MED-*, MCD-*, OTH-*.
create sequence if not exists enrollment_records_aca_display_number_seq;
create sequence if not exists enrollment_records_medicare_display_number_seq;
create sequence if not exists enrollment_records_medicaid_display_number_seq;
create sequence if not exists enrollment_records_other_service_display_number_seq;
alter table enrollment_records add column if not exists display_number bigint;
alter table enrollment_records alter column display_number drop default;
drop index if exists enrollment_records_display_number_key;

do $$
declare
  aca_max bigint;
  medicare_max bigint;
  medicaid_max bigint;
  other_service_max bigint;
begin
  select max(display_number) into aca_max
  from enrollment_records
  where program = 'aca';
  select max(display_number) into medicare_max
  from enrollment_records
  where program = 'medicare';
  select max(display_number) into medicaid_max
  from enrollment_records
  where program = 'medicaid';
  select max(display_number) into other_service_max
  from enrollment_records
  where program = 'other_service';

  if aca_max is null then
    perform setval('enrollment_records_aca_display_number_seq', 1, false);
  else
    perform setval('enrollment_records_aca_display_number_seq', aca_max, true);
  end if;
  if medicare_max is null then
    perform setval('enrollment_records_medicare_display_number_seq', 1, false);
  else
    perform setval('enrollment_records_medicare_display_number_seq', medicare_max, true);
  end if;
  if medicaid_max is null then
    perform setval('enrollment_records_medicaid_display_number_seq', 1, false);
  else
    perform setval('enrollment_records_medicaid_display_number_seq', medicaid_max, true);
  end if;
  if other_service_max is null then
    perform setval('enrollment_records_other_service_display_number_seq', 1, false);
  else
    perform setval('enrollment_records_other_service_display_number_seq', other_service_max, true);
  end if;
end $$;

create or replace function enrollment_records_assign_display_number()
returns trigger
language plpgsql
as $$
begin
  if new.display_number is null then
    new.display_number := case new.program
      when 'medicare' then nextval('enrollment_records_medicare_display_number_seq')
      when 'medicaid' then nextval('enrollment_records_medicaid_display_number_seq')
      when 'other_service' then nextval('enrollment_records_other_service_display_number_seq')
      else nextval('enrollment_records_aca_display_number_seq')
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists enrollment_records_assign_display_number_trigger
  on enrollment_records;
create trigger enrollment_records_assign_display_number_trigger
before insert on enrollment_records
for each row
execute function enrollment_records_assign_display_number();

alter table enrollment_records alter column display_number set not null;
create unique index if not exists enrollment_records_program_display_number_key
  on enrollment_records (program, display_number);

alter table enrollment_records
  add column if not exists stage_entered_at timestamptz,
  add column if not exists stage_entered_source text,
  add column if not exists last_activity_at timestamptz,
  add column if not exists last_activity_by_email text;

-- Archive confirmation counts use JSONB containment over active records only.
-- Keep these indexes partial so archived history does not inflate the index or
-- the on-demand count path. The production rollout creates them concurrently.
create index if not exists tasks_custom_values_active_gin_idx
  on tasks using gin (custom_values jsonb_path_ops)
  where archived_at is null;

create or replace function table_column_option_usage_count(
  p_column_id uuid,
  p_option_id uuid
)
returns bigint
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  column_row table_column%rowtype;
  option_label text;
  usage_count bigint;
begin
  select * into column_row
  from table_column
  where id = p_column_id
    and archived_at is null
    and type in ('dropdown', 'multiselect')
    and (not is_system or is_admin_managed_system_column(scope, key));
  if not found then
    raise exception 'CONFIG_OPTION_NOT_FOUND';
  end if;

  select option_row.label into option_label
  from table_column_option option_row
  where option_row.id = p_option_id
    and option_row.column_id = p_column_id
    and option_row.archived_at is null;
  if not found then
    raise exception 'CONFIG_OPTION_NOT_FOUND';
  end if;

  if column_row.scope = 'licensing' then
    select count(*)::bigint into usage_count
    from licensing_appointments a
    where a.option_id = p_option_id and a.deleted_at is null;
  elsif column_row.scope = 'provider' then
    select count(*)::bigint into usage_count
    from provider_address provider_row
    where provider_row.archived_at is null
      and exists (
        select 1
        from unnest(
          string_to_array(
            coalesce(
              case column_row.key
                when 'obamacare' then provider_row.obamacare
                when 'medicare' then provider_row.medicare
              end,
              ''
            ),
            ','
          )
        ) as item
        where btrim(item) = option_label
      );
  elsif column_row.scope = 'cs' then
    select count(*)::bigint into usage_count
    from tasks
    where archived_at is null
      and custom_values @> jsonb_build_object(
        column_row.key,
        case
          when column_row.type = 'multiselect' then jsonb_build_array(p_option_id::text)
          else to_jsonb(p_option_id::text)
        end
      );
  else
    select count(*)::bigint into usage_count
    from enrollment_records
    where archived_at is null
      and program = column_row.scope
      and custom_values @> jsonb_build_object(
        column_row.key,
        case
          when column_row.type = 'multiselect' then jsonb_build_array(p_option_id::text)
          else to_jsonb(p_option_id::text)
        end
      );
  end if;
  return usage_count;
end;
$$;

revoke all on function table_column_option_usage_count(uuid, uuid)
  from public, anon, authenticated;
grant execute on function table_column_option_usage_count(uuid, uuid)
  to service_role;

create or replace function enrollment_option_usage_count(p_option_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  option_program text;
  usage_count bigint;
begin
  select option_set.program into option_program
  from enrollment_options option_row
  join enrollment_option_sets option_set on option_set.id = option_row.set_id
  where option_row.id = p_option_id
    and option_row.archived_at is null;
  if not found then
    raise exception 'CONFIG_OPTION_NOT_FOUND';
  end if;

  select count(*)::bigint into usage_count
  from enrollment_records record_row
  where record_row.archived_at is null
    and record_row.program = option_program
    and (
      record_row.stage_id = p_option_id
      or p_option_id = any (record_row.carrier_ids)
      or record_row.platform_id = p_option_id
      or record_row.consent_id = p_option_id
      or record_row.payment_status_id = p_option_id
      or record_row.aca_status_id = p_option_id
    );
  return usage_count;
end;
$$;

revoke all on function enrollment_option_usage_count(uuid)
  from public, anon, authenticated;
grant execute on function enrollment_option_usage_count(uuid)
  to service_role;

alter table enrollment_records
  drop constraint if exists enrollment_records_stage_entered_source_check;
alter table enrollment_records
  add constraint enrollment_records_stage_entered_source_check
  check (
    stage_entered_source is null
    or stage_entered_source in ('live', 'history_backfill', 'record_created')
  );
alter table enrollment_records
  drop constraint if exists enrollment_records_stage_entered_pair_check;
alter table enrollment_records
  add constraint enrollment_records_stage_entered_pair_check
  check ((stage_entered_at is null) = (stage_entered_source is null));

-- Scope list queries use exact lowercase email matching. Normalize existing data
-- once; all future mutation RPCs apply the same normalization.
update enrollment_records
set agent_email = nullif(lower(btrim(agent_email)), '')
where agent_email is distinct from nullif(lower(btrim(agent_email)), '');
update enrollment_records
set caller_email = nullif(lower(btrim(caller_email)), '')
where caller_email is distinct from nullif(lower(btrim(caller_email)), '');
update enrollment_records
set responsible_enroll_email = nullif(lower(btrim(responsible_enroll_email)), '')
where responsible_enroll_email is distinct from nullif(lower(btrim(responsible_enroll_email)), '');

create index if not exists enrollment_records_stage_idx
  on enrollment_records (stage_id, archived_at, updated_at desc);
create index if not exists enrollment_records_due_idx
  on enrollment_records (due_date, archived_at, closed_at);
create index if not exists enrollment_records_caller_idx
  on enrollment_records (caller_email, archived_at);
create index if not exists enrollment_records_responsible_idx
  on enrollment_records (responsible_enroll_email, archived_at);
create index if not exists enrollment_records_updated_idx
  on enrollment_records (archived_at, updated_at desc);

create or replace function enrollment_option_usage_counts()
returns table (
  option_id uuid,
  usage_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select option_id, count(*)::bigint as usage_count
  from (
    select stage_id as option_id from enrollment_records where archived_at is null
    union all
    select unnest(carrier_ids) from enrollment_records where archived_at is null
    union all
    select platform_id from enrollment_records where archived_at is null
    union all
    select consent_id from enrollment_records where archived_at is null
    union all
    select payment_status_id from enrollment_records where archived_at is null
    union all
    select aca_status_id from enrollment_records where archived_at is null
  ) as option_references
  where option_id is not null
  group by option_id;
$$;
revoke all on function enrollment_option_usage_counts() from public, anon, authenticated;
grant execute on function enrollment_option_usage_counts() to service_role;

-- The global SECURITY DEFINER ACL sweep used to live here. It was moved to the
-- very end of this file: a pg_proc scan only protects the routines that already
-- exist when it runs, so every function defined below this point kept the
-- default PUBLIC EXECUTE grant on a first apply. See the sweep and its
-- fail-closed assertion at the end of the file.

-- Program split for records: backfill existing rows as ACA, scope list queries.
alter table enrollment_records
  add column if not exists program text not null default 'aca';
alter table enrollment_records
  add column if not exists description text;
alter table enrollment_records
  add column if not exists custom_values jsonb not null default '{}'::jsonb;
create index if not exists enrollment_records_custom_values_active_gin_idx
  on enrollment_records using gin (custom_values jsonb_path_ops)
  where archived_at is null;
alter table enrollment_records
  add column if not exists agent_email text;
create index if not exists enrollment_records_agent_idx
  on enrollment_records (agent_email, archived_at);
alter table enrollment_records
  drop constraint if exists enrollment_records_program_check;
alter table enrollment_records
  add constraint enrollment_records_program_check
  check (program in ('aca', 'medicare', 'medicaid', 'other_service'));
update enrollment_records
  set
    caller_email = null,
    pcp_2026 = null,
    platform_id = null,
    consent_id = null,
    payment_status_id = null,
    aca_status_id = null
  where program = 'medicare'
    and (
      caller_email is not null or
      pcp_2026 is not null or
      platform_id is not null or
      consent_id is not null or
      payment_status_id is not null or
      aca_status_id is not null
    );
-- Medicaid cũng không có Carrier/Platform/Consent/Payment/AC/PCP/Caller.
alter table enrollment_records
  drop constraint if exists enrollment_records_medicaid_fields_check;
alter table enrollment_records
  add constraint enrollment_records_medicaid_fields_check
  check (
    program <> 'medicaid' or (
      caller_email is null and
      carrier_id is null and
      pcp_2025 is null and
      pcp_2026 is null and
      platform_id is null and
      consent_id is null and
      payment_status_id is null and
      aca_status_id is null
    )
  );
-- Other Service (2026-10-21) = ACA without the Marketplace-only fields; it
-- keeps Caller.
alter table enrollment_records
  drop constraint if exists enrollment_records_other_service_fields_check;
alter table enrollment_records
  add constraint enrollment_records_other_service_fields_check
  check (
    program <> 'other_service' or (
      carrier_id is null and
      pcp_2025 is null and
      pcp_2026 is null and
      platform_id is null and
      consent_id is null and
      payment_status_id is null and
      aca_status_id is null
    )
  );

alter table enrollment_records
  drop constraint if exists enrollment_records_medicare_fields_check;
alter table enrollment_records
  add constraint enrollment_records_medicare_fields_check
  check (
    program <> 'medicare' or (
      caller_email is null and
      pcp_2026 is null and
      platform_id is null and
      consent_id is null and
      payment_status_id is null and
      aca_status_id is null
    )
  );
create index if not exists enrollment_records_program_updated_idx
  on enrollment_records (program, archived_at, updated_at desc);

-- Carrier nhiều hãng (2026-09-29-enrollment-multi-carrier.sql). `carrier_ids`
-- là nguồn sự thật; trigger giữ `carrier_id` = carrier_ids[1] để khoá ngoại,
-- ràng buộc Medicaid và mọi đường ghi một hãng kiểu cũ vẫn đúng. Bản TS của
-- luật: src/lib/enrollment/carriers.ts.
alter table enrollment_records
  add column if not exists carrier_ids uuid[] not null default '{}'::uuid[];
update enrollment_records
set carrier_ids = array[carrier_id]
where carrier_id is not null
  and cardinality(carrier_ids) = 0;
create index if not exists enrollment_records_carrier_ids_idx
  on enrollment_records using gin (carrier_ids);

create or replace function enrollment_sync_carrier_ids()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  requested uuid[];
  previous uuid[];
begin
  if tg_op = 'UPDATE' and new.carrier_ids is distinct from old.carrier_ids then
    -- Ghi mảng: mảng là nguồn sự thật, kể cả mảng rỗng (= bỏ hết hãng).
    requested := coalesce(new.carrier_ids, '{}'::uuid[]);
  elsif tg_op = 'UPDATE' and new.carrier_id is distinct from old.carrier_id then
    -- Đường ghi một hãng kiểu cũ: chọn hãng mới là bỏ danh sách cũ.
    requested := case when new.carrier_id is null then '{}'::uuid[]
                      else array[new.carrier_id] end;
  elsif tg_op = 'INSERT' and cardinality(coalesce(new.carrier_ids, '{}'::uuid[])) = 0 then
    requested := case when new.carrier_id is null then '{}'::uuid[]
                      else array[new.carrier_id] end;
  else
    requested := coalesce(new.carrier_ids, '{}'::uuid[]);
  end if;

  -- Bỏ null, bỏ trùng, giữ thứ tự chọn.
  requested := array(
    select item.id
    from unnest(requested) with ordinality as item(id, ord)
    where item.id is not null
    group by item.id
    order by min(item.ord)
  );

  -- Chỉ kiểm hãng MỚI thêm vào: hồ sơ đang giữ một hãng (kể cả đã archive)
  -- vẫn sửa được các trường khác.
  previous := case when tg_op = 'UPDATE'
                   then coalesce(old.carrier_ids, '{}'::uuid[])
                   else '{}'::uuid[] end;
  if exists (
    select 1
    from unnest(requested) as item(id)
    where not (item.id = any (previous))
      and not exists (
        select 1
        from enrollment_options option_row
        join enrollment_option_sets option_set on option_set.id = option_row.set_id
        where option_row.id = item.id
          and option_set.key = 'carrier'
          and option_set.program = new.program
      )
  ) then
    raise exception 'ENROLLMENT_CARRIER_INVALID';
  end if;

  new.carrier_ids := requested;
  new.carrier_id := requested[1];
  return new;
end;
$$;

drop trigger if exists enrollment_sync_carrier_ids_trg on enrollment_records;
create trigger enrollment_sync_carrier_ids_trg
  before insert or update of carrier_ids, carrier_id on enrollment_records
  for each row execute function enrollment_sync_carrier_ids();

alter table enrollment_records
  drop constraint if exists enrollment_records_carrier_ids_sync_check;
alter table enrollment_records
  add constraint enrollment_records_carrier_ids_sync_check check (
    carrier_id is not distinct from carrier_ids[1]
  );

-- One row represents one visit to a stage. Ownership changes do not split a visit;
-- agent_email is the owner snapshot when that visit begins. Terminal transitions
-- use kind = entry_marker so the zero-duration marker is never mistaken
-- for a dwell sample.
create table if not exists enrollment_stage_cycles (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references enrollment_records(id) on delete cascade,
  stage_id uuid not null references enrollment_options(id) on delete restrict,
  from_stage_id uuid references enrollment_options(id) on delete restrict,
  to_stage_id uuid references enrollment_options(id) on delete restrict,
  agent_email text,
  program text not null default 'aca' check (program in ('aca', 'medicare', 'medicaid', 'other_service')),
  kind text not null default 'dwell'
    check (kind in ('dwell', 'entry_marker')),
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_seconds integer,
  started_by_email text,
  ended_by_email text,
  source text not null default 'live'
    check (source in ('live', 'backfill')),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at),
  check (duration_seconds is null or duration_seconds >= 0),
  check (
    (ended_at is null and duration_seconds is null)
    or (ended_at is not null and duration_seconds is not null)
  ),
  check (kind <> 'entry_marker' or (ended_at is not null and duration_seconds = 0))
);

-- Per-person speed attribution, added after the table shipped. The trigger and
-- the atomic RPCs below both write these, so a database built without them
-- fails at the first stage transition.
alter table enrollment_stage_cycles
  add column if not exists responsible_start_email text;
alter table enrollment_stage_cycles
  add column if not exists responsible_end_email text;

create unique index if not exists enrollment_stage_cycles_open_idx
  on enrollment_stage_cycles (record_id)
  where ended_at is null;
create index if not exists enrollment_stage_cycles_record_idx
  on enrollment_stage_cycles (record_id, started_at desc);
create or replace function enrollment_sync_cycle_responsibility()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.responsible_start_email is null then
    select responsible_enroll_email into new.responsible_start_email
    from enrollment_records where id = new.record_id;
  end if;
  if new.ended_at is not null and new.responsible_end_email is null then
    select responsible_enroll_email into new.responsible_end_email
    from enrollment_records where id = new.record_id;
  end if;
  return new;
end;
$$;
drop trigger if exists enrollment_stage_cycles_responsibility on enrollment_stage_cycles;
create trigger enrollment_stage_cycles_responsibility
before insert or update on enrollment_stage_cycles
for each row execute function enrollment_sync_cycle_responsibility();
create index if not exists enrollment_stage_cycles_dwell_idx
  on enrollment_stage_cycles (record_id, ended_at desc)
  where kind = 'dwell' and source = 'live';
-- Backs the per-person stage-timing query, which only counts a visit whose
-- owner did not change mid-visit. Shipped in
-- rollouts/2026-08-13-aca-person-stage-timing.sql but never mirrored here, so
-- a rebuild from this file alone silently lost it. Added 2026-08-16.
create index if not exists enrollment_stage_cycles_attributed_idx
  on enrollment_stage_cycles (stage_id, responsible_start_email, ended_at desc)
  where kind = 'dwell' and source = 'live' and ended_at is not null
    and responsible_start_email is not null
    and responsible_start_email = responsible_end_email;
create index if not exists enrollment_records_stage_entered_idx
  on enrollment_records (program, stage_id, stage_entered_at)
  where archived_at is null and closed_at is null;
alter table enrollment_records add column if not exists last_work_activity_at timestamptz;
alter table enrollment_records add column if not exists responsible_assigned_at timestamptz;
create index if not exists enrollment_records_aca_overview_created_idx
  on enrollment_records (program, created_at, archived_at);

create or replace function enrollment_sync_overview_timestamps()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(lower(new.updated_by_email), '') <> 'system' then
      new.last_work_activity_at := coalesce(new.last_work_activity_at, new.updated_at);
    end if;
    if new.responsible_enroll_email is not null then
      new.responsible_assigned_at := coalesce(new.responsible_assigned_at, new.created_at);
    end if;
  else
    -- Independent branches, deliberately NOT elsif. Assigning a record IS real
    -- work; chaining them meant a handover updated the assignment clock and
    -- then skipped the activity clock, so a record passed between people looked
    -- progressively more neglected the more attention it actually received.
    if new.responsible_enroll_email is distinct from old.responsible_enroll_email then
      new.responsible_assigned_at := new.updated_at;
    end if;
    -- System cron writes updated_by_email = 'system' and is excluded from the
    -- user-work clock. Comments and attachments bump updated_at through their
    -- atomic mutation/touch helpers just like field edits.
    if new.updated_at is distinct from old.updated_at
      and coalesce(lower(new.updated_by_email), '') <> 'system' then
      new.last_work_activity_at := new.updated_at;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists enrollment_records_overview_timestamps on enrollment_records;
create trigger enrollment_records_overview_timestamps
before insert or update on enrollment_records
for each row execute function enrollment_sync_overview_timestamps();

-- ACA overview configuration. Keyed per program so an ACA toggle cannot
-- silently govern another program, unlike the CS queue table.
create table if not exists enrollment_queue_members (
  email text not null,
  program text not null default 'aca' check (program in ('aca', 'medicare', 'medicaid', 'other_service')),
  enabled boolean not null default true,
  updated_by_email text not null,
  updated_at timestamptz not null default now(),
  primary key (email, program)
);

create table if not exists enrollment_overview_settings (
  id boolean primary key default true check (id),
  threshold_days integer not null default 3 check (threshold_days in (1,3,7,10)),
  updated_by_email text not null,
  updated_at timestamptz not null default now()
);

insert into enrollment_overview_settings (id, threshold_days, updated_by_email)
values (true, 3, 'system')
on conflict (id) do nothing;

-- RLS for both is enabled through the `protected_tables` loop at the end of this
-- file, which is the canonical registry. They must stay in that list: the anon
-- key ships to the browser, so an unprotected table here would let any visitor
-- read it, add themselves to the assignment queue, or rewrite the dashboard
-- threshold. No policies are needed — the service role bypasses RLS and
-- everyone else is denied.

-- Enrollment stage-time mutation commands. These are intentionally RPCs rather
-- than triggers: the route supplies one timestamp, locks the parent row, and
-- commits record/cycle/history/activity changes together.
create or replace function enrollment_norm_email(p_email text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(lower(btrim(coalesce(p_email, ''))), '');
$$;

create or replace function enrollment_close_open_cycle_internal(
  p_record_id uuid,
  p_actor_email text,
  p_moment timestamptz,
  p_to_stage_id uuid,
  p_responsible_end_email text default null
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  open_cycle record;
  close_at timestamptz;
begin
  select id, started_at into open_cycle
  from enrollment_stage_cycles
  where record_id = p_record_id and ended_at is null
  order by started_at desc
  limit 1
  for update;

  if not found then
    return 0;
  end if;

  close_at := greatest(p_moment, open_cycle.started_at);
  update enrollment_stage_cycles
  set ended_at = close_at,
      duration_seconds = greatest(
        0,
        round(extract(epoch from (close_at - open_cycle.started_at)))::integer
      ),
      ended_by_email = enrollment_norm_email(p_actor_email),
      to_stage_id = p_to_stage_id,
      responsible_end_email = enrollment_norm_email(p_responsible_end_email)
  where id = open_cycle.id;

  return 1;
end;
$$;
revoke execute on function enrollment_close_open_cycle_internal(uuid, text, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function enrollment_close_open_cycle_internal(uuid, text, timestamptz, uuid, text) to service_role;

create or replace function enrollment_write_activity_internal(
  p_record_id uuid,
  p_actor_email text,
  p_activity jsonb,
  p_moment timestamptz
)
returns void
language plpgsql
set search_path = public
as $$
declare
  activity_entry jsonb;
begin
  if p_activity is null then
    return;
  end if;
  if jsonb_typeof(p_activity) <> 'array' then
    raise exception 'ENROLLMENT_ACTIVITY_INVALID: expected array, got %',
      jsonb_typeof(p_activity);
  end if;
  for activity_entry in select value from jsonb_array_elements(p_activity) loop
    if coalesce(btrim(activity_entry->>'type'), '') = '' then
      raise exception 'ENROLLMENT_ACTIVITY_INVALID: entry without type';
    end if;
  end loop;
  for activity_entry in select value from jsonb_array_elements(p_activity) loop
    insert into enrollment_activity (record_id, actor_email, type, meta, created_at)
    values (
      p_record_id,
      enrollment_norm_email(p_actor_email),
      activity_entry->>'type',
      case when activity_entry->'meta' = 'null'::jsonb then null
           else activity_entry->'meta' end,
      p_moment
    );
  end loop;
end;
$$;
revoke execute on function enrollment_write_activity_internal(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function enrollment_write_activity_internal(uuid, text, jsonb, timestamptz) to service_role;

create or replace function patch_enrollment_atomic(
  p_record_id uuid,
  p_expected_updated_at timestamptz,
  p_patch jsonb,
  p_actor_email text,
  p_activity jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_record enrollment_records%rowtype;
  next_record enrollment_records%rowtype;
  unknown_keys text[];
  actor text;
  v_now timestamptz;
  next_stage_id uuid;
  next_closed_at timestamptz;
  next_archived_at timestamptz;
  next_agent text;
  next_responsible text;
  was_inactive boolean;
  now_inactive boolean;
  stage_changed boolean;
  became_active boolean;
  became_inactive boolean;
  next_stage_entered_at timestamptz;
  next_stage_entered_source text;
begin
  actor := enrollment_norm_email(p_actor_email);
  if actor is null then
    raise exception 'ENROLLMENT_ACTOR_REQUIRED';
  end if;

  select array_agg(k) into unknown_keys
  from jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) as k
  where k <> all (array[
    'client_name','description','fub_link','due_date',
    'stage_id','carrier_id','carrier_ids','platform_id','consent_id',
    'payment_status_id','aca_status_id','pcp_2025','pcp_2026',
    'agent_email','caller_email','responsible_enroll_email',
    'qc_checked_by_email','qc_checked_at','qc_stale_notified_at',
    'due_soon_notified_at','overdue_notified_at','overdue_reminded_at',
    'closed_at','archived_at','custom_values'
  ]);
  if unknown_keys is not null then
    raise exception 'ENROLLMENT_UNKNOWN_FIELD: %', array_to_string(unknown_keys, ',');
  end if;
  if p_activity is not null and jsonb_typeof(p_activity) <> 'array' then
    raise exception 'ENROLLMENT_ACTIVITY_INVALID: expected array, got %',
      jsonb_typeof(p_activity);
  end if;

  select * into target_record
  from enrollment_records
  where id = p_record_id
  for update;
  if not found then
    raise exception 'ENROLLMENT_NOT_FOUND';
  end if;
  if p_expected_updated_at is null or target_record.updated_at <> p_expected_updated_at then
    raise exception 'ENROLLMENT_CONFLICT';
  end if;

  v_now := greatest(p_now, target_record.updated_at + interval '1 microsecond');
  next_stage_id := case when p_patch ? 'stage_id'
    then (p_patch->>'stage_id')::uuid else target_record.stage_id end;
  next_closed_at := case when p_patch ? 'closed_at'
    then (p_patch->>'closed_at')::timestamptz else target_record.closed_at end;
  next_archived_at := case when p_patch ? 'archived_at'
    then (p_patch->>'archived_at')::timestamptz else target_record.archived_at end;
  next_agent := case when p_patch ? 'agent_email'
    then enrollment_norm_email(p_patch->>'agent_email') else target_record.agent_email end;
  next_responsible := case when p_patch ? 'responsible_enroll_email'
    then enrollment_norm_email(p_patch->>'responsible_enroll_email') else target_record.responsible_enroll_email end;

  was_inactive := target_record.closed_at is not null or target_record.archived_at is not null;
  now_inactive := next_closed_at is not null or next_archived_at is not null;
  stage_changed := next_stage_id is distinct from target_record.stage_id;
  became_active := was_inactive and not now_inactive;
  became_inactive := now_inactive and not was_inactive;

  next_stage_entered_at := case
    when next_stage_id is null then null
    when stage_changed or became_active then v_now
    else target_record.stage_entered_at end;
  next_stage_entered_source := case
    when next_stage_id is null then null
    when stage_changed or became_active then 'live'
    else target_record.stage_entered_source end;

  update enrollment_records set
    client_name = case when p_patch ? 'client_name' then p_patch->>'client_name' else client_name end,
    description = case when p_patch ? 'description' then p_patch->>'description' else description end,
    fub_link = case when p_patch ? 'fub_link' then p_patch->>'fub_link' else fub_link end,
    due_date = case when p_patch ? 'due_date' then (p_patch->>'due_date')::date else due_date end,
    stage_id = next_stage_id,
    carrier_id = case when p_patch ? 'carrier_id' then (p_patch->>'carrier_id')::uuid else carrier_id end,
    carrier_ids = case when p_patch ? 'carrier_ids'
      then array(select item.value::uuid from jsonb_array_elements_text(coalesce(nullif(p_patch->'carrier_ids', 'null'::jsonb), '[]'::jsonb)) with ordinality as item(value, ord) order by item.ord)
      else carrier_ids end,
    platform_id = case when p_patch ? 'platform_id' then (p_patch->>'platform_id')::uuid else platform_id end,
    consent_id = case when p_patch ? 'consent_id' then (p_patch->>'consent_id')::uuid else consent_id end,
    payment_status_id = case when p_patch ? 'payment_status_id' then (p_patch->>'payment_status_id')::uuid else payment_status_id end,
    aca_status_id = case when p_patch ? 'aca_status_id' then (p_patch->>'aca_status_id')::uuid else aca_status_id end,
    pcp_2025 = case when p_patch ? 'pcp_2025' then p_patch->>'pcp_2025' else pcp_2025 end,
    pcp_2026 = case when p_patch ? 'pcp_2026' then p_patch->>'pcp_2026' else pcp_2026 end,
    agent_email = next_agent,
    caller_email = case when p_patch ? 'caller_email' then enrollment_norm_email(p_patch->>'caller_email') else caller_email end,
    responsible_enroll_email = next_responsible,
    qc_checked_by_email = case when p_patch ? 'qc_checked_by_email' then enrollment_norm_email(p_patch->>'qc_checked_by_email') else qc_checked_by_email end,
    qc_checked_at = case when p_patch ? 'qc_checked_at' then (p_patch->>'qc_checked_at')::timestamptz else qc_checked_at end,
    qc_stale_notified_at = case when p_patch ? 'qc_stale_notified_at' then (p_patch->>'qc_stale_notified_at')::timestamptz else qc_stale_notified_at end,
    due_soon_notified_at = case when p_patch ? 'due_soon_notified_at' then (p_patch->>'due_soon_notified_at')::timestamptz else due_soon_notified_at end,
    overdue_notified_at = case when p_patch ? 'overdue_notified_at' then (p_patch->>'overdue_notified_at')::timestamptz else overdue_notified_at end,
    overdue_reminded_at = case when p_patch ? 'overdue_reminded_at' then (p_patch->>'overdue_reminded_at')::timestamptz else overdue_reminded_at end,
    closed_at = next_closed_at,
    archived_at = next_archived_at,
    custom_values = case when p_patch ? 'custom_values' then p_patch->'custom_values' else custom_values end,
    stage_entered_at = next_stage_entered_at,
    stage_entered_source = next_stage_entered_source,
    last_activity_at = greatest(coalesce(last_activity_at, v_now), v_now),
    last_activity_by_email = case
      when last_activity_at is null or v_now >= last_activity_at then actor
      else last_activity_by_email end,
    last_work_activity_at = case
      when actor <> 'system' and exists (
        select 1 from jsonb_array_elements(coalesce(p_activity, '[]'::jsonb)) item
        where coalesce(item->>'type', '') not in ('comment_added','mentioned','attachment_added')
      ) then v_now
      else last_work_activity_at end,
    responsible_assigned_at = case
      when next_responsible is distinct from target_record.responsible_enroll_email then v_now
      else responsible_assigned_at end,
    updated_by_email = actor,
    updated_at = v_now
  where id = p_record_id and updated_at = p_expected_updated_at
  returning * into next_record;
  if not found then
    raise exception 'ENROLLMENT_CONFLICT';
  end if;

  if stage_changed or became_active or became_inactive then
    perform enrollment_close_open_cycle_internal(p_record_id, actor, v_now, next_record.stage_id, target_record.responsible_enroll_email);
    if next_record.stage_id is not null then
      if not now_inactive then
        insert into enrollment_stage_cycles (
          record_id, stage_id, from_stage_id, agent_email, program,
          kind, started_at, started_by_email, responsible_start_email, source
        ) values (
          p_record_id, next_record.stage_id,
          case when stage_changed then target_record.stage_id else null end,
          next_record.agent_email, next_record.program,
          'dwell', v_now, actor, next_record.responsible_enroll_email, 'live'
        );
      elsif stage_changed then
        insert into enrollment_stage_cycles (
          record_id, stage_id, from_stage_id, agent_email, program,
          kind, started_at, ended_at, duration_seconds,
          started_by_email, ended_by_email, responsible_start_email, responsible_end_email, source
        ) values (
          p_record_id, next_record.stage_id, target_record.stage_id,
          next_record.agent_email, next_record.program,
          'entry_marker', v_now, v_now, 0, actor, actor,
          next_record.responsible_enroll_email, next_record.responsible_enroll_email, 'live'
        );
      end if;
    end if;
  end if;

  if stage_changed then
    insert into enrollment_stage_history (
      record_id, from_option_id, to_option_id, changed_by_email, changed_at
    ) values (p_record_id, target_record.stage_id, next_record.stage_id, actor, v_now);
  end if;
  perform enrollment_write_activity_internal(p_record_id, actor, p_activity, v_now);
  return to_jsonb(next_record);
end;
$$;

create or replace function create_enrollment_atomic(
  p_record jsonb,
  p_actor_email text,
  p_activity jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  new_record enrollment_records%rowtype;
  unknown_keys text[];
  actor text;
  is_inactive boolean;
begin
  actor := enrollment_norm_email(p_actor_email);
  if actor is null then raise exception 'ENROLLMENT_ACTOR_REQUIRED'; end if;
  select array_agg(k) into unknown_keys
  from jsonb_object_keys(coalesce(p_record, '{}'::jsonb)) as k
  where k <> all (array[
    'program','client_name','description','fub_link','due_date',
    'stage_id','carrier_id','carrier_ids','platform_id','consent_id',
    'payment_status_id','aca_status_id','pcp_2025','pcp_2026',
    'agent_email','caller_email','responsible_enroll_email',
    'qc_checked_by_email','qc_checked_at','closed_at','custom_values'
  ]);
  if unknown_keys is not null then
    raise exception 'ENROLLMENT_UNKNOWN_FIELD: %', array_to_string(unknown_keys, ',');
  end if;
  if p_activity is not null and jsonb_typeof(p_activity) <> 'array' then
    raise exception 'ENROLLMENT_ACTIVITY_INVALID: expected array, got %', jsonb_typeof(p_activity);
  end if;
  is_inactive := (p_record->>'closed_at') is not null;

  insert into enrollment_records (
    program, client_name, description, fub_link, due_date,
    stage_id, carrier_id, carrier_ids, platform_id, consent_id, payment_status_id, aca_status_id,
    pcp_2025, pcp_2026, agent_email, caller_email, responsible_enroll_email,
    qc_checked_by_email, qc_checked_at, closed_at, custom_values,
    created_by_email, created_at, updated_by_email, updated_at,
    stage_entered_at, stage_entered_source, last_activity_at, last_activity_by_email,
    last_work_activity_at, responsible_assigned_at
  ) values (
    coalesce(p_record->>'program', 'aca'), p_record->>'client_name', p_record->>'description',
    p_record->>'fub_link', (p_record->>'due_date')::date,
    (p_record->>'stage_id')::uuid, (p_record->>'carrier_id')::uuid,
    array(select item.value::uuid from jsonb_array_elements_text(coalesce(nullif(p_record->'carrier_ids', 'null'::jsonb), '[]'::jsonb)) with ordinality as item(value, ord) order by item.ord),
    (p_record->>'platform_id')::uuid, (p_record->>'consent_id')::uuid,
    (p_record->>'payment_status_id')::uuid, (p_record->>'aca_status_id')::uuid,
    p_record->>'pcp_2025', p_record->>'pcp_2026',
    enrollment_norm_email(p_record->>'agent_email'), enrollment_norm_email(p_record->>'caller_email'),
    enrollment_norm_email(p_record->>'responsible_enroll_email'),
    enrollment_norm_email(p_record->>'qc_checked_by_email'), (p_record->>'qc_checked_at')::timestamptz,
    (p_record->>'closed_at')::timestamptz, coalesce(p_record->'custom_values', '{}'::jsonb),
    actor, p_now, actor, p_now,
    case when (p_record->>'stage_id') is null then null else p_now end,
    case when (p_record->>'stage_id') is null then null else 'live' end,
    p_now, actor,
    case when actor <> 'system' then p_now else null end,
    case when (p_record ? 'responsible_enroll_email') and (p_record->>'responsible_enroll_email') is not null then p_now else null end
  ) returning * into new_record;

  if new_record.stage_id is not null then
    if is_inactive then
      insert into enrollment_stage_cycles (
        record_id, stage_id, agent_email, program, kind,
        started_at, ended_at, duration_seconds, started_by_email, ended_by_email,
        responsible_start_email, responsible_end_email, source
      ) values (new_record.id, new_record.stage_id, new_record.agent_email, new_record.program,
                'entry_marker', p_now, p_now, 0, actor, actor,
                new_record.responsible_enroll_email, new_record.responsible_enroll_email, 'live');
    else
      insert into enrollment_stage_cycles (
        record_id, stage_id, agent_email, program, kind, started_at, started_by_email,
        responsible_start_email, source
      ) values (new_record.id, new_record.stage_id, new_record.agent_email, new_record.program,
                'dwell', p_now, actor, new_record.responsible_enroll_email, 'live');
    end if;
    insert into enrollment_stage_history (
      record_id, from_option_id, to_option_id, changed_by_email, changed_at
    ) values (new_record.id, null, new_record.stage_id, actor, p_now);
  end if;
  perform enrollment_write_activity_internal(new_record.id, actor, p_activity, p_now);
  return to_jsonb(new_record);
end;
$$;

create or replace function archive_enrollment_atomic(
  p_record_id uuid,
  p_actor_email text,
  p_activity jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_record enrollment_records%rowtype;
  next_record enrollment_records%rowtype;
  actor text;
  v_now timestamptz;
begin
  actor := enrollment_norm_email(p_actor_email);
  if actor is null then raise exception 'ENROLLMENT_ACTOR_REQUIRED'; end if;
  if p_activity is not null and jsonb_typeof(p_activity) <> 'array' then
    raise exception 'ENROLLMENT_ACTIVITY_INVALID: expected array, got %', jsonb_typeof(p_activity);
  end if;
  select * into target_record from enrollment_records where id = p_record_id for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  if target_record.archived_at is not null then return to_jsonb(target_record); end if;
  v_now := greatest(p_now, target_record.updated_at + interval '1 microsecond');
  update enrollment_records set
    archived_at = v_now,
    updated_at = v_now,
    updated_by_email = actor,
    last_work_activity_at = case when actor <> 'system' then v_now else last_work_activity_at end,
    last_activity_at = greatest(coalesce(last_activity_at, v_now), v_now),
    last_activity_by_email = case when last_activity_at is null or v_now >= last_activity_at then actor else last_activity_by_email end
  where id = p_record_id
  returning * into next_record;
  perform enrollment_close_open_cycle_internal(p_record_id, actor, v_now, null, target_record.responsible_enroll_email);
  perform enrollment_write_activity_internal(p_record_id, actor, p_activity, v_now);
  return to_jsonb(next_record);
end;
$$;

-- CAS-protected archive variant used by the browser. Keep the legacy overload
-- above for existing maintenance scripts, but never let a stale drawer archive
-- a record that changed in another tab.
create or replace function archive_enrollment_atomic(
  p_record_id uuid,
  p_actor_email text,
  p_expected_updated_at timestamptz,
  p_activity jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_record enrollment_records%rowtype;
  next_record enrollment_records%rowtype;
  actor text;
  v_now timestamptz;
begin
  actor := enrollment_norm_email(p_actor_email);
  if actor is null then raise exception 'ENROLLMENT_ACTOR_REQUIRED'; end if;
  if p_expected_updated_at is null then raise exception 'ENROLLMENT_CONFLICT'; end if;
  if p_activity is not null and jsonb_typeof(p_activity) <> 'array' then
    raise exception 'ENROLLMENT_ACTIVITY_INVALID: expected array, got %', jsonb_typeof(p_activity);
  end if;

  select * into target_record
  from enrollment_records
  where id = p_record_id
  for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  if target_record.updated_at <> p_expected_updated_at then
    raise exception 'ENROLLMENT_CONFLICT';
  end if;
  if target_record.archived_at is not null then return to_jsonb(target_record); end if;

  v_now := greatest(p_now, target_record.updated_at + interval '1 microsecond');
  update enrollment_records set
    archived_at = v_now,
    updated_at = v_now,
    updated_by_email = actor,
    last_work_activity_at = case when actor <> 'system' then v_now else last_work_activity_at end,
    last_activity_at = greatest(coalesce(last_activity_at, v_now), v_now),
    last_activity_by_email = case when last_activity_at is null or v_now >= last_activity_at then actor else last_activity_by_email end
  where id = p_record_id and updated_at = p_expected_updated_at
  returning * into next_record;
  if not found then raise exception 'ENROLLMENT_CONFLICT'; end if;
  perform enrollment_close_open_cycle_internal(p_record_id, actor, v_now, null, target_record.responsible_enroll_email);
  perform enrollment_write_activity_internal(p_record_id, actor, p_activity, v_now);
  return to_jsonb(next_record);
end;
$$;

revoke all on function archive_enrollment_atomic(uuid, text, timestamptz, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function archive_enrollment_atomic(uuid, text, timestamptz, jsonb, timestamptz)
  to service_role;

create or replace function enrollment_touch_activity(
  p_record_id uuid,
  p_actor_email text,
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  actor text;
  v_updated_at timestamptz;
begin
  actor := enrollment_norm_email(p_actor_email);
  if actor is null or actor = 'system' then return; end if;
  select updated_at into v_updated_at
  from enrollment_records
  where id = p_record_id
  for update;
  if not found then return; end if;
  v_updated_at := greatest(clock_timestamp(), v_updated_at + interval '1 microsecond');
  update enrollment_records
  set updated_at = v_updated_at,
      updated_by_email = actor,
      last_activity_at = greatest(coalesce(last_activity_at, p_now), p_now),
      last_activity_by_email = case when last_activity_at is null or p_now >= last_activity_at then actor else last_activity_by_email end
  where id = p_record_id;
end;
$$;

alter table enrollment_records
add column if not exists qc_stale_notified_at timestamptz;

create index if not exists enrollment_records_qc_idx
  on enrollment_records (stage_id, closed_at, qc_checked_at, qc_stale_notified_at)
  where archived_at is null;

create table if not exists enrollment_stage_history (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references enrollment_records(id) on delete cascade,
  from_option_id uuid references enrollment_options(id) on delete set null,
  to_option_id uuid references enrollment_options(id) on delete set null,
  changed_by_email text not null,
  changed_at timestamptz not null default now()
);

create index if not exists enrollment_stage_history_record_idx
  on enrollment_stage_history (record_id, changed_at desc);

create table if not exists enrollment_comments (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references enrollment_records(id) on delete cascade,
  parent_id uuid references enrollment_comments(id) on delete cascade,
  author_email text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Shared comment composer idempotency key. Nullable keeps existing clients
-- valid while the Tasks and Enrollment UIs roll out together.
alter table enrollment_comments add column if not exists client_request_id uuid;

create unique index if not exists enrollment_comments_client_request_id_key
  on enrollment_comments (record_id, author_email, client_request_id)
  where client_request_id is not null;

create index if not exists enrollment_comments_record_idx
  on enrollment_comments (record_id, created_at);

-- Enrollment comment reactions mirror CS task reactions. They are kept in a
-- separate table so task and enrollment data cannot cross-contaminate while
-- sharing the same CommentThread UI.
create table if not exists enrollment_comment_reactions (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references enrollment_comments(id) on delete cascade,
  reactor_email text not null
    constraint enrollment_comment_reactions_reactor_email_normalized
    check (
      reactor_email <> ''
      and reactor_email = lower(btrim(reactor_email))
    ),
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (comment_id, reactor_email, emoji)
);

delete from enrollment_comment_reactions
where btrim(reactor_email) = '';

with ranked as (
  select
    id,
    row_number() over (
      partition by comment_id, lower(btrim(reactor_email)), emoji
      order by created_at, id
    ) as duplicate_number
  from enrollment_comment_reactions
)
delete from enrollment_comment_reactions as reaction
using ranked
where reaction.id = ranked.id
  and ranked.duplicate_number > 1;

update enrollment_comment_reactions
set reactor_email = lower(btrim(reactor_email))
where reactor_email <> lower(btrim(reactor_email));

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'enrollment_comment_reactions'::regclass
      and conname = 'enrollment_comment_reactions_reactor_email_normalized'
  ) then
    alter table enrollment_comment_reactions
      add constraint enrollment_comment_reactions_reactor_email_normalized
      check (
        reactor_email <> ''
        and reactor_email = lower(btrim(reactor_email))
      );
  end if;
end $$;

create or replace function set_enrollment_comment_reaction_atomic(
  p_comment_id uuid,
  p_record_id uuid,
  p_reactor_email text,
  p_emoji text,
  p_present boolean
) returns table (
  comment_id uuid,
  emoji text,
  reactor_email text,
  changed boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_comment_id uuid;
  v_deleted_at timestamptz;
  v_reactor_email text;
  v_changed boolean := false;
  v_row_count integer := 0;
begin
  v_reactor_email := lower(btrim(coalesce(p_reactor_email, '')));
  if v_reactor_email = '' then
    raise exception 'INVALID_REACTOR_EMAIL';
  end if;
  if coalesce(char_length(p_emoji), 0) < 1 or char_length(p_emoji) > 16 then
    raise exception 'INVALID_EMOJI';
  end if;

  select comment.id, comment.deleted_at
  into v_comment_id, v_deleted_at
  from enrollment_comments as comment
  where comment.id = p_comment_id
    and comment.record_id = p_record_id
  for update;
  if not found or v_deleted_at is not null then
    raise exception 'COMMENT_NOT_FOUND';
  end if;

  if not exists (
    select 1 from enrollment_records where id = p_record_id
  ) then
    raise exception 'ENROLLMENT_NOT_FOUND';
  end if;

  if p_present then
    insert into enrollment_comment_reactions (comment_id, reactor_email, emoji)
    values (p_comment_id, v_reactor_email, p_emoji)
    on conflict do nothing;
    get diagnostics v_row_count = row_count;
    v_changed := v_row_count > 0;
  else
    delete from enrollment_comment_reactions as reaction
    where reaction.comment_id = p_comment_id
      and reaction.reactor_email = v_reactor_email
      and reaction.emoji = p_emoji;
    get diagnostics v_row_count = row_count;
    v_changed := v_row_count > 0;
  end if;

  return query
  select reaction.comment_id, reaction.emoji, reaction.reactor_email, v_changed
  from enrollment_comment_reactions as reaction
  where reaction.comment_id = p_comment_id
  order by reaction.created_at, reaction.id;
end;
$$;

revoke all on function set_enrollment_comment_reaction_atomic(
  uuid, uuid, text, text, boolean
) from public, anon, authenticated;
grant execute on function set_enrollment_comment_reaction_atomic(
  uuid, uuid, text, text, boolean
) to service_role;

create or replace function enrollment_comment_reactions_for_record(
  p_record_id uuid
) returns table (
  comment_id uuid,
  emoji text,
  reactor_email text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select reaction.comment_id, reaction.emoji, reaction.reactor_email
  from enrollment_comment_reactions as reaction
  join enrollment_comments as comment
    on comment.id = reaction.comment_id
  where comment.record_id = p_record_id
    and comment.deleted_at is null
  order by reaction.created_at, reaction.id;
$$;

revoke all on function enrollment_comment_reactions_for_record(uuid)
  from public, anon, authenticated;
grant execute on function enrollment_comment_reactions_for_record(uuid)
  to service_role;

create or replace function create_enrollment_comment_idempotent(
  p_record_id uuid,
  p_author_email text,
  p_body text,
  p_parent_id uuid,
  p_client_request_id uuid
) returns table (comment jsonb, parent_updated_at timestamptz, was_created boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_comment enrollment_comments%rowtype;
  v_record enrollment_records%rowtype;
  v_now timestamptz;
begin
  select * into v_record
  from enrollment_records
  where id = p_record_id
  for update;
  if not found then
    raise exception 'ENROLLMENT_NOT_FOUND';
  end if;

  if p_client_request_id is not null then
    select * into v_comment
    from enrollment_comments
    where record_id = p_record_id
      and author_email = p_author_email
      and client_request_id = p_client_request_id;
    if found then
      comment := to_jsonb(v_comment);
      parent_updated_at := v_record.updated_at;
      was_created := false;
      return next;
      return;
    end if;
  end if;

  if p_parent_id is not null then
    perform 1
    from enrollment_comments
    where id = p_parent_id
      and record_id = p_record_id
      and parent_id is null
      and deleted_at is null;
    if not found then
      raise exception 'INVALID_PARENT';
    end if;
  end if;

  insert into enrollment_comments (
    record_id, parent_id, author_email, body, client_request_id
  ) values (
    p_record_id, p_parent_id, p_author_email, p_body, p_client_request_id
  ) returning * into v_comment;

  -- Comments participate in the same optimistic-concurrency stream as field
  -- edits. Touching only last_activity_at leaves PATCH requests carrying the
  -- previous updated_at token and creates a stale-write race immediately
  -- after a successful comment.
  v_now := greatest(clock_timestamp(), v_record.updated_at + interval '1 microsecond');
  update enrollment_records
  set updated_at = v_now,
      updated_by_email = p_author_email,
      last_activity_at = v_now,
      last_activity_by_email = p_author_email
  where id = p_record_id;

  comment := to_jsonb(v_comment);
  parent_updated_at := v_now;
  was_created := true;
  return next;
end;
$$;

revoke all on function create_enrollment_comment_idempotent(uuid, text, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function create_enrollment_comment_idempotent(uuid, text, text, uuid, uuid)
  to service_role;

create table if not exists enrollment_comment_edits (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references enrollment_comments(id) on delete cascade,
  previous_body text not null,
  edited_by text not null,
  edited_at timestamptz not null default now()
);

create index if not exists enrollment_comment_edits_comment_idx
  on enrollment_comment_edits (comment_id, edited_at desc);

create table if not exists enrollment_activity (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references enrollment_records(id) on delete cascade,
  actor_email text not null,
  type text not null check (
    type in (
      'created',
      'edited',
      'field_changed',
      'stage_changed',
      'people_changed',
      'comment_added',
      'attachment_added',
      'qc_needed',
      'qc_reviewed',
      'qc_review_cleared',
      'reopened',
      'archived',
      'due_soon',
      'went_overdue',
      'comment_edited',
      'comment_deleted'
    )
  ),
  meta jsonb,
  created_at timestamptz not null default now()
);

-- `create table if not exists` ở trên KHÔNG đụng tới bảng đã tồn tại, nên thêm
-- một giá trị vào danh sách trên cũng không sửa được constraint trên database
-- đang chạy. Đó đúng là cách `comment_edited` / `comment_deleted` lọt ra
-- production mà constraint vẫn là bản cũ, làm hỏng việc sửa/xoá bình luận. Khối
-- này khiến schema tự hội tụ, giống hệt `task_activity_type_check`.
do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'enrollment_activity_type_check'
      and conrelid = 'public.enrollment_activity'::regclass
  ) then
    alter table public.enrollment_activity
      drop constraint enrollment_activity_type_check;
  end if;

  alter table public.enrollment_activity
    add constraint enrollment_activity_type_check
    check (
      type in (
        'created',
        'edited',
        'field_changed',
        'stage_changed',
        'people_changed',
        'comment_added',
        'attachment_added',
        'qc_needed',
        'qc_reviewed',
        'qc_review_cleared',
        'reopened',
        'archived',
        'due_soon',
        'went_overdue',
        'comment_edited',
        'comment_deleted'
      )
    ) not valid;
end $$;

create index if not exists enrollment_activity_record_idx
  on enrollment_activity (record_id, created_at desc);

create or replace function edit_enrollment_comment_atomic(
  p_comment_id uuid,
  p_record_id uuid,
  p_actor_email text,
  p_body text,
  p_expected_updated_at timestamptz
) returns table (comment jsonb, parent_updated_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_record enrollment_records%rowtype;
  v_comment enrollment_comments%rowtype;
  v_now timestamptz;
begin
  select * into v_record from enrollment_records where id = p_record_id for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  select * into v_comment
  from enrollment_comments
  where id = p_comment_id and record_id = p_record_id
  for update;
  if not found then raise exception 'COMMENT_NOT_FOUND'; end if;
  if v_comment.author_email <> p_actor_email then raise exception 'FORBIDDEN'; end if;
  if v_comment.deleted_at is not null then raise exception 'COMMENT_DELETED'; end if;
  if p_expected_updated_at is not null and v_comment.updated_at <> p_expected_updated_at then
    raise exception 'COMMENT_CONFLICT';
  end if;

  if v_comment.body = p_body then
    comment := to_jsonb(v_comment);
    parent_updated_at := v_record.updated_at;
    return next;
    return;
  end if;

  insert into enrollment_comment_edits (comment_id, previous_body, edited_by)
  values (p_comment_id, v_comment.body, p_actor_email);
  v_now := greatest(clock_timestamp(), v_comment.updated_at + interval '1 microsecond');
  update enrollment_comments
  set body = p_body, updated_at = v_now
  where id = p_comment_id
  returning * into v_comment;
  insert into enrollment_activity (record_id, actor_email, type, meta)
  values (p_record_id, p_actor_email, 'comment_edited',
          jsonb_build_object('comment_id', p_comment_id));
  v_now := greatest(clock_timestamp(), v_record.updated_at + interval '1 microsecond');
  update enrollment_records
  set updated_at = v_now,
      updated_by_email = p_actor_email,
      last_activity_at = v_now,
      last_activity_by_email = p_actor_email
  where id = p_record_id;
  comment := to_jsonb(v_comment);
  parent_updated_at := v_now;
  return next;
end;
$$;

revoke all on function edit_enrollment_comment_atomic(uuid, uuid, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function edit_enrollment_comment_atomic(uuid, uuid, text, text, timestamptz)
  to service_role;

create or replace function delete_enrollment_comment_atomic(
  p_comment_id uuid,
  p_record_id uuid,
  p_actor_email text
) returns table (
  storage_paths text[],
  attachment_count integer,
  parent_updated_at timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_record enrollment_records%rowtype;
  v_comment enrollment_comments%rowtype;
  v_paths text[];
  v_now timestamptz;
  v_actor text;
begin
  v_actor := enrollment_norm_email(p_actor_email);
  select * into v_record from enrollment_records where id = p_record_id for update;
  if not found then raise exception 'ENROLLMENT_NOT_FOUND'; end if;
  select * into v_comment
  from enrollment_comments
  where id = p_comment_id and record_id = p_record_id
  for update;
  if not found then raise exception 'COMMENT_NOT_FOUND'; end if;
  if enrollment_norm_email(v_comment.author_email) <> v_actor then
    raise exception 'FORBIDDEN';
  end if;

  if v_comment.deleted_at is not null then
    storage_paths := '{}';
    attachment_count := 0;
    parent_updated_at := v_record.updated_at;
    return next;
    return;
  end if;

  select coalesce(array_agg(storage_path order by created_at), '{}')
  into v_paths
  from enrollment_attachments
  where comment_id = p_comment_id;

  v_now := greatest(clock_timestamp(), v_record.updated_at + interval '1 microsecond');
  update enrollment_comments
  set body = '', deleted_at = v_now, updated_at = v_now
  where id = p_comment_id;
  delete from enrollment_attachments where comment_id = p_comment_id;
  delete from enrollment_comment_reactions where comment_id = p_comment_id;
  insert into enrollment_activity (record_id, actor_email, type, meta)
  values (
    p_record_id,
    v_actor,
    'comment_deleted',
    jsonb_build_object(
      'comment_id', p_comment_id,
      'attachment_count', coalesce(array_length(v_paths, 1), 0)
    )
  );
  update enrollment_records
  set updated_at = v_now,
      updated_by_email = v_actor,
      last_activity_at = v_now,
      last_activity_by_email = v_actor
  where id = p_record_id;

  storage_paths := v_paths;
  attachment_count := coalesce(array_length(v_paths, 1), 0);
  parent_updated_at := v_now;
  return next;
end;
$$;

revoke all on function delete_enrollment_comment_atomic(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function delete_enrollment_comment_atomic(uuid, uuid, text)
  to service_role;

create table if not exists enrollment_attachments (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references enrollment_records(id) on delete cascade,
  comment_id uuid references enrollment_comments(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  mime_type text,
  size_bytes bigint,
  uploaded_by text not null,
  client_request_id uuid,
  created_at timestamptz not null default now()
);

alter table enrollment_attachments
add column if not exists client_request_id uuid;

create index if not exists enrollment_attachments_record_idx
  on enrollment_attachments (record_id, created_at);
create index if not exists enrollment_attachments_comment_idx
  on enrollment_attachments (comment_id);
create unique index if not exists enrollment_attachments_request_key
  on enrollment_attachments (record_id, uploaded_by, client_request_id)
  where client_request_id is not null;

create table if not exists enrollment_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_email text not null,
  record_id uuid not null references enrollment_records(id) on delete cascade,
  type text not null check (
    type in (
      'record_created',
      'assigned',
      'mentioned',
      'commented',
      'reacted',
      'due_soon',
      'overdue',
      'overdue_reminder',
      'qc_needed',
      'qc_stale',
      'reopened',
      'stage_changed',
      'qc_reviewed',
      'attachment_added'
    )
  ),
  actor_email text not null,
  comment_id uuid references enrollment_comments(id) on delete set null,
  detail text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists enrollment_notifications_recipient_idx
  on enrollment_notifications (recipient_email, is_read, created_at desc);

insert into enrollment_option_sets (program, key, label, is_stage)
values
  ('aca', 'stage', 'Stage', true),
  ('aca', 'carrier', 'Carrier', false),
  ('aca', 'platform', 'Platform', false),
  ('aca', 'consent', 'Consent', false),
  ('aca', 'payment_status', 'Payment Status', false),
  ('aca', 'aca_status', 'ACA Status', false),
  ('medicare', 'stage', 'Stage', true),
  ('medicare', 'carrier', 'Carrier', false)
on conflict (program, key) do update
set label = excluded.label,
    is_stage = excluded.is_stage,
    updated_at = now();

delete from enrollment_option_sets sets
where sets.program = 'medicare'
  and sets.key in ('platform', 'consent', 'payment_status', 'aca_status')
  and not exists (
    select 1
    from enrollment_options options
    where options.set_id = sets.id
  );

with option_seed(set_key, label, color, position, is_terminal, triggers_qc) as (
  values
    ('stage', '1-Need quote', '#6B778C', 10, false, false),
    ('stage', '2-Quoted', '#0C66E4', 20, false, false),
    ('stage', '3-Waiting for Confirmation', '#F5A524', 30, false, false),
    ('stage', '4-Need documents', '#FFAB00', 40, false, false),
    ('stage', '5-Ready to Enroll', '#36B37E', 50, false, false),
    ('stage', '6-Enrolled', '#00A3BF', 60, false, false),
    ('stage', '7-1st payment done', '#6554C0', 70, false, false),
    ('stage', '8-Need assign PCP', '#FF7452', 80, false, false),
    ('stage', '9-Need ID card', '#00875A', 90, false, false),
    ('stage', '10-ID card done', '#00875A', 100, true, true),
    ('stage', '11-ID card unavailable', '#FF7452', 110, true, true),
    ('stage', '12-Terminated', '#C9372C', 120, true, true),
    ('carrier', 'Oscar HMO', '#0C66E4', 10, false, false),
    ('carrier', 'Oscar EPO', '#0C66E4', 20, false, false),
    ('carrier', 'CHC 019', '#00875A', 30, false, false),
    ('carrier', 'CHC Select', '#00875A', 40, false, false),
    ('carrier', 'CHC Premier', '#00875A', 50, false, false),
    ('carrier', 'Ambetter EPO', '#FF7452', 60, false, false),
    ('carrier', 'Ambetter HMO', '#FF7452', 70, false, false),
    ('carrier', 'UHC', '#0052CC', 80, false, false),
    ('carrier', 'UHC Sanitas', '#0052CC', 90, false, false),
    ('carrier', 'BCBS Advantage', '#0747A6', 100, false, false),
    ('carrier', 'BCBS Myblue', '#0747A6', 110, false, false),
    ('carrier', 'BCBS', '#0747A6', 120, false, false),
    ('carrier', 'Kaiser', '#BF2600', 130, false, false),
    ('carrier', 'Christus', '#6554C0', 140, false, false),
    ('carrier', 'Molina', '#00A3BF', 150, false, false),
    ('carrier', 'Community First', '#36B37E', 160, false, false),
    ('carrier', 'Wellpoint', '#FFAB00', 170, false, false),
    ('carrier', 'Sentara', '#8F7EE7', 180, false, false),
    ('carrier', 'BSW', '#253858', 190, false, false),
    ('carrier', 'Providence', '#4C9AFF', 200, false, false),
    ('carrier', 'Other', '#97A0AF', 210, false, false),
    ('platform', 'MyMFG', '#0C66E4', 10, false, false),
    ('platform', 'HSP', '#00875A', 20, false, false),
    ('platform', 'Other', '#97A0AF', 30, false, false),
    ('consent', 'Yes', '#00875A', 10, false, false),
    ('consent', 'Not Yet', '#FFAB00', 20, false, false),
    ('payment_status', 'Auto pay', '#00875A', 10, false, false),
    ('payment_status', '$0', '#36B37E', 20, false, false),
    ('payment_status', 'Selfpay', '#FFAB00', 30, false, false),
    ('payment_status', 'Need make manually', '#FF7452', 40, false, false),
    ('payment_status', 'Need auto pay', '#FF7452', 50, false, false),
    ('aca_status', 'Need to create ACA account', '#FF7452', 10, false, false),
    ('aca_status', 'Created - Waiting for verify', '#FFAB00', 20, false, false),
    ('aca_status', 'Created - Need information to verify', '#F5A524', 30, false, false),
    ('aca_status', 'ACA account done', '#00875A', 40, false, false)
)
insert into enrollment_options (
  set_id, label, color, position, is_terminal, treat_as_terminal, triggers_qc
)
select sets.id, seed.label, seed.color, seed.position, seed.is_terminal,
       false,
       seed.triggers_qc
from option_seed seed
join enrollment_option_sets sets on sets.key = seed.set_key and sets.program = 'aca'
where not exists (
  select 1
  from enrollment_options existing
  where existing.set_id = sets.id
    and lower(existing.label) = lower(seed.label)
    and existing.archived_at is null
);

-- Medicare uses the same ordered enrollment workflow as ACA, with the
-- Medicare-specific combined "Enrolled-1stpayment done" step and no ACA-only
-- option sets. Existing databases receive the same setup through the
-- 2026-08-15 rollout migration below; this seed keeps fresh databases aligned.
with medicare_option_seed(set_key, label, color, position, is_terminal, triggers_qc) as (
  values
    ('stage', '1-Need quote', '#6B778C', 10, false, false),
    ('stage', '2-Quoted', '#0C66E4', 20, false, false),
    ('stage', '3-Waiting for Confirmation', '#F5A524', 30, false, false),
    ('stage', '4-Need documents', '#FFAB00', 40, false, false),
    ('stage', '5-Ready to Enroll', '#36B37E', 50, false, false),
    ('stage', '6-Enrolled-1stpayment done', '#6554C0', 60, false, false),
    ('stage', '7-Need assign PCP', '#FF7452', 70, false, false),
    ('stage', '8-Need ID card', '#00875A', 80, false, false),
    ('stage', '9-ID card done', '#00875A', 90, true, true),
    ('stage', '10-ID card unavailable', '#FF7452', 100, false, false),
    ('stage', '11-Terminated', '#C9372C', 110, true, false),
    ('carrier', 'Healthspring/Cigna', '#0C66E4', 10, false, false),
    ('carrier', 'Devoted', '#36B37E', 20, false, false),
    ('carrier', 'UHC', '#0052CC', 30, false, false),
    ('carrier', 'Humana', '#6554C0', 40, false, false)
)
insert into enrollment_options (
  set_id, label, color, position, is_terminal, treat_as_terminal, triggers_qc
)
select mset.id, seed.label, seed.color, seed.position, seed.is_terminal, false, seed.triggers_qc
from medicare_option_seed seed
join enrollment_option_sets mset on mset.program = 'medicare' and mset.key = seed.set_key
where not exists (
  select 1
  from enrollment_options existing
  where existing.set_id = mset.id
    and lower(existing.label) = lower(seed.label)
    and existing.archived_at is null
);

-- Tên cột siêu dữ liệu chuẩn theo Task CS (Created date / Last Updated /
-- Opened by / Last Updated by). DB đang chạy được đổi tên bằng rollout
-- 2026-10-02-standardize-meta-column-labels.sql.
with system_column_seed(scope, key, label, type, position, hidden_default) as (
  values
    ('cs', 'key', 'Key', 'text', 10, false),
    ('cs', 'summary', 'Client Name', 'text', 20, false),
    ('cs', 'assignee', 'Assignee', 'person', 30, false),
    ('cs', 'category', 'Category', 'dropdown', 40, false),
    ('cs', 'status', 'Stage', 'dropdown', 50, false),
    ('cs', 'priority', 'Priority', 'dropdown', 60, false),
    ('cs', 'slaRemaining', 'Time Progress', 'text', 70, false),
    ('cs', 'agent', 'Agent', 'person', 80, false),
    ('cs', 'reporter', 'Opened by', 'person', 90, false),
    ('cs', 'created', 'Created date', 'date', 100, false),
    ('cs', 'activity', 'Last Updated', 'date', 110, false),
    ('cs', 'review', 'QC', 'checkbox', 120, false),
    ('aca', 'key', 'Key', 'text', 10, false),
    ('aca', 'client', 'Client Name', 'text', 20, false),
    ('aca', 'agent', 'Agent', 'person', 25, false),
    ('aca', 'stage', 'Stage', 'dropdown', 30, false),
    ('aca', 'timeProgress', 'Time Progress', 'text', 35, false),
    ('aca', 'caller', 'Caller', 'person', 40, false),
    ('aca', 'responsible', 'Responsible Enroll', 'person', 50, false),
    ('aca', 'payment', 'Payment status', 'dropdown', 60, false),
    ('aca', 'carrier', 'Carrier', 'multiselect', 70, false),
    ('aca', 'aca', 'AC', 'dropdown', 80, false),
    ('aca', 'consent', 'Consent', 'checkbox', 90, false),
    ('aca', 'platform', 'Platform', 'dropdown', 100, false),
    ('aca', 'pcp2025', 'PCP 2025', 'text', 110, false),
    ('aca', 'pcp2026', 'PCP 2026', 'text', 120, false),
    ('aca', 'due', 'Due Date', 'date', 130, false),
    ('aca', 'fub', 'FUB Link', 'link', 140, false),
    ('aca', 'createdBy', 'Opened by', 'person', 150, true),
    ('aca', 'createdAt', 'Created date', 'date', 160, true),
    ('aca', 'updatedBy', 'Last Updated by', 'person', 170, true),
    ('aca', 'updated', 'Last Updated', 'date', 180, true),
    ('aca', 'qc', 'Complete', 'checkbox', 190, false),
    ('medicare', 'key', 'Key', 'text', 10, false),
    ('medicare', 'client', 'Client Name', 'text', 20, false),
    ('medicare', 'agent', 'Agent', 'person', 25, false),
    ('medicare', 'stage', 'Stage', 'dropdown', 30, false),
    ('medicare', 'timeProgress', 'Time Progress', 'text', 35, false),
    ('medicare', 'responsible', 'Assignee', 'person', 50, false),
    ('medicare', 'carrier', 'Carrier', 'multiselect', 70, false),
    ('medicare', 'pcp2025', 'PCP', 'text', 110, false),
    ('medicare', 'due', 'Due Date', 'date', 130, false),
    ('medicare', 'fub', 'FUB Link', 'link', 140, false),
    ('medicare', 'createdBy', 'Opened by', 'person', 150, true),
    ('medicare', 'createdAt', 'Created date', 'date', 160, true),
    ('medicare', 'updatedBy', 'Last Updated by', 'person', 170, true),
    ('medicare', 'updated', 'Last Updated', 'date', 180, true),
    ('medicare', 'qc', 'Complete', 'checkbox', 190, false),
    -- Medicaid: cùng backend với ACA nhưng data schema riêng. Ba cột còn lại
    -- của bảng này (Who need?, End Date, Program) là cột TUỲ CHỈNH nên không
    -- nằm ở đây — xem rollout 2026-09-09-medicaid-enrollment.sql.
    ('medicaid', 'key', 'Key', 'text', 10, false),
    ('medicaid', 'client', 'Name', 'text', 20, false),
    ('medicaid', 'due', 'Renewal Date', 'date', 40, false),
    ('medicaid', 'stage', 'Status', 'dropdown', 60, false),
    ('medicaid', 'timeProgress', 'Time Progress', 'text', 65, false),
    ('medicaid', 'fub', 'Link', 'link', 80, false),
    ('medicaid', 'responsible', 'People', 'person', 90, false),
    ('medicaid', 'agent', 'Agent', 'person', 100, false),
    ('medicaid', 'qc', 'Complete', 'checkbox', 110, false),
    ('medicaid', 'createdBy', 'Opened by', 'person', 150, true),
    ('medicaid', 'createdAt', 'Created date', 'date', 160, true),
    ('medicaid', 'updatedBy', 'Last Updated by', 'person', 170, true),
    ('medicaid', 'updated', 'Last Updated', 'date', 180, true),
    -- Other Service: ACA's system columns minus the Marketplace-only ones. Its
    -- Stage values and the custom columns copied from ACA live in rollout
    -- 2026-10-21-other-service-enrollment.sql.
    ('other_service', 'key', 'Key', 'text', 10, false),
    ('other_service', 'client', 'Client Name', 'text', 20, false),
    ('other_service', 'agent', 'Agent', 'person', 25, false),
    ('other_service', 'stage', 'Stage', 'dropdown', 30, false),
    ('other_service', 'timeProgress', 'Time Progress', 'text', 35, false),
    ('other_service', 'caller', 'Caller', 'person', 40, false),
    ('other_service', 'responsible', 'Responsible Enroll', 'person', 50, false),
    ('other_service', 'due', 'Due Date', 'date', 130, false),
    ('other_service', 'fub', 'FUB Link', 'link', 140, false),
    ('other_service', 'createdBy', 'Opened by', 'person', 150, true),
    ('other_service', 'createdAt', 'Created date', 'date', 160, true),
    ('other_service', 'updatedBy', 'Last Updated by', 'person', 170, true),
    ('other_service', 'updated', 'Last Updated', 'date', 180, true),
    ('other_service', 'qc', 'Complete', 'checkbox', 190, false)
)
insert into table_column (
  scope, key, label, type, is_system, position, pinned, hidden_default, required
)
select
  scope,
  key,
  label,
  type,
  true,
  position,
  case
    when scope = 'cs' and key in ('key', 'summary') then true
    when scope in ('aca', 'medicare', 'medicaid', 'other_service') and key in ('key', 'client') then true
    else false
  end,
  hidden_default,
  case
    when scope = 'cs' and key in ('summary', 'agent', 'category') then true
    when scope in ('aca', 'medicare', 'medicaid', 'other_service') and key in ('agent', 'client') then true
    else false
  end
from system_column_seed
on conflict (scope, key) do nothing;

update table_column
set pinned = true
where
  (scope = 'cs' and key in ('key', 'summary'))
  or (scope in ('aca', 'medicare', 'medicaid', 'other_service') and key in ('key', 'client'));

-- Agent/Category (CS) and Agent/Client Name (Enrollment) are hard-required to
-- submit Create — see canSubmit in NewTaskDialog.tsx / the disabled= check in
-- NewEnrollmentDialog. Marking them required=true here (idempotent, safe to
-- re-run) locks their Hidden checkbox off in Config so an admin can never
-- brick record creation by hiding one of them — see the required/hidden_default
-- mutual exclusion in api/config/columns/[id]/route.ts.
update table_column
set required = true, updated_at = now()
where
  (scope = 'cs' and key in ('summary', 'agent', 'category') and is_system = true)
  or (scope in ('aca', 'medicare', 'medicaid', 'other_service') and key in ('agent', 'client') and is_system = true);

-- show_in_detail is only READ for custom (non-system) columns — see
-- taskDetailColumns in TaskBoardClient.tsx / detailCustomColumns in
-- EnrollmentClient.tsx, and Config's "Detail" checkbox is disabled for
-- system rows for the same reason (app logic never checks it for them).
-- Still: seed it true here for every system column that genuinely has an
-- editable input on the Create dialog today, so the stored data honestly
-- reflects reality instead of the false the col()/seed defaults leave it at
-- — protects any future code that reads show_in_detail without the
-- is_system guard, and keeps Config's table state legible to a human admin
-- inspecting raw rows. Columns intentionally excluded: key/reporter/created/
-- activity (cs) and key/createdBy/createdAt/updatedBy/updated (aca/medicare)
-- — no create-time input, auto-generated; review/qc — Detail-drawer only,
-- never appears on Create; status/slaRemaining (cs) — no Create input either
-- (status comes from board-column assignment, slaRemaining is computed).
update table_column
set show_in_detail = true, updated_at = now()
where
  (scope = 'cs' and key in ('summary', 'priority', 'category', 'agent', 'assignee') and is_system = true)
  or (
    scope in ('aca', 'medicare', 'medicaid', 'other_service')
    and key in (
      'client', 'fub', 'stage', 'due', 'agent', 'responsible',
      'payment', 'carrier', 'aca', 'consent', 'platform', 'caller',
      'pcp2025', 'pcp2026'
    )
    and is_system = true
  );

-- Medicare has no Payment/Consent/Platform/AC/Caller concept (its option sets
-- only cover stage/carrier — see enrollment_option_sets seed below) and its
-- EnrollmentClient.tsx render path (MEDICARE_HIDDEN_COLUMNS) has always
-- excluded these unconditionally. Seeding them as editable system columns for
-- scope 'medicare' let an admin toggle Pinned/Hidden/label in Config Table
-- with zero real effect, since the render-side exclusion always wins anyway
-- — archive any that a previous run of this seed already created.
update table_column
set archived_at = now(), updated_at = now()
where scope = 'medicare'
  and key in ('caller', 'payment', 'aca', 'consent', 'platform', 'pcp2026')
  and is_system = true
  and archived_at is null;

-- Defense-in-depth: enable RLS on every table. The app talks to Supabase only
-- through the service-role key, which bypasses RLS, so behavior is unchanged.
-- With RLS on and no public policies, anon/authenticated keys are denied by
-- default — so a leaked anon key (or accidental client-side query) reads nothing.
do $$
declare
  table_name text;
  protected_tables text[] := array[
    'portal_account',
    'positions',
    'login_attempts',
    'roles',
    'permissions',
    'role_permissions',
    'user_roles',
    'health_entries',
    'pc_entries',
    'dashboard_filter_defaults',
    'health_payment_summary',
    'provider_address',
    -- Bản dữ liệu provider đã làm sạch, nằm ngoài tầm với của luồng sync Sheet.
    -- Portal đọc/ghi bảng này qua service role, nên không cần policy nào.
    'provider_directory',
    'pc_raw_data',
    'pc_mart',
    'health_raw_data',
    'health_mart',
    'task_categories',
    'tasks',
    'task_comments',
    'task_comment_reactions',
    'task_attachments',
    'task_activity',
    'task_notifications',
    'push_subscriptions',
    'notification_preferences',
    'task_participants',
    'task_assignees',
    'task_agents',
    'agent_members',
    'task_sla_rules',
    'task_reminder_settings',
    'task_stage_cycles',
    'task_overdue_events',
    'task_assignment_cycles',
    'task_assignment_rotation',
    'task_assignment_queue_members',
    'enrollment_option_sets',
    'enrollment_options',
    'table_column',
    'table_column_option',
    'user_table_layout',
    'import_request',
    'import_request_row',
    'enrollment_records',
    'enrollment_stage_cycles',
    'enrollment_stage_history',
    'enrollment_comments',
    'enrollment_comment_reactions',
    'enrollment_comment_edits',
    'enrollment_activity',
    'enrollment_attachments',
    'enrollment_notifications',
    'enrollment_queue_members',
    'enrollment_overview_settings'
  ];
begin
  foreach table_name in array protected_tables loop
    if to_regclass('public.' || table_name) is not null then
      execute format(
        'alter table public.%I enable row level security',
        table_name
      );
    end if;
  end loop;
end $$;

-- Global task search (trigram substring match on title / comment body / file name).
create extension if not exists pg_trgm;
create index if not exists tasks_title_trgm_idx
  on tasks using gin (title gin_trgm_ops);
create index if not exists task_comments_body_trgm_idx
  on task_comments using gin (body gin_trgm_ops);
create index if not exists task_attachments_file_name_trgm_idx
  on task_attachments using gin (file_name gin_trgm_ops);
create index if not exists enrollment_records_client_name_trgm_idx
  on enrollment_records using gin (client_name gin_trgm_ops);
create index if not exists enrollment_comments_body_trgm_idx
  on enrollment_comments using gin (body gin_trgm_ops);
create index if not exists enrollment_attachments_file_name_trgm_idx
  on enrollment_attachments using gin (file_name gin_trgm_ops);

-- Lead Management: schema nền. Forward-only.
-- Quy ước theo enrollment_records: uuid pk, custom_values jsonb cho cột do
-- admin thêm, archived_at cho soft-delete, email luôn chuẩn hoá lower+btrim.

create or replace function lead_norm_email(p_email text)
returns text language sql immutable set search_path = public as $$
  select nullif(lower(btrim(coalesce(p_email, ''))), '');
$$;

create table if not exists lead_events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  event_date date,
  location text,
  notes text,
  created_by_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- kind là thứ máy đọc; label là thứ người đọc. Admin đặt nhãn tiếng Việt hay
-- tiếng Anh tuỳ ý, engine cảnh báo chỉ nhìn kind.
create table if not exists lead_statuses (
  id uuid primary key default gen_random_uuid(),
  -- No product column: the P&C and Health sets were seeded with identical
  -- labels and never diverged, so a status is just a stage of a phone call.
  label text not null,
  color text,
  position integer not null default 0,
  kind text not null check (kind in ('open', 'scheduled', 'won', 'lost')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- counts_as_contact quyết định loại này có tắt đèn đỏ hay không.
-- Call/Text/Email = true, Note = false.
create table if not exists lead_interaction_types (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  color text,
  position integer not null default 0,
  counts_as_contact boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create sequence if not exists leads_display_number_seq;

create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  display_number bigint not null default nextval('leads_display_number_seq'),
  event_id uuid references lead_events(id) on delete set null,
  full_name text,
  phone text,
  email text,
  fub_link text,
  description text,
  assigned_to_email text,
  collaborator_emails text[] not null default '{}'::text[],
  assigned_at timestamptz,
  assigned_by_email text,
  status_id uuid references lead_statuses(id) on delete restrict,
  -- Bốn cột dưới suy ra được từ lead_interactions nhưng cố tình lưu sẵn: bảng
  -- List phải hiện "3 lần thử, lần cuối 2 ngày trước" cho vài trăm dòng cùng
  -- lúc, aggregate cho từng dòng là đúng lỗi MEDIUM-09 trong review 23/08.
  -- log_lead_interaction_atomic là nơi DUY NHẤT được ghi bốn cột này.
  first_contacted_at timestamptz,
  last_contacted_at timestamptz,
  contact_attempt_count integer not null default 0,
  next_follow_up_at timestamptz,
  closed_at timestamptz,
  created_by_email text not null,
  created_at timestamptz not null default now(),
  updated_by_email text,
  updated_at timestamptz not null default now(),
  custom_values jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  client_request_id uuid,
  -- An active lead without an Event is a Personal lead and must name an Agent.
  check (archived_at is not null or event_id is not null or assigned_to_email is not null)
);

create index if not exists leads_collaborator_emails_gin_idx
  on leads using gin (collaborator_emails);

create table if not exists lead_interactions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  type_id uuid not null references lead_interaction_types(id) on delete restrict,
  status_id uuid references lead_statuses(id) on delete restrict,
  note text,
  actor_email text not null,
  occurred_at timestamptz not null default now(),
  follow_up_at timestamptz,
  client_request_id uuid,
  created_at timestamptz not null default now()
);

-- Regular Event Lead comments share the detail rail with interaction logs.
create table if not exists lead_comments (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  parent_id uuid references lead_comments(id) on delete cascade,
  author_email text not null,
  body text not null check (btrim(body) <> ''),
  client_request_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Lead files live in the existing private task-attachments Storage bucket under
-- a separate `leads/` prefix. Metadata is scoped by lead, never by file path.
create table if not exists lead_attachments (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  mime_type text,
  size_bytes bigint not null,
  uploaded_by text not null,
  client_request_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists lead_attachments_lead_idx
  on lead_attachments (lead_id, created_at);
create unique index if not exists lead_attachments_request_key
  on lead_attachments (lead_id, uploaded_by, client_request_id)
  where client_request_id is not null;

-- Lock the lead while checking its attachment count and writing the row.
-- The route's early check is only a fast refusal; this is the concurrency gate.
create or replace function create_lead_attachment_atomic(
  p_lead_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes bigint,
  p_uploaded_by text,
  p_client_request_id uuid
) returns table (attachment jsonb, was_created boolean, replayed_path text)
language plpgsql security definer set search_path = public as $$
declare v_row lead_attachments%rowtype;
begin
  perform 1 from leads
  where id = p_lead_id and archived_at is null
  for update;
  if not found then raise exception 'LEAD_NOT_FOUND'; end if;

  if p_client_request_id is not null then
    select * into v_row from lead_attachments
    where lead_id = p_lead_id
      and uploaded_by = p_uploaded_by
      and client_request_id = p_client_request_id;
    if found then
      attachment := to_jsonb(v_row);
      was_created := false;
      replayed_path := v_row.storage_path;
      return next;
      return;
    end if;
  end if;

  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 52428800 then
    raise exception 'ATTACHMENT_FILE_LIMIT';
  end if;
  if (select count(*) from lead_attachments where lead_id = p_lead_id) >= 50 then
    raise exception 'LEAD_ATTACHMENT_COUNT_LIMIT';
  end if;

  insert into lead_attachments (
    lead_id, storage_path, file_name, mime_type, size_bytes,
    uploaded_by, client_request_id
  ) values (
    p_lead_id, p_storage_path, p_file_name, p_mime_type, p_size_bytes,
    p_uploaded_by, p_client_request_id
  ) returning * into v_row;

  attachment := to_jsonb(v_row);
  was_created := true;
  replayed_path := null;
  return next;
end;
$$;

revoke all on function create_lead_attachment_atomic(uuid, text, text, text, bigint, text, uuid)
  from public, anon, authenticated;
grant execute on function create_lead_attachment_atomic(uuid, text, text, text, bigint, text, uuid)
  to service_role;

create unique index if not exists lead_comments_client_request_id_key
  on lead_comments (lead_id, author_email, client_request_id)
  where client_request_id is not null;

create index if not exists lead_comments_lead_idx
  on lead_comments (lead_id, created_at);

create table if not exists lead_assignment_history (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  from_email text,
  to_email text,
  reason text,
  actor_email text not null,
  created_at timestamptz not null default now()
);

-- Personal lead = event_id is null. Active Personal leads must have a current
-- Account Management Agent, and their initial ownership is audit logged.
create or replace function lead_require_personal_agent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  agent_email text := lead_norm_email(new.assigned_to_email);
begin
  if new.event_id is null and new.archived_at is null then
    if agent_email is null then
      raise exception using message = 'LEAD_PERSONAL_AGENT_REQUIRED';
    end if;
    if not exists (
      select 1
      from task_agents agent
      join portal_account account
        on lower(btrim(account.email)) = lower(btrim(agent.email))
       and account.is_active
      where lower(btrim(agent.email)) = agent_email
    ) then
      raise exception using message = 'LEAD_PERSONAL_AGENT_INVALID';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists lead_require_personal_agent_trg on leads;
create trigger lead_require_personal_agent_trg
  before insert or update of event_id, assigned_to_email, archived_at on leads
  for each row execute function lead_require_personal_agent();

create or replace function lead_log_personal_assignment_on_create()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.event_id is null
    and new.archived_at is null
    and lead_norm_email(new.assigned_to_email) is not null then
    insert into lead_assignment_history
      (lead_id, from_email, to_email, reason, actor_email)
    values (
      new.id,
      null,
      lead_norm_email(new.assigned_to_email),
      'Personal lead assigned when created',
      coalesce(
        lead_norm_email(new.assigned_by_email),
        lead_norm_email(new.created_by_email),
        lead_norm_email(new.assigned_to_email)
      )
    );
  end if;
  return new;
end;
$$;

drop trigger if exists lead_log_personal_assignment_on_create_trg on leads;
create trigger lead_log_personal_assignment_on_create_trg
  after insert on leads
  for each row execute function lead_log_personal_assignment_on_create();

create or replace function prevent_personal_lead_agent_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1
    from leads lead_row
    where lead_row.event_id is null
      and lead_row.archived_at is null
      and lead_norm_email(lead_row.assigned_to_email) = lead_norm_email(old.email)
  ) then
    raise exception using message = 'AGENT_HAS_PERSONAL_LEADS';
  end if;
  return old;
end;
$$;

drop trigger if exists task_agent_personal_lead_guard_trg on task_agents;
create trigger task_agent_personal_lead_guard_trg
  before delete on task_agents
  for each row execute function prevent_personal_lead_agent_removal();

create or replace function prevent_personal_lead_account_deactivation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' or (old.is_active and not new.is_active) then
    if exists (
      select 1
      from task_agents agent
      join leads lead_row
        on lead_norm_email(lead_row.assigned_to_email) = lead_norm_email(agent.email)
      where lead_norm_email(agent.email) = lead_norm_email(old.email)
        and lead_row.event_id is null
        and lead_row.archived_at is null
    ) then
      raise exception using message = 'AGENT_HAS_PERSONAL_LEADS';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists portal_account_personal_lead_guard_trg on portal_account;
create trigger portal_account_personal_lead_guard_trg
  before delete or update of is_active on portal_account
  for each row execute function prevent_personal_lead_account_deactivation();

create table if not exists lead_alert_settings (
  id boolean primary key default true check (id),
  no_contact_hours integer not null default 24 check (no_contact_hours > 0),
  stale_days integer not null default 3 check (stale_days > 0),
  max_attempts integer not null default 4 check (max_attempts > 0),
  updated_by_email text,
  updated_at timestamptz not null default now()
);

insert into lead_alert_settings (id) values (true)
on conflict (id) do nothing;

-- Each Event owns its Agent roster, ratios, and smooth weighted round-robin cursor.
create table if not exists lead_event_assignment_settings (
  event_id uuid primary key references lead_events(id) on delete cascade,
  auto_assign_enabled boolean not null default false,
  updated_by_email text,
  updated_at timestamptz not null default now()
);

insert into lead_event_assignment_settings (event_id)
select id from lead_events
on conflict (event_id) do nothing;

create or replace function create_lead_event_assignment_settings()
returns trigger
language plpgsql as $$
begin
  insert into lead_event_assignment_settings (event_id)
  values (new.id)
  on conflict (event_id) do nothing;
  return new;
end $$;

drop trigger if exists lead_event_assignment_settings_trg on lead_events;
create trigger lead_event_assignment_settings_trg
  after insert on lead_events
  for each row execute function create_lead_event_assignment_settings();

create table if not exists lead_event_assignment_weights (
  event_id uuid not null references lead_events(id) on delete cascade,
  agent_email text not null,
  weight integer not null default 1 check (weight >= 0),
  current_weight integer not null default 0,
  position integer not null default 0,
  is_active boolean not null default true,
  updated_by_email text,
  updated_at timestamptz not null default now(),
  primary key (event_id, agent_email)
);

-- "Personal Lead" is a retired legacy label, not an Event. These guards also
-- cover direct database/RPC writes that bypass the UI and API filters.
create or replace function reject_personal_lead_event_pool()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_name text;
begin
  select name into event_name from lead_events where id = new.event_id;
  if lower(regexp_replace(btrim(coalesce(event_name, '')), '\s+', ' ', 'g'))
      in ('personal', 'personal lead', 'personal leads') then
    raise exception using message = 'LEAD_PERSONAL_EVENT_POOL_FORBIDDEN';
  end if;
  return new;
end;
$$;

drop trigger if exists lead_personal_event_settings_guard_trg on lead_event_assignment_settings;
create trigger lead_personal_event_settings_guard_trg
  before insert or update of event_id on lead_event_assignment_settings
  for each row execute function reject_personal_lead_event_pool();

drop trigger if exists lead_personal_event_weights_guard_trg on lead_event_assignment_weights;
create trigger lead_personal_event_weights_guard_trg
  before insert or update of event_id on lead_event_assignment_weights
  for each row execute function reject_personal_lead_event_pool();



-- Index bám đúng cách bảng được đọc: luôn lọc archived_at is null, rồi lọc
-- theo Agent và sắp theo created_at.
-- Bắt buộc phải có trước phần seed bên trên: `on conflict do nothing` không có
-- unique index nào để bấu vào thì nó im lặng không làm gì cả, và chạy lại
-- rollout lần hai sẽ nhân đôi toàn bộ từ vựng.
create unique index if not exists lead_events_name_unique_idx
  on lead_events (lower(btrim(name))) where archived_at is null;

-- Gộp mọi chuỗi khoảng trắng trong tên về một dấu cách khi ghi: `btrim` ở index
-- trên chỉ cắt hai đầu, nên "Health Fair" và "Health  Fair" lọt qua thành hai
-- sự kiện (2026-09-04-lead-event-name-normalize.sql).
create or replace function lead_event_normalize_name()
returns trigger
language plpgsql as $$
begin
  new.name := btrim(regexp_replace(new.name, '\s+', ' ', 'g'));
  return new;
end $$;

drop trigger if exists lead_event_normalize_name_trg on lead_events;
create trigger lead_event_normalize_name_trg
  before insert or update of name on lead_events
  for each row execute function lead_event_normalize_name();

create unique index if not exists lead_interaction_types_label_unique_idx
  on lead_interaction_types (label) where archived_at is null;
create unique index if not exists lead_statuses_label_unique_idx
  on lead_statuses (label) where archived_at is null;

create index if not exists leads_assigned_idx
  on leads (assigned_to_email, created_at desc) where archived_at is null;
create index if not exists leads_event_idx on leads (event_id);
create index if not exists lead_interactions_lead_idx
  on lead_interactions (lead_id, occurred_at desc);
create index if not exists lead_assignment_history_lead_idx
  on lead_assignment_history (lead_id, created_at desc);

-- Chống import trùng: cùng một sự kiện không được có hai lead trùng số.
create unique index if not exists leads_event_phone_unique_idx
  on leads (event_id, phone) where phone is not null and archived_at is null;

-- Idempotency cho POST /api/leads: khoá theo (người tạo, token) vì token do
-- client sinh (2026-09-02-lead-write-integrity.sql).
create unique index if not exists leads_creator_request_unique_idx
  on leads (created_by_email, client_request_id)
  where client_request_id is not null;

-- Chặn trùng số cho lead KHÔNG thuộc event nào: `(event_id, phone)` không ràng
-- được vì Postgres coi mỗi NULL là khác nhau (2026-09-02-lead-write-integrity.sql).
create unique index if not exists leads_phone_no_event_unique_idx
  on leads (phone)
  where phone is not null and event_id is null and archived_at is null;

-- Event pool reads and weighted assignment follow this order.
create index if not exists lead_event_assignment_weights_active_idx
  on lead_event_assignment_weights (event_id, position, agent_email)
  where is_active and weight > 0;

-- Danh sách mặc định: archived_at is null, sắp created_at desc
-- (2026-09-04-lead-list-indexes.sql).
create index if not exists leads_active_created_idx
  on leads (created_at desc, id)
  where archived_at is null;

-- Bộ lọc Status và mệnh đề status_id NOT IN của truy vấn cảnh báo
-- (2026-09-04-lead-list-indexes.sql).
create index if not exists leads_status_active_idx
  on leads (status_id)
  where archived_at is null;

-- Từ vựng mặc định. Admin sửa/xoá/thêm thoải mái sau, nhưng phải có sẵn thứ gì
-- đó ngay từ đầu: không có status và loại tương tác thì form ghi nhật ký chỉ
-- là hai dropdown rỗng và cả module không dùng được.
insert into lead_interaction_types (label, position, counts_as_contact) values
  ('Call',  10, true),
  ('Text',  20, true),
  ('Email', 30, true),
  ('Note',  40, false)
on conflict do nothing;

insert into lead_statuses (label, position, kind) values
  ('New',             10, 'open'),
  ('Working',         20, 'open'),
  ('No answer',       30, 'open'),
  ('Call back',       40, 'scheduled'),
  ('Won',             50, 'won'),
  ('Not interested',  60, 'lost'),
  ('Wrong number',    70, 'lost')
on conflict do nothing;

-- These tables are created after the repository-wide RLS sweep above, so they
-- need the same fail-closed protection locally. The app uses service_role only
-- after Next.js performs its authentication/authorization checks.
alter table lead_events enable row level security;
alter table lead_statuses enable row level security;
alter table lead_interaction_types enable row level security;
alter table leads enable row level security;
alter table lead_interactions enable row level security;
alter table lead_comments enable row level security;
alter table lead_attachments enable row level security;
alter table lead_assignment_history enable row level security;
alter table lead_alert_settings enable row level security;
alter table lead_event_assignment_settings enable row level security;
alter table lead_event_assignment_weights enable row level security;

-- ---------------------------------------------------------------------------
-- Lead Management: ghi interaction và cập nhật thống kê atomically.
-- Forward-only. Mọi biến local có hậu tố _value và mọi bảng đều có alias để
-- tránh ambiguity giữa tên biến, output parameter và tên cột SQL.

create or replace function log_lead_interaction_atomic(
  p_lead_id uuid,
  p_type_id uuid,
  p_status_id uuid default null,
  p_note text default null,
  p_actor_email text default null,
  p_follow_up_at timestamptz default null,
  p_client_request_id uuid default null,
  p_now timestamptz default now()
) returns table (interaction jsonb, lead jsonb, was_created boolean)
language plpgsql security definer set search_path = public as $$
declare
  lead_value leads%rowtype;
  interaction_value lead_interactions%rowtype;
  type_value lead_interaction_types%rowtype;
  status_kind_value text;
  actor_value text;
begin
  actor_value := lead_norm_email(p_actor_email);
  if actor_value is null then
    raise exception 'LEAD_ACTOR_REQUIRED';
  end if;

  -- Alias `l`, not `lead`: `lead` is also the name of this function's OUT
  -- parameter. It happens to resolve today only because that parameter is
  -- jsonb and therefore not composite, so `lead.id` cannot be field access.
  -- This repo already lost a day to SQLSTATE 42702 from a local shadowing a
  -- column (patch_task_atomic, 08/08) — do not leave the same trap set.
  select * into lead_value from leads as l
  where l.id = p_lead_id and l.archived_at is null
  for update;
  if not found then
    raise exception 'LEAD_NOT_FOUND';
  end if;

  select * into type_value from lead_interaction_types as itype
  where itype.id = p_type_id and itype.archived_at is null;
  if not found then
    raise exception 'LEAD_TYPE_NOT_FOUND';
  end if;

  -- A retry with the same client request id returns the original snapshot and
  -- never increments the contact counter again.
  if p_client_request_id is not null then
    select * into interaction_value from lead_interactions as li
    where li.lead_id = p_lead_id
      and li.client_request_id = p_client_request_id;
    if found then
      interaction := to_jsonb(interaction_value);
      lead := to_jsonb(lead_value);
      was_created := false;
      return next;
      return;
    end if;
  end if;

  if p_status_id is not null then
    -- One shared status set, so there is no product to match against: any
    -- active status is valid for any lead.
    select st.kind into status_kind_value from lead_statuses as st
    where st.id = p_status_id
      and st.archived_at is null;
    if status_kind_value is null then
      raise exception 'LEAD_STATUS_NOT_FOUND';
    end if;
    if status_kind_value <> 'scheduled' and p_follow_up_at is not null then
      raise exception 'LEAD_FOLLOW_UP_REQUIRES_SCHEDULED';
    end if;
    if status_kind_value = 'scheduled' and p_follow_up_at is null then
      raise exception 'LEAD_FOLLOW_UP_REQUIRED';
    end if;
  elsif p_follow_up_at is not null then
    raise exception 'LEAD_FOLLOW_UP_REQUIRES_SCHEDULED';
  end if;

  insert into lead_interactions (
    lead_id, type_id, status_id, note, actor_email,
    occurred_at, follow_up_at, client_request_id
  ) values (
    p_lead_id, p_type_id, p_status_id, nullif(btrim(coalesce(p_note, '')), ''),
    actor_value, p_now, p_follow_up_at, p_client_request_id
  ) returning * into interaction_value;

  update leads as l set
    first_contacted_at = case
      when type_value.counts_as_contact and l.first_contacted_at is null
      then p_now else l.first_contacted_at end,
    last_contacted_at = case
      when type_value.counts_as_contact then p_now
      else l.last_contacted_at end,
    contact_attempt_count = l.contact_attempt_count
      + case when type_value.counts_as_contact then 1 else 0 end,
    next_follow_up_at = case
      when p_follow_up_at is not null then p_follow_up_at
      when status_kind_value in ('won', 'lost') then null
      else l.next_follow_up_at end,
    status_id = coalesce(p_status_id, l.status_id),
    closed_at = case
      when status_kind_value in ('won', 'lost') then p_now
      when status_kind_value is not null then null
      else l.closed_at end,
    updated_at = p_now,
    updated_by_email = actor_value
  where l.id = p_lead_id
  returning * into lead_value;

  interaction := to_jsonb(interaction_value);
  lead := to_jsonb(lead_value);
  was_created := true;
  return next;
end;
$$;

revoke all on function log_lead_interaction_atomic(uuid, uuid, uuid, text, text, timestamptz, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function log_lead_interaction_atomic(uuid, uuid, uuid, text, text, timestamptz, uuid, timestamptz)
  to service_role;

create or replace function create_lead_comment_atomic(
  p_lead_id uuid,
  p_author_email text,
  p_body text,
  p_parent_id uuid default null,
  p_client_request_id uuid default null
) returns table (comment jsonb, lead_updated_at timestamptz, was_created boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_lead leads%rowtype;
  v_comment lead_comments%rowtype;
  v_now timestamptz;
begin
  select * into v_lead
  from leads
  where id = p_lead_id and archived_at is null
  for update;
  if not found then raise exception 'LEAD_NOT_FOUND'; end if;

  if p_client_request_id is not null then
    select * into v_comment
    from lead_comments
    where lead_id = p_lead_id
      and author_email = p_author_email
      and client_request_id = p_client_request_id;
    if found then
      comment := to_jsonb(v_comment);
      lead_updated_at := v_lead.updated_at;
      was_created := false;
      return next;
      return;
    end if;
  end if;

  if p_parent_id is not null then
    perform 1
    from lead_comments
    where id = p_parent_id
      and lead_id = p_lead_id
      and parent_id is null
      and deleted_at is null;
    if not found then raise exception 'INVALID_PARENT'; end if;
  end if;

  insert into lead_comments (
    lead_id, parent_id, author_email, body, client_request_id
  ) values (
    p_lead_id, p_parent_id, p_author_email, btrim(p_body), p_client_request_id
  ) returning * into v_comment;

  v_now := greatest(clock_timestamp(), v_lead.updated_at + interval '1 microsecond');
  update leads
  set updated_at = v_now, updated_by_email = p_author_email
  where id = p_lead_id;

  comment := to_jsonb(v_comment);
  lead_updated_at := v_now;
  was_created := true;
  return next;
end;
$$;

revoke all on function create_lead_comment_atomic(uuid, text, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function create_lead_comment_atomic(uuid, text, text, uuid, uuid)
  to service_role;

-- Gán lead nguyên tử: update + ghi lịch sử trong một giao dịch, chủ cũ đọc dưới
-- khoá (2026-09-02-lead-write-integrity.sql).
create or replace function assign_leads_manual(
  p_lead_ids uuid[],
  p_to_email text,
  p_actor_email text,
  p_reason text
) returns table (lead_id uuid, from_email text)
language plpgsql security definer set search_path = public as $$
declare
  actor_value text;
  target_value text;
  r record;
begin
  actor_value := lead_norm_email(p_actor_email);
  if actor_value is null then
    raise exception 'LEAD_ACTOR_REQUIRED';
  end if;
  -- null = đưa Event lead về pool. Personal lead luôn phải có Agent.
  target_value := lead_norm_email(p_to_email);

  for r in
    select l.id, l.event_id, l.assigned_to_email
    from leads l
    where l.id = any (coalesce(p_lead_ids, array[]::uuid[]))
      and l.archived_at is null
    order by l.id
    for update
  loop
    if r.event_id is null and target_value is null then
      raise exception 'LEAD_PERSONAL_AGENT_REQUIRED';
    end if;

    update leads
    set assigned_to_email = target_value,
        assigned_at = case when target_value is null then null else now() end,
        assigned_by_email = actor_value,
        updated_at = now(),
        updated_by_email = actor_value
    where id = r.id;

    insert into lead_assignment_history
      (lead_id, from_email, to_email, reason, actor_email)
    values (r.id, r.assigned_to_email, target_value, p_reason, actor_value);

    lead_id := r.id;
    from_email := r.assigned_to_email;
    return next;
  end loop;
end $$;

revoke all on function assign_leads_manual(uuid[], text, text, text)
  from public, anon, authenticated;
grant execute on function assign_leads_manual(uuid[], text, text, text)
  to service_role;

-- Chia lead theo smooth weighted round-robin trong đúng Event. Khoá dòng Event
-- để các lượt chia và lượt sửa pool cùng Event không chạy xen kẽ.
create or replace function assign_leads_round_robin(
  p_lead_ids uuid[],
  p_event_id uuid,
  p_eligible_emails text[],
  p_actor_email text,
  p_reason text default 'auto: weighted round-robin'
) returns table (lead_id uuid, to_email text)
language plpgsql security definer set search_path = public as $$
declare
  target_lead uuid;
  total_weight integer;
  best_email text;
  actor_value text;
  eligible text[];
begin
  actor_value := lead_norm_email(p_actor_email);
  if actor_value is null then
    raise exception 'LEAD_ACTOR_REQUIRED';
  end if;
  if p_event_id is null then
    raise exception 'LEAD_EVENT_REQUIRED';
  end if;

  perform 1 from lead_events e
  where e.id = p_event_id and e.archived_at is null
  for update;
  if not found then
    raise exception 'LEAD_EVENT_INVALID';
  end if;

  select coalesce(array_agg(lower(btrim(value))), array[]::text[])
  into eligible
  from unnest(coalesce(p_eligible_emails, array[]::text[])) as value
  where btrim(value) <> '';

  perform w.agent_email
  from lead_event_assignment_weights w
  where w.event_id = p_event_id
  order by w.agent_email
  for update;

  select coalesce(sum(w.weight), 0) into total_weight
  from lead_event_assignment_weights w
  where w.event_id = p_event_id
    and w.is_active
    and w.weight > 0
    and lower(w.agent_email) = any (eligible);

  if total_weight <= 0 then
    return;
  end if;

  for target_lead in
    select l.id
    from leads l
    where l.id = any (coalesce(p_lead_ids, array[]::uuid[]))
      and l.event_id = p_event_id
      and l.archived_at is null
      and l.assigned_to_email is null
    order by l.created_at, l.id
    for update
  loop
    update lead_event_assignment_weights w
    set current_weight = w.current_weight + w.weight
    where w.event_id = p_event_id
      and w.is_active
      and w.weight > 0
      and lower(w.agent_email) = any (eligible);

    select w.agent_email into best_email
    from lead_event_assignment_weights w
    where w.event_id = p_event_id
      and w.is_active
      and w.weight > 0
      and lower(w.agent_email) = any (eligible)
    order by w.current_weight desc, w.position asc, w.agent_email asc
    limit 1;

    update lead_event_assignment_weights w
    set current_weight = w.current_weight - total_weight,
        updated_at = now()
    where w.event_id = p_event_id and w.agent_email = best_email;

    update leads l
    set assigned_to_email = best_email,
        assigned_at = now(),
        assigned_by_email = actor_value,
        updated_at = now(),
        updated_by_email = actor_value
    where l.id = target_lead
      and l.archived_at is null
      and l.assigned_to_email is null
      and l.event_id = p_event_id;

    if found then
      insert into lead_assignment_history
        (lead_id, from_email, to_email, reason, actor_email)
      values (target_lead, null, best_email, p_reason, actor_value);
      lead_id := target_lead;
      to_email := best_email;
      return next;
    end if;
  end loop;
end $$;

revoke all on function assign_leads_round_robin(uuid[], uuid, text[], text, text)
  from public, anon, authenticated;
grant execute on function assign_leads_round_robin(uuid[], uuid, text[], text, text)
  to service_role;

-- Lưu cấu hình pool của một Event nguyên tử; con trỏ không bị reset khi sửa tỉ lệ.
create or replace function save_lead_event_assignment_weights(
  p_event_id uuid,
  p_rows jsonb,
  p_enabled boolean,
  p_actor_email text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  actor_value text;
  keep text[];
begin
  actor_value := lead_norm_email(p_actor_email);
  if actor_value is null then
    raise exception 'LEAD_ACTOR_REQUIRED';
  end if;
  if p_event_id is null then
    raise exception 'LEAD_EVENT_REQUIRED';
  end if;

  perform 1 from lead_events e
  where e.id = p_event_id and e.archived_at is null
  for update;
  if not found then
    raise exception 'LEAD_EVENT_INVALID';
  end if;

  select coalesce(array_agg(lower(btrim(value ->> 'agent_email'))), array[]::text[])
  into keep
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as value
  where btrim(coalesce(value ->> 'agent_email', '')) <> '';

  delete from lead_event_assignment_weights w
  where w.event_id = p_event_id
    and lower(w.agent_email) <> all (keep);

  insert into lead_event_assignment_weights
    (event_id, agent_email, weight, position, is_active, updated_by_email, updated_at)
  select
    p_event_id,
    lower(btrim(value ->> 'agent_email')),
    greatest(coalesce((value ->> 'weight')::int, 0), 0),
    coalesce((value ->> 'position')::int, 0),
    coalesce((value ->> 'is_active')::boolean, true),
    actor_value,
    now()
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as value
  where btrim(coalesce(value ->> 'agent_email', '')) <> ''
  on conflict (event_id, agent_email) do update
  set weight = excluded.weight,
      position = excluded.position,
      is_active = excluded.is_active,
      updated_by_email = excluded.updated_by_email,
      updated_at = excluded.updated_at;

  insert into lead_event_assignment_settings
    (event_id, auto_assign_enabled, updated_by_email, updated_at)
  values (p_event_id, coalesce(p_enabled, false), actor_value, now())
  on conflict (event_id) do update
  set auto_assign_enabled = coalesce(p_enabled, lead_event_assignment_settings.auto_assign_enabled),
      updated_by_email = actor_value,
      updated_at = now();
end $$;

revoke all on function save_lead_event_assignment_weights(uuid, jsonb, boolean, text)
  from public, anon, authenticated;
grant execute on function save_lead_event_assignment_weights(uuid, jsonb, boolean, text)
  to service_role;

-- ===========================================================================
-- Time Off — self-service leave requests, US federal holidays, and approval.
-- US federal holidays are calculated in application code because observed dates
-- change every year. `time_off_holidays` holds additional company closures.
-- ===========================================================================
create table if not exists time_off_policies (
  code text primary key check (code in ('vacation', 'sick', 'personal', 'unpaid')),
  label text not null,
  color text not null,
  annual_allowance numeric(6,1),
  counts_toward_balance boolean not null default true,
  requires_approval boolean not null default true,
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (counts_toward_balance and annual_allowance is not null and annual_allowance >= 0)
    or (not counts_toward_balance and annual_allowance is null)
  )
);

insert into time_off_policies
  (code, label, color, annual_allowance, counts_toward_balance, requires_approval, position)
values
  ('vacation', 'Annual Leave', '#2f6fed', 15, true, true, 10),
  ('sick', 'Sick Leave', '#e45e70', 5, true, true, 20),
  ('unpaid', 'Unpaid Leave', '#64748b', null, false, true, 30)
on conflict (code) do update set
  label = excluded.label,
  color = excluded.color,
  annual_allowance = excluded.annual_allowance,
  counts_toward_balance = excluded.counts_toward_balance,
  requires_approval = excluded.requires_approval,
  position = excluded.position,
  is_active = true,
  updated_at = now();

-- Giữ nguyên mọi đơn cũ của các loại nghỉ đã ngưng, nhưng bỏ chúng khỏi màn
-- hình tạo đơn và khỏi bảng quỹ ngày. Dòng policy PHẢI ở lại: time_off_requests
-- và time_off_balances tham chiếu nó bằng `on delete restrict`, nên xoá dòng là
-- xoá luôn lịch sử.
--
-- 'personal' ngưng từ trước; 'sick' ngưng ngày 2026-09-12 theo yêu cầu của đội.
update time_off_policies
set is_active = false, updated_at = now()
where code in ('personal', 'sick');

create table if not exists time_off_balances (
  account_id uuid not null references portal_account(id) on delete cascade,
  policy_code text not null references time_off_policies(code) on delete restrict,
  leave_year integer not null check (leave_year between 2020 and 2200),
  -- NULL uses the policy default. HR can set a personal entitlement later.
  entitlement_days numeric(6,1),
  adjustment_days numeric(6,1) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account_id, policy_code, leave_year),
  check (entitlement_days is null or entitlement_days >= 0)
);

-- Every manager-made credit/debit is retained by month for auditability. The
-- running total stays in time_off_balances so request validation remains fast.
create table if not exists time_off_balance_adjustments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references portal_account(id) on delete cascade,
  policy_code text not null references time_off_policies(code) on delete restrict,
  leave_year integer not null check (leave_year between 2020 and 2200),
  effective_month date not null
    check (effective_month = date_trunc('month', effective_month)::date),
  delta_days numeric(6,1) not null check (delta_days <> 0 and delta_days between -366 and 366),
  note text check (note is null or char_length(note) <= 500),
  created_by_id uuid not null references portal_account(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (extract(year from effective_month) = leave_year)
);
create index if not exists time_off_balance_adjustments_account_idx
  on time_off_balance_adjustments (account_id, leave_year, effective_month desc, created_at desc);

create table if not exists time_off_holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  created_by_id uuid references portal_account(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists time_off_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references portal_account(id) on delete cascade,
  policy_code text not null references time_off_policies(code) on delete restrict,
  start_date date not null,
  end_date date not null,
  total_days numeric(6,1) not null check (total_days > 0),
  reason text check (reason is null or char_length(reason) <= 1000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  reviewer_id uuid references portal_account(id) on delete set null,
  reviewer_note text check (reviewer_note is null or char_length(reviewer_note) <= 1000),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  check ((status = 'pending' and reviewer_id is null and reviewed_at is null) or status <> 'pending')
);

create index if not exists time_off_requests_calendar_idx
  on time_off_requests (status, start_date, end_date);
create index if not exists time_off_requests_requester_idx
  on time_off_requests (requester_id, created_at desc);

-- Approval serializes on the requester's policy/year balance row. That avoids
-- two approvers both seeing the same remaining balance and overspending it.
create or replace function approve_time_off_request(
  p_request_id uuid,
  p_reviewer_id uuid,
  p_reviewer_note text default null
) returns table (id uuid, status text, total_days numeric)
language plpgsql security definer set search_path = public as $$
declare
  request_value time_off_requests%rowtype;
  policy_value time_off_policies%rowtype;
  balance_value time_off_balances%rowtype;
  used_days numeric(10,1);
  available_days numeric(10,1);
  leave_year_value integer;
begin
  select * into request_value
  from time_off_requests
  where time_off_requests.id = p_request_id
  for update;
  if not found then raise exception 'TIME_OFF_REQUEST_NOT_FOUND'; end if;
  if request_value.status <> 'pending' then raise exception 'TIME_OFF_REQUEST_ALREADY_DECIDED'; end if;
  if request_value.requester_id = p_reviewer_id then raise exception 'TIME_OFF_SELF_APPROVAL_FORBIDDEN'; end if;

  select * into policy_value
  from time_off_policies
  where code = request_value.policy_code and is_active;
  if not found then raise exception 'TIME_OFF_POLICY_NOT_FOUND'; end if;
  leave_year_value := extract(year from request_value.start_date);

  if policy_value.counts_toward_balance then
    insert into time_off_balances (account_id, policy_code, leave_year)
    values (request_value.requester_id, request_value.policy_code, leave_year_value)
    on conflict (account_id, policy_code, leave_year) do nothing;

    select * into balance_value
    from time_off_balances
    where account_id = request_value.requester_id
      and policy_code = request_value.policy_code
      and leave_year = leave_year_value
    for update;

    select coalesce(sum(approved_request.total_days), 0) into used_days
    from time_off_requests as approved_request
    where approved_request.requester_id = request_value.requester_id
      and approved_request.policy_code = request_value.policy_code
      and approved_request.status = 'approved'
      and approved_request.start_date >= make_date(leave_year_value, 1, 1)
      and approved_request.end_date <= make_date(leave_year_value, 12, 31);
    available_days := coalesce(balance_value.entitlement_days, policy_value.annual_allowance)
      + balance_value.adjustment_days - used_days;
    if request_value.total_days > available_days then
      raise exception 'TIME_OFF_INSUFFICIENT_BALANCE';
    end if;
  end if;

  update time_off_requests
  set status = 'approved',
      reviewer_id = p_reviewer_id,
      reviewer_note = nullif(btrim(coalesce(p_reviewer_note, '')), ''),
      reviewed_at = now(),
      updated_at = now()
  where time_off_requests.id = p_request_id
  returning time_off_requests.id, time_off_requests.status, time_off_requests.total_days
  into id, status, total_days;
  return next;
end;
$$;

revoke all on function approve_time_off_request(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function approve_time_off_request(uuid, uuid, text)
  to service_role;

-- Atomically updates the running balance and retains an immutable monthly
-- adjustment record. Authorization is enforced by the Next.js API boundary.
create or replace function adjust_time_off_balance(
  p_account_id uuid,
  p_policy_code text,
  p_leave_year integer,
  p_delta_days numeric,
  p_effective_month date,
  p_note text,
  p_actor_id uuid
) returns table (adjustment_id uuid, adjustment_days numeric, balance_adjustment_days numeric)
language plpgsql security definer set search_path = public as $$
declare
  policy_value time_off_policies%rowtype;
  new_adjustment_id uuid;
  new_balance_adjustment numeric(6,1);
begin
  if p_delta_days is null or p_delta_days = 0 or p_delta_days < -366 or p_delta_days > 366 then
    raise exception 'TIME_OFF_INVALID_ADJUSTMENT';
  end if;
  if p_leave_year < 2020 or p_leave_year > 2200
    or p_effective_month is null
    or p_effective_month <> date_trunc('month', p_effective_month)::date
    or extract(year from p_effective_month) <> p_leave_year then
    raise exception 'TIME_OFF_INVALID_EFFECTIVE_MONTH';
  end if;

  select * into policy_value
  from time_off_policies
  where code = p_policy_code and is_active;
  if not found or not policy_value.counts_toward_balance then
    raise exception 'TIME_OFF_POLICY_NOT_ADJUSTABLE';
  end if;
  if not exists (select 1 from portal_account where id = p_account_id and is_active)
    or not exists (select 1 from portal_account where id = p_actor_id and is_active) then
    raise exception 'TIME_OFF_ACCOUNT_NOT_FOUND';
  end if;

  insert into time_off_balances (account_id, policy_code, leave_year, adjustment_days)
  values (p_account_id, p_policy_code, p_leave_year, p_delta_days)
  on conflict (account_id, policy_code, leave_year) do update set
    adjustment_days = time_off_balances.adjustment_days + excluded.adjustment_days,
    updated_at = now()
  returning adjustment_days into new_balance_adjustment;

  insert into time_off_balance_adjustments
    (account_id, policy_code, leave_year, effective_month, delta_days, note, created_by_id)
  values
    (p_account_id, p_policy_code, p_leave_year, p_effective_month, p_delta_days,
      nullif(btrim(coalesce(p_note, '')), ''), p_actor_id)
  returning id into new_adjustment_id;

  return query select new_adjustment_id, p_delta_days, new_balance_adjustment;
end;
$$;

revoke all on function adjust_time_off_balance(uuid, text, integer, numeric, date, text, uuid)
  from public, anon, authenticated;
grant execute on function adjust_time_off_balance(uuid, text, integer, numeric, date, text, uuid)
  to service_role;

-- Health State Licensing Map (rollouts 2026-11-14-health-licensing*.sql).
-- Sản phẩm = table_column scope 'licensing' (multiselect); hãng = option của cột đó.
create table if not exists licensing_appointments (
  id uuid primary key default gen_random_uuid(),
  state_code text not null check (state_code ~ '^[A-Z]{2}$'),
  option_id uuid not null references table_column_option(id),
  status text not null default 'active' check (status in ('active', 'pending', 'terminated')),
  appointed_on date,
  note text check (note is null or length(note) <= 1000),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid references portal_account(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references portal_account(id),
  deleted_at timestamptz
);
create unique index if not exists licensing_appointments_state_option_key
  on licensing_appointments (state_code, option_id) where deleted_at is null;
create index if not exists licensing_appointments_state_idx
  on licensing_appointments (state_code) where deleted_at is null;
create index if not exists licensing_appointments_option_idx on licensing_appointments (option_id);

create table if not exists licensing_appointment_agents (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references licensing_appointments(id) on delete cascade,
  account_id uuid not null references portal_account(id) on delete restrict,
  appointed_on date,
  unique (appointment_id, account_id)
);
create index if not exists licensing_appointment_agents_account_idx
  on licensing_appointment_agents (account_id);

create table if not exists licensing_events (
  id bigint generated always as identity primary key,
  appointment_id uuid references licensing_appointments(id) on delete set null,
  product_key text,
  state_code text,
  action text not null check (action in (
    'appointment.import', 'appointment.create', 'appointment.update', 'appointment.delete',
    'products.update')),
  before jsonb,
  after jsonb,
  actor_id uuid references portal_account(id),
  created_at timestamptz not null default now()
);
create index if not exists licensing_events_state_idx on licensing_events (state_code, id desc);

alter table licensing_appointments enable row level security;
alter table licensing_appointment_agents enable row level security;
alter table licensing_events enable row level security;

-- 5. Option hợp lệ cho licensing: còn hoạt động, thuộc cột multiselect còn hoạt động.
create or replace function public.licensing_option_column(p_option_id uuid)
returns table_column
language sql stable security definer set search_path = public as $$
  select c.*
  from table_column_option o
  join table_column c on c.id = o.column_id
  where o.id = p_option_id
    and o.archived_at is null
    and c.archived_at is null
    and c.scope = 'licensing'
    and c.type = 'multiselect'
$$;

-- Ảnh chụp cho lịch sử: giữ khoá carrier / product_key như bản cũ để mọi dòng
-- lịch sử (cũ lẫn mới) đọc cùng một cách.
create or replace function public.licensing_appointment_snapshot(p_id uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'carrier', o.label, 'option_id', a.option_id, 'state_code', a.state_code, 'product_key', c.key,
    'status', a.status, 'appointed_on', a.appointed_on, 'note', a.note,
    'agents', coalesce((
      select jsonb_agg(jsonb_build_object('account_id', x.account_id, 'appointed_on', x.appointed_on)
                       order by x.account_id)
      from licensing_appointment_agents x where x.appointment_id = a.id), '[]'::jsonb))
  from licensing_appointments a
  join table_column_option o on o.id = a.option_id
  join table_column c on c.id = o.column_id
  where a.id = p_id
$$;

-- Thêm / sửa chi tiết một appointment. p_id null = thêm (cần p_state_code + p_option_id).
-- Sửa thì bang và hãng giữ nguyên: đổi hãng = bỏ chọn ở ô sản phẩm rồi chọn hãng khác.
create or replace function public.licensing_save_appointment(
  p_id uuid, p_state_code text, p_option_id uuid, p_status text,
  p_appointed_on date, p_note text, p_agents jsonb, p_actor uuid
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_before jsonb;
  v_column table_column;
begin
  if p_id is not null then
    perform 1 from licensing_appointments where id = p_id and deleted_at is null for update;
    if not found then raise exception 'LICENSING_NOT_FOUND'; end if;
    v_before := public.licensing_appointment_snapshot(p_id);
    update licensing_appointments set
      status = p_status, appointed_on = p_appointed_on, note = nullif(btrim(coalesce(p_note, '')), ''),
      updated_at = now(), updated_by = p_actor
    where id = p_id
    returning id into v_id;
  else
    select * into v_column from public.licensing_option_column(p_option_id);
    if v_column.id is null then raise exception 'LICENSING_OPTION_NOT_FOUND'; end if;
    insert into licensing_appointments (state_code, option_id, status, appointed_on, note, created_by, updated_by)
    values (p_state_code, p_option_id, p_status, p_appointed_on, nullif(btrim(coalesce(p_note, '')), ''),
            p_actor, p_actor)
    returning id into v_id;
  end if;

  delete from licensing_appointment_agents where appointment_id = v_id;
  insert into licensing_appointment_agents (appointment_id, account_id, appointed_on)
  select v_id, (e->>'account_id')::uuid, nullif(e->>'appointed_on', '')::date
  from jsonb_array_elements(coalesce(p_agents, '[]'::jsonb)) e;

  insert into licensing_events (appointment_id, product_key, state_code, action, before, after, actor_id)
  select v_id, s->>'product_key', s->>'state_code',
         case when p_id is null then 'appointment.create' else 'appointment.update' end,
         v_before, s, p_actor
  from (select public.licensing_appointment_snapshot(v_id) as s) t;
  return v_id;
exception when unique_violation then
  raise exception 'LICENSING_DUPLICATE_CARRIER';
end $$;

-- Lưu các ô chọn nhiều của một bang: p_selection = {"<column_id>": ["<option_id>", …], …}.
-- Chỉ đụng các cột có trong p_selection. Hãng mới → appointment Active; hãng bỏ
-- chọn → xoá mềm (giữ lịch sử). Trả về số dòng thêm / bỏ.
create or replace function public.licensing_save_state(p_state_code text, p_selection jsonb, p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_column_id uuid;
  v_ids uuid[];
  v_row record;
  v_new uuid;
  v_added int := 0;
  v_removed int := 0;
begin
  for v_column_id, v_ids in
    select key::uuid, coalesce(array(select jsonb_array_elements_text(value)::uuid), '{}')
    from jsonb_each(coalesce(p_selection, '{}'::jsonb))
  loop
    if not exists (select 1 from table_column where id = v_column_id and scope = 'licensing'
                   and type = 'multiselect' and archived_at is null) then
      raise exception 'LICENSING_PRODUCT_NOT_FOUND';
    end if;
    -- Kiểm trước khi đổi gì: mọi option phải còn hoạt động và thuộc đúng cột này.
    if exists (select 1 from unnest(v_ids) as want(option_id)
               where not exists (select 1 from table_column_option o
                                 where o.id = want.option_id and o.column_id = v_column_id
                                   and o.archived_at is null)) then
      raise exception 'LICENSING_OPTION_NOT_FOUND';
    end if;

    -- bỏ chọn
    for v_row in
      select a.id from licensing_appointments a
      join table_column_option o on o.id = a.option_id
      where a.state_code = p_state_code and a.deleted_at is null
        and o.column_id = v_column_id and not (a.option_id = any(v_ids))
      for update of a
    loop
      insert into licensing_events (appointment_id, product_key, state_code, action, before, actor_id)
      select v_row.id, s->>'product_key', p_state_code, 'appointment.delete', s, p_actor
      from (select public.licensing_appointment_snapshot(v_row.id) as s) t;
      update licensing_appointments set deleted_at = now(), updated_at = now(), updated_by = p_actor
      where id = v_row.id;
      v_removed := v_removed + 1;
    end loop;

    -- chọn thêm
    for v_row in
      select o.id as option_id from table_column_option o
      where o.column_id = v_column_id and o.archived_at is null and o.id = any(v_ids)
        and not exists (select 1 from licensing_appointments a
                        where a.state_code = p_state_code and a.option_id = o.id and a.deleted_at is null)
    loop
      insert into licensing_appointments (state_code, option_id, status, created_by, updated_by)
      values (p_state_code, v_row.option_id, 'active', p_actor, p_actor)
      returning id into v_new;
      insert into licensing_events (appointment_id, product_key, state_code, action, after, actor_id)
      select v_new, s->>'product_key', p_state_code, 'appointment.create', s, p_actor
      from (select public.licensing_appointment_snapshot(v_new) as s) t;
      v_added := v_added + 1;
    end loop;

  end loop;
  return jsonb_build_object('added', v_added, 'removed', v_removed);
end $$;

-- Xoá mềm một appointment (từ dialog chi tiết). Snapshot đã có carrier / product_key.
create or replace function public.licensing_delete_appointment(p_id uuid, p_actor uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_snap jsonb;
begin
  perform 1 from licensing_appointments where id = p_id and deleted_at is null for update;
  if not found then raise exception 'LICENSING_NOT_FOUND'; end if;
  v_snap := public.licensing_appointment_snapshot(p_id);
  insert into licensing_events (appointment_id, product_key, state_code, action, before, actor_id)
  values (p_id, v_snap->>'product_key', v_snap->>'state_code', 'appointment.delete', v_snap, p_actor);
  update licensing_appointments set deleted_at = now(), updated_at = now(), updated_by = p_actor where id = p_id;
end $$;

revoke all on function public.licensing_option_column(uuid) from public, anon, authenticated;
revoke all on function public.licensing_appointment_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.licensing_save_appointment(uuid, text, uuid, text, date, text, jsonb, uuid)
  from public, anon, authenticated;
revoke all on function public.licensing_save_state(text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.licensing_delete_appointment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.licensing_save_appointment(uuid, text, uuid, text, date, text, jsonb, uuid) to service_role;
grant execute on function public.licensing_save_state(text, jsonb, uuid) to service_role;
grant execute on function public.licensing_delete_appointment(uuid, uuid) to service_role;

-- Staff Performance Dashboard (rollouts 2026-12-12-staff-performance.sql,
-- -overview.sql, -cohort.sql). Trả từng enrollment / task; trang tự lọc theo ngày
-- được thêm và tự tính số. Phân loại stage do TypeScript (lib/staff-performance) truyền vào.
-- Ai đang được giao task lúc p_at. Không có chu kỳ giao nào phủ thời điểm đó
-- (task cũ trước khi có task_assignment_cycles) thì dùng assignee_email.
create or replace function public.staff_perf_task_owners(p_task uuid, p_at timestamptz, p_fallback text)
returns setof text
language sql stable
set search_path = public
as $$
  with owners as (
    select distinct lower(c.email) as email
    from task_assignment_cycles c
    where c.task_id = p_task
      and c.assigned_at <= p_at
      and (c.unassigned_at is null or c.unassigned_at >= p_at)
  )
  select email from owners
  union all
  select lower(p_fallback) where p_fallback is not null and not exists (select 1 from owners);
$$;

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
revoke all on function public.staff_perf_task_owners(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.staff_perf_task_owners(uuid, timestamptz, text) to service_role;


-- SECURITY DEFINER ACL — must remain the LAST executable block in this file.
-- ---------------------------------------------------------------------------
-- All SECURITY DEFINER routines in this schema are server-only RPCs. Their
-- callers perform authentication/authorization in Next.js before using the
-- service-role client; leaving the default PUBLIC EXECUTE grant would expose
-- privileged writes (or protected metadata reads) through PostgREST's RPC
-- endpoint and bypass that application boundary.
--
-- This sweep is positional: it protects every SECURITY DEFINER routine that
-- exists when it runs. It previously sat mid-file, so patch_enrollment_atomic,
-- create_enrollment_atomic, archive_enrollment_atomic and
-- enrollment_touch_activity -- all defined below that point -- were reachable
-- by `authenticated` after a first apply. Do not move this block upwards, and
-- do not append executable statements after it.
do $$
declare
  routine record;
begin
  for routine in
    select p.oid::regprocedure::text as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
  loop
    execute format(
      'revoke all on function %s from public, anon, authenticated',
      routine.signature
    );
    execute format(
      'grant execute on function %s to service_role',
      routine.signature
    );
  end loop;
end
$$;

-- Slack Bot (rollout 2026-11-14-slack-bot-users.sql).
-- =====================================================================
-- Slack Bot (2026-11-14): danh sách người được dùng Slack bot ở #agent_portal
-- và quyền portal quản lý danh sách đó.
--
--   slack_bot.manage  "Slack Bot - Manage"  (mới)  — mở trang /slack-bot
--
-- Quyền dùng bot cấp THEO NGƯỜI (bảng slack_bot_users), không theo role:
-- mỗi account chỉ có đúng một role, và còn phải cấp cho email ngoài portal.
-- Không tick gì = Ask only. Change access / Edit code / Approve bắt buộc gắn
-- account portal.
--
-- Chạy TRƯỚC khi deploy code. Idempotent.
-- =====================================================================


insert into permissions (key, label, description, group_key, group_label, sort_order)
values (
  'slack_bot.manage',
  'Slack Bot - Manage',
  'Choose who can use the Slack bot in #agent_portal and what each person can ask it to do.',
  'slack_bot',
  'Slack Bot',
  100
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  group_key = excluded.group_key,
  group_label = excluded.group_label,
  sort_order = excluded.sort_order;

-- Cấp cho các role đang có Role Manager (hiện chỉ Admin), như các quyền quản trị khác.
insert into role_permissions (role_id, permission_key)
select distinct rp.role_id, 'slack_bot.manage'
from role_permissions rp
where rp.permission_key = 'management.role_manager'
on conflict do nothing;

create table if not exists public.slack_bot_users (
  id uuid primary key default gen_random_uuid(),
  slack_email text not null,
  portal_account_id uuid references public.portal_account(id) on delete cascade,
  can_diagnose boolean not null default false,
  can_change_access boolean not null default false,
  can_edit_code boolean not null default false,
  can_approve boolean not null default false,
  note text,
  created_by_email text not null,
  updated_by_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint slack_bot_users_email_shape check (slack_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint slack_bot_users_linked_for_write check (
    portal_account_id is not null
    or not (can_change_access or can_edit_code or can_approve)
  )
);

create unique index if not exists slack_bot_users_email_key
  on public.slack_bot_users (lower(btrim(slack_email)));
create index if not exists slack_bot_users_account_idx
  on public.slack_bot_users (portal_account_id);

alter table public.slack_bot_users enable row level security;
revoke all on table public.slack_bot_users from anon, authenticated;



-- Fail-closed invariant. A positional sweep cannot defend itself against a
-- function appended below it, so assert the end state instead. This turns the
-- next occurrence from a silent authorization hole into a failed deploy.
-- Note this is a ratchet, not a gate: it catches a stray function on the NEXT
-- apply, not the one that introduced it. Anyone adding a SECURITY DEFINER
-- function must still write its revoke/grant pair at the definition site.
do $$
declare leaked text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text)
    into leaked
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef
    and (has_function_privilege('authenticated', p.oid, 'execute')
      or has_function_privilege('anon', p.oid, 'execute'));

  if leaked is not null then
    raise exception
      'SECURITY DEFINER functions are still executable by anon/authenticated: %. '
      'Move the ACL sweep below every function definition.', leaked;
  end if;
end
$$;
