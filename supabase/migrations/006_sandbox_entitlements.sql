-- Phase 2D: disposable local sandbox only. DO NOT run this in hosted Supabase.
-- The existing 001-005 migrations remain unchanged. No production rollout.
begin;

alter table bf_private.paypal_sandbox_checkouts add column last_payment_at timestamptz;
-- Old monthly evidence lacks a reliable payment timestamp: require a fresh verified
-- result before granting access. Never infer paid access from a legacy row.
alter table bf_private.paypal_sandbox_checkouts drop constraint paypal_sandbox_checkouts_status_check;
alter table bf_private.paypal_sandbox_checkouts add constraint paypal_sandbox_checkouts_status_check
  check (status in ('pending','confirmed','cancelled','review'));
alter table bf_private.paypal_sandbox_checkouts add constraint cancelled_monthly_only
  check (status <> 'cancelled' or billing_mode='monthly');

-- Revoke the old signature, which does not carry payment provenance.
drop function public.bf_sandbox_record(uuid,text,text,text,timestamptz,text,text);
create function public.bf_sandbox_record(p_checkout uuid,p_provider text,p_status text,
  p_payment text,p_paid_through timestamptz,p_last_payment_at timestamptz,
  p_event text default null,p_event_type text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v bf_private.paypal_sandbox_checkouts%rowtype;
  v_workspace uuid;
  inserted integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_status is null or p_status not in ('pending','confirmed','cancelled','review') then raise exception 'Invalid status'; end if;
  select workspace_id into v_workspace from bf_private.paypal_sandbox_checkouts where id=p_checkout and provider_id=p_provider;
  if not found then raise exception 'Unknown provider checkout'; end if;
  -- Same lock order as guarded workspace writes: revoke and save serialize.
  perform 1 from public.workspaces where id=v_workspace for update;
  select * into v from bf_private.paypal_sandbox_checkouts where id=p_checkout and provider_id=p_provider for update;
  if not found then raise exception 'Unknown provider checkout'; end if;
  if p_event is not null then
    if length(p_event) not between 1 and 128 or p_event_type is null or length(p_event_type) not between 1 and 128 then raise exception 'Invalid event'; end if;
    insert into bf_private.paypal_sandbox_events(event_id,checkout_id,event_type)
    values(p_event,v.id,p_event_type) on conflict(event_id) do nothing;
    get diagnostics inserted=row_count;
    if inserted=0 then
      if not exists(select 1 from bf_private.paypal_sandbox_events where event_id=p_event and checkout_id=v.id and event_type=p_event_type) then
        raise exception 'Conflicting event identity';
      end if;
      return to_jsonb(v);
    end if;
  end if;
  -- Risk events always win, even after cancellation. Review never self-clears.
  if v.status='review' then return to_jsonb(v); end if;
  if p_status='review' then
    update bf_private.paypal_sandbox_checkouts set status='review',paid_through=null,updated_at=v_now
      where id=v.id returning * into v;
    return to_jsonb(v);
  end if;
  -- Ordinary cancellation cannot establish or extend a paid period.
  if p_status='cancelled' then
    if v.billing_mode<>'monthly' then raise exception 'Cancellation requires monthly subscription'; end if;
    update bf_private.paypal_sandbox_checkouts set status='cancelled',
      paid_through=case when last_payment_at is not null then paid_through else null end,updated_at=v_now
      where id=v.id returning * into v;
    return to_jsonb(v);
  end if;
  if v.status='cancelled' or (v.status='confirmed' and p_status='pending') then return to_jsonb(v); end if;
  if p_status='confirmed' and v.billing_mode='monthly' then
    if p_last_payment_at is null or p_paid_through is null
      or not isfinite(p_last_payment_at) or not isfinite(p_paid_through)
      or p_last_payment_at < v.created_at-interval '5 minutes'
      or p_last_payment_at > v_now+interval '5 minutes'
      or p_paid_through<=p_last_payment_at or p_paid_through>p_last_payment_at+interval '32 days'
    then raise exception 'Invalid monthly payment evidence'; end if;
    -- A duplicate/older payment cannot extend the period, regardless of a changed next billing date.
    if v.last_payment_at is not null and p_last_payment_at<=v.last_payment_at then
      return to_jsonb(v);
    end if;
    -- Fresh payment for a shorter period is ambiguous, so fail closed.
    if v.last_payment_at is not null and p_paid_through<=v.paid_through then
      update bf_private.paypal_sandbox_checkouts set status='review',paid_through=null,updated_at=v_now where id=v.id returning * into v;
      return to_jsonb(v);
    end if;
    update bf_private.paypal_sandbox_checkouts set status='confirmed',last_payment_at=p_last_payment_at,
      paid_through=p_paid_through,updated_at=v_now where id=v.id returning * into v;
  elsif v.billing_mode='one_time' then
    if p_payment is not null and v.payment_id is not null and v.payment_id<>p_payment then raise exception 'Different payment already recorded'; end if;
    update bf_private.paypal_sandbox_checkouts set status=p_status,payment_id=coalesce(p_payment,payment_id),
      updated_at=v_now where id=v.id returning * into v;
  end if;
  return to_jsonb(v);
end;
$$;
revoke all on function public.bf_sandbox_record(uuid,text,text,text,timestamptz,timestamptz,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bf_sandbox_record(uuid,text,text,text,timestamptz,timestamptz,text,text) to service_role;

-- Authoritative workspace entitlement, computed from private records and the DB clock.
-- Risk/cancelled/expired payment states cannot fall back to an unused or active trial.
create function bf_private.entitlement(p_workspace uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_now timestamptz := clock_timestamp();
  c bf_private.paypal_sandbox_checkouts%rowtype;
  t bf_private.subscription_trials%rowtype;
  v_owner uuid;
  v_state text := 'not_started';
  v_plan text;
  v_until timestamptz;
  v_write boolean := false;
begin
  select created_by into v_owner from public.workspaces where id=p_workspace;
  select * into c from bf_private.paypal_sandbox_checkouts where workspace_id=p_workspace and owner_id=v_owner;
  if c.status='review' then v_state:='review';
  elsif c.billing_mode='monthly' and c.status in ('confirmed','cancelled') then
    v_plan:=c.plan_code;
    if c.last_payment_at is not null then v_until:=c.paid_through; end if;
    if v_until>v_now then
      v_state:=case when c.status='cancelled' then 'cancelled_paid' else 'paid' end;
      v_write:=true;
    else v_state:=case when c.status='cancelled' then 'cancelled_expired' else 'paid_expired' end;
    end if;
  elsif c.status='confirmed' and c.billing_mode='one_time' then
    -- The lifetime policy is not approved; do not grant one-time entitlement.
    v_state:='unsupported_payment';
  else
    select * into t from bf_private.subscription_trials where owner_id=v_owner;
    if found then
      if t.workspace_id<>p_workspace then v_state:='used_elsewhere';
      else
        v_plan:='starter';v_until:=t.expires_at;
        if v_until>v_now then v_state:='trialing';v_write:=true;
        else v_state:='trial_expired'; end if;
      end if;
    elsif c.status='pending' then v_state:='pending';
    end if;
  end if;
  return jsonb_build_object('mode','sandbox_entitlements','state',v_state,'plan',v_plan,
     'can_write',v_write,'access_until',v_until,'server_now',v_now);
end;
$$;
revoke all on function bf_private.entitlement(uuid) from public,anon,authenticated,service_role;

create function public.bf_workspace_entitlement(p_workspace uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  if not bf_private.is_owner(p_workspace) then raise exception 'Workspace access denied' using errcode='42501'; end if;
  return bf_private.entitlement(p_workspace);
end;
$$;
revoke all on function public.bf_workspace_entitlement(uuid) from public,anon,authenticated,service_role;
grant execute on function public.bf_workspace_entitlement(uuid) to authenticated;

-- Existing direct table writes remain denied by migration 003. Move original
-- privileged functions out of the exposed schema, then wrap the only write RPCs.
alter function public.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) set schema bf_private;
revoke all on function bf_private.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) from public,anon,authenticated,service_role;
create function public.bf_save_workspace(p_workspace uuid,p_name text,p_industry text,p_country text,
  p_currency text,p_payload jsonb,p_expected_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
begin
  if not bf_private.is_owner(p_workspace) then raise exception 'Workspace access denied' using errcode='42501'; end if;
  perform 1 from public.workspaces where id=p_workspace for update;
  if (bf_private.entitlement(p_workspace)->>'can_write') is distinct from 'true' then
    raise exception 'Workspace is read-only: active paid access or trial required' using errcode='42501';
  end if;
  return bf_private.bf_save_workspace(p_workspace,p_name,p_industry,p_country,p_currency,p_payload,p_expected_revision);
end;
$$;
revoke all on function public.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.bf_save_workspace(uuid,text,text,text,text,jsonb,integer) to authenticated;

-- Prevent an expired account from bypassing the write gate by creating populated workspaces.
-- Allow blank onboarding so the owner can view billing and start their single trial.
alter function public.bf_create_workspace(uuid,text,text,text,text,jsonb) set schema bf_private;
revoke all on function bf_private.bf_create_workspace(uuid,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
create function public.bf_create_workspace(p_workspace uuid,p_name text,p_industry text,p_country text,
  p_currency text,p_payload jsonb)
returns integer language plpgsql security definer set search_path='' as $$
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform bf_private.validate_workspace(p_name,p_industry,p_country,p_currency,p_payload);
  if exists(select 1 from jsonb_each(p_payload) x where
      (x.key not in ('gateways','audit') and x.value<>'[]'::jsonb)
      or (x.key='gateways' and x.value<>'{}'::jsonb)
      or (x.key='audit' and x.value<>'[]'::jsonb)) then
    raise exception 'New workspace must be blank' using errcode='42501';
  end if;
  return bf_private.bf_create_workspace(p_workspace,p_name,p_industry,p_country,p_currency,p_payload);
end;
$$;
revoke all on function public.bf_create_workspace(uuid,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bf_create_workspace(uuid,text,text,text,text,jsonb) to authenticated;

-- A settled/cancelled/reviewed checkout cannot start a fresh trial as a fallback.
alter function public.bf_start_subscription_trial(uuid) set schema bf_private;
revoke all on function bf_private.bf_start_subscription_trial(uuid) from public,anon,authenticated,service_role;
create function public.bf_start_subscription_trial(p_workspace uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not bf_private.is_owner(p_workspace) then raise exception 'Workspace access denied' using errcode='42501'; end if;
  perform 1 from public.workspaces where id=p_workspace for update;
  if exists(select 1 from bf_private.paypal_sandbox_checkouts
    where workspace_id=p_workspace and status in ('confirmed','cancelled','review')) then
    raise exception 'Trial unavailable after confirmed, cancelled or reviewed payment' using errcode='42501';
  end if;
  return bf_private.bf_start_subscription_trial(p_workspace);
end;
$$;
revoke all on function public.bf_start_subscription_trial(uuid) from public,anon,authenticated,service_role;
grant execute on function public.bf_start_subscription_trial(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
