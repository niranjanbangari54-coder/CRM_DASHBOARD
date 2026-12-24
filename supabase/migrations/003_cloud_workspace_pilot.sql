-- BusinessFlow 360 AI — phase 1 cloud pilot
-- Prerequisites: successful 001_businessflow_foundation and 002_api_permissions.
-- Execute once in the dedicated businessflow-360-ai Supabase project.
-- This migration preserves existing records and narrows direct write privileges.
begin;

alter table public.workspace_data
  add column if not exists revision integer not null default 1;
alter table public.workspace_data
  add constraint bf_workspace_revision_positive check (revision > 0);

-- Initialize any workspace created during prior testing.
insert into public.workspace_data(workspace_id, payload, revision)
select w.id, '{}'::jsonb, 1 from public.workspaces w
where not exists (select 1 from public.workspace_data d where d.workspace_id=w.id);

create schema if not exists bf_private;
revoke all on schema bf_private from public, anon, authenticated;
grant usage on schema bf_private to authenticated;

create or replace function bf_private.is_owner(p_workspace uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspaces w
    join public.workspace_members m on m.workspace_id=w.id
    where w.id=p_workspace
      and w.created_by=(select auth.uid())
      and m.user_id=(select auth.uid())
      and m.role='owner'
  );
$$;
revoke all on function bf_private.is_owner(uuid) from public, anon, authenticated;
grant execute on function bf_private.is_owner(uuid) to authenticated;

-- Replace prior broad workspace access: owner-only pilot, not delegated team roles.
drop policy if exists "Members can read workspaces" on public.workspaces;
drop policy if exists "Users can create their own workspaces" on public.workspaces;
drop policy if exists "Owners and admins can update workspaces" on public.workspaces;
drop policy if exists "Members can read membership" on public.workspace_members;
drop policy if exists "Members can read business records" on public.workspace_data;
drop policy if exists "Editors can insert business records" on public.workspace_data;
drop policy if exists "Editors can update business records" on public.workspace_data;

create policy "BF owner reads own workspace"
on public.workspaces for select to authenticated
using (bf_private.is_owner(id));

create policy "BF owner reads own workspace membership"
on public.workspace_members for select to authenticated
using (user_id=(select auth.uid()) and bf_private.is_owner(workspace_id));

create policy "BF owner reads own data"
on public.workspace_data for select to authenticated
using (bf_private.is_owner(workspace_id));

revoke all on table public.workspaces, public.workspace_members, public.workspace_data
from public, anon, authenticated;
grant select on table public.workspaces, public.workspace_members, public.workspace_data to authenticated;

-- Retire the old exposed membership helper functions and direct trigger execution.
revoke all on function public.is_workspace_member(uuid) from public, anon, authenticated;
revoke all on function public.can_edit_workspace(uuid) from public, anon, authenticated;
revoke all on function public.add_workspace_owner() from public, anon, authenticated;
revoke all on function public.prevent_creator_change() from public, anon, authenticated;

-- Validate the shape and size of the versioned workspace document.
-- All financial calculations and the activity list remain client-managed pilot data.
-- Real payments, plan entitlements and audit records will need separate trusted tables.
create or replace function bf_private.validate_workspace(
  p_name text, p_industry text, p_country text, p_currency text, p_payload jsonb
) returns void
language plpgsql
set search_path = ''
as $$
declare
  k text;
  allowed_arrays constant text[] := array[
    'products','customers','sales','expenses','moves','leads','suppliers',
    'purchases','team','campaigns','workflows','tasks','audit'
  ];
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 120
     or p_industry is null or length(btrim(p_industry)) not between 1 and 100
     or p_country is null or length(btrim(p_country)) not between 1 and 100
     or p_currency is null or p_currency not in ('USD','GBP','EUR','CAD','AUD','AED','SGD','INR','JPY','NZD') then
    raise exception 'Invalid business name, industry, country or currency';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or octet_length(p_payload::text) > 5000000 then
    raise exception 'Workspace payload is invalid or exceeds the 5 MB pilot limit';
  end if;
  foreach k in array allowed_arrays loop
    if not (p_payload ? k) or jsonb_typeof(p_payload->k) <> 'array' then
      raise exception 'Invalid workspace list: %', k;
    end if;
  end loop;
  if jsonb_typeof(p_payload->'gateways') is distinct from 'object' then
    raise exception 'Gateway setup flags must be an object';
  end if;
  if exists (select 1 from jsonb_object_keys(p_payload) x(key)
             where not (x.key=any(allowed_arrays)) and x.key<>'gateways') then
    raise exception 'Unsupported workspace payload field';
  end if;
  if exists (select 1 from jsonb_each(p_payload->'gateways') x
             where x.key not in ('Stripe','PayPal','Razorpay','Square')
                or jsonb_typeof(x.value)<>'boolean') then
    raise exception 'Gateway flags cannot contain credentials or payment details';
  end if;
