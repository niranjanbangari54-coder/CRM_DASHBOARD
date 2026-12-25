-- BusinessFlow 360 AI — Phase 2A: subscription catalog and pilot trial.
-- Requires successful 003_cloud_workspace_pilot.sql. Run once.
-- Additive only: no changes to Phase 1 workspaces, records or access.
-- No billing, paid entitlements or automatic charges. Trial expiry does not lock pilot data.
begin;

create table bf_private.subscription_plans (
  code text primary key check (code in ('starter','professional','business')),
  label text not null,
  monthly_price_cents integer not null check (monthly_price_cents > 0),
  currency text not null default 'USD' check (currency = 'USD')
);
insert into bf_private.subscription_plans(code,label,monthly_price_cents) values
  ('starter','Starter',2900),('professional','Professional',7900),('business','Business',14900);

-- One Starter pilot trial per authenticated business owner, tied to one workspace.
-- No client-controlled timestamps or paid status, and no reset through client APIs.
create table bf_private.subscription_trials (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint trial_duration check (expires_at = started_at + interval '336 hours')
);

alter table bf_private.subscription_plans enable row level security;
alter table bf_private.subscription_trials enable row level security;
revoke all on table bf_private.subscription_plans,bf_private.subscription_trials
  from public, anon, authenticated;

-- Definer required to expose a limited owner-checked view of private records.
create or replace function public.bf_subscription_status(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_trial bf_private.subscription_trials%rowtype;
  v_status text;
  v_plans jsonb;
begin
  if v_user is null or not bf_private.is_owner(p_workspace) then
    raise exception 'Workspace access denied' using errcode='42501';
  end if;
  select * into v_trial from bf_private.subscription_trials where owner_id=v_user;
  if not found then
    v_status := 'not_started';
  elsif v_trial.workspace_id <> p_workspace then
    v_status := 'used_elsewhere';
    -- Never send another workspace identifier or its trial timestamps.
    v_trial := null;
  elsif v_trial.expires_at <= now() then
    v_status := 'expired';
  else
    v_status := 'trialing';
  end if;
  select jsonb_agg(jsonb_build_object('code',code,'label',label,
    'monthly_price_cents',monthly_price_cents,'currency',currency)
    order by monthly_price_cents) into v_plans from bf_private.subscription_plans;
  return jsonb_build_object('mode','pilot','status',v_status,'plans',v_plans,
    'started_at',v_trial.started_at,'expires_at',v_trial.expires_at,'server_now',now());
end;
$$;

-- Idempotent for the same workspace: retries and parallel calls cannot extend the trial.
-- Another workspace belonging to this account cannot start another trial.
create or replace function public.bf_start_subscription_trial(p_workspace uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_now timestamptz := now();
begin
  if v_user is null or not bf_private.is_owner(p_workspace) then
    raise exception 'Workspace access denied' using errcode='42501';
  end if;
  insert into bf_private.subscription_trials(owner_id,workspace_id,started_at,expires_at)
  values(v_user,p_workspace,v_now,v_now+interval '336 hours')
  on conflict (owner_id) do nothing;
  return public.bf_subscription_status(p_workspace);
end;
$$;

revoke all on function public.bf_subscription_status(uuid) from public, anon, authenticated;
revoke all on function public.bf_start_subscription_trial(uuid) from public, anon, authenticated;
grant execute on function public.bf_subscription_status(uuid) to authenticated;
grant execute on function public.bf_start_subscription_trial(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