end;
$$;
revoke all on function bf_private.validate_workspace(text,text,text,text,jsonb)
from public, anon, authenticated;

-- Narrow, deliberately exposed RPC: signed-in account creates its own workspace.
-- Ownership cannot be chosen by the browser; the earlier trigger creates membership.
create or replace function public.bf_create_workspace(
  p_workspace uuid, p_name text, p_industry text, p_country text,
  p_currency text, p_payload jsonb
) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or p_workspace is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  perform bf_private.validate_workspace(p_name,p_industry,p_country,p_currency,p_payload);
  insert into public.workspaces(id,name,industry,country,currency,created_by)
  values(p_workspace,btrim(p_name),btrim(p_industry),btrim(p_country),p_currency,v_user);
  insert into public.workspace_data(workspace_id,payload,revision,updated_at)
  values(p_workspace,p_payload,1,now());
  return 1;
end;
$$;

-- Narrow RPC: only the owning authenticated user can save, and only against the
-- exact revision that was last loaded. Metadata and records commit together.
create or replace function public.bf_save_workspace(
  p_workspace uuid, p_name text, p_industry text, p_country text,
  p_currency text, p_payload jsonb, p_expected_revision integer
) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_revision integer;
  v_currency text;
  v_old jsonb;
begin
  if (select auth.uid()) is null or not bf_private.is_owner(p_workspace) then
    raise exception 'Workspace access denied' using errcode='42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Invalid workspace revision';
  end if;
  perform bf_private.validate_workspace(p_name,p_industry,p_country,p_currency,p_payload);
  select w.currency into v_currency from public.workspaces w where w.id=p_workspace for update;
  select d.payload into v_old from public.workspace_data d
  where d.workspace_id=p_workspace and d.revision=p_expected_revision for update;
  if not found then
    raise exception 'Workspace changed in another session. Reload before saving.' using errcode='40001';
  end if;
  if v_currency<>p_currency and (
    coalesce(jsonb_array_length(v_old->'products'),0)>0 or
    coalesce(jsonb_array_length(v_old->'sales'),0)>0 or
    coalesce(jsonb_array_length(v_old->'expenses'),0)>0 or
    coalesce(jsonb_array_length(v_old->'leads'),0)>0
  ) then
    raise exception 'Currency cannot change once monetary records exist';
  end if;
  update public.workspace_data
  set payload=p_payload, revision=revision+1, updated_at=now()
  where workspace_id=p_workspace and revision=p_expected_revision
  returning revision into v_revision;
  if not found then
    raise exception 'Workspace changed in another session. Reload before saving.' using errcode='40001';
  end if;
  update public.workspaces
  set name=btrim(p_name), industry=btrim(p_industry), country=btrim(p_country), currency=p_currency
  where id=p_workspace;
  return v_revision;
end;
$$;

revoke all on function public.bf_create_workspace(uuid,text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.bf_create_workspace(uuid,text,text,text,text,jsonb) to authenticated;
grant execute on function public.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) to authenticated;

notify pgrst, 'reload schema';
commit;
