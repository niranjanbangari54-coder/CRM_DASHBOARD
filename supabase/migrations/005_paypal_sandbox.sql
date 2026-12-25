-- Phase 2B: sandbox evidence only. NEVER apply to the existing hosted pilot.
-- No changes to the workspace records, trial RPCs or feature entitlements.
begin;

create table bf_private.paypal_sandbox_checkouts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_code text not null references bf_private.subscription_plans(code),
  billing_mode text not null check (billing_mode in ('monthly','one_time')),
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'USD' check (currency='USD'),
  provider_id text unique,
  approval_url text,
  capture_request_id uuid not null unique default gen_random_uuid(),
  payment_id text unique,
  status text not null default 'pending' check (status in ('pending','confirmed','review')),
  paid_through timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sandbox_confirmed_evidence check (
    status <> 'confirmed' or (
      provider_id is not null and
      ((billing_mode='one_time' and payment_id is not null and paid_through is null)
       or (billing_mode='monthly' and paid_through is not null))
    )
  )
);
create table bf_private.paypal_sandbox_events (
  event_id text primary key,
  checkout_id uuid not null references bf_private.paypal_sandbox_checkouts(id) on delete cascade,
  event_type text not null,
  received_at timestamptz not null default now()
);
alter table bf_private.paypal_sandbox_checkouts enable row level security;
alter table bf_private.paypal_sandbox_events enable row level security;
revoke all on table bf_private.paypal_sandbox_checkouts,bf_private.paypal_sandbox_events from public,anon,authenticated,service_role;

-- Every user-facing read or creation checks the verified server-side user ID against owner membership.
create function public.bf_sandbox_checkout(p_user uuid, p_workspace uuid, p_plan text default null, p_mode text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v bf_private.paypal_sandbox_checkouts%rowtype;
  v_amount integer;
begin
  if p_user is null or not exists (
    select 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
    where w.id=p_workspace and w.created_by=p_user and m.user_id=p_user and m.role='owner'
  ) then raise exception 'Workspace access denied' using errcode='42501'; end if;
  if p_plan is not null then
    if p_mode='monthly' then
      select monthly_price_cents into v_amount from bf_private.subscription_plans where code=p_plan and currency='USD';
    elsif p_mode='one_time' then
      v_amount:=case p_plan when 'starter' then 29900 when 'professional' then 79900 when 'business' then 149900 end;
    end if;
    if v_amount is null then raise exception 'Invalid checkout plan' using errcode='22023'; end if;
    insert into bf_private.paypal_sandbox_checkouts(workspace_id,owner_id,plan_code,billing_mode,amount_cents)
    values(p_workspace,p_user,p_plan,p_mode,v_amount) on conflict(workspace_id) do nothing;
  elsif p_mode is not null then raise exception 'Invalid checkout plan' using errcode='22023';
  end if;
  select * into v from bf_private.paypal_sandbox_checkouts where workspace_id=p_workspace and owner_id=p_user;
  if not found then return null; end if;
  if p_plan is not null and (v.plan_code<>p_plan or v.billing_mode<>p_mode) then
    raise exception 'Existing sandbox checkout requires review before changing plan' using errcode='23505';
  end if;
  return to_jsonb(v);
end;
$$;

-- Bind a provider-created order or subscription once; never let a retry replace it.
create function public.bf_sandbox_attach(p_checkout uuid,p_provider text,p_approval text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v bf_private.paypal_sandbox_checkouts%rowtype;
begin
  if p_provider is null or length(p_provider) not between 1 and 128 or
     p_approval is null or length(p_approval) not between 1 and 2048 then
    raise exception 'Invalid provider response'; end if;
  select * into v from bf_private.paypal_sandbox_checkouts where id=p_checkout for update;
  if not found then raise exception 'Unknown checkout'; end if;
  if v.provider_id is not null and v.provider_id<>p_provider then
    raise exception 'Provider checkout already bound'; end if;
  update bf_private.paypal_sandbox_checkouts set provider_id=p_provider,
    approval_url=coalesce(approval_url,p_approval),updated_at=now()
    where id=p_checkout returning * into v;
  return to_jsonb(v);
end;
$$;

-- Webhooks use only a verified PayPal identifier for the lookup.
create function public.bf_sandbox_lookup(p_provider text,p_payment text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v bf_private.paypal_sandbox_checkouts%rowtype;
begin
  if p_provider is null and p_payment is null then return null; end if;
  select * into v from bf_private.paypal_sandbox_checkouts
    where (p_provider is null or provider_id=p_provider) and (p_payment is null or payment_id=p_payment);
  if not found then return null; end if;
  return to_jsonb(v);
end;
$$;

-- An event is deduplicated and its verified result applied in the same transaction.
-- Review is deliberately sticky: refunds, cancellations and ambiguous results require manual review.
create function public.bf_sandbox_record(p_checkout uuid,p_provider text,p_status text,
  p_payment text,p_paid_through timestamptz,p_event text default null,p_event_type text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v bf_private.paypal_sandbox_checkouts%rowtype;
inserted integer;
begin
  if p_status not in ('pending','confirmed','review') or p_status is null then raise exception 'Invalid status'; end if;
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
  if v.status='review' or (v.status='confirmed' and p_status='pending') then return to_jsonb(v); end if;
  if v.billing_mode='one_time' and p_payment is not null and v.payment_id is not null and v.payment_id<>p_payment then raise exception 'Different payment already recorded'; end if;
  if p_status='confirmed' and v.billing_mode='monthly' and (p_paid_through is null or p_paid_through<=now()) then
    raise exception 'Missing current monthly payment evidence'; end if;
  update bf_private.paypal_sandbox_checkouts set status=p_status,
    payment_id=coalesce(p_payment,payment_id),
    paid_through=case when p_status='review' then null when p_paid_through is not null then greatest(paid_through,p_paid_through) else paid_through end,
    updated_at=now() where id=v.id returning * into v;
  return to_jsonb(v);
end;
$$;

revoke all on function public.bf_sandbox_checkout(uuid,uuid,text,text),public.bf_sandbox_attach(uuid,text,text),
  public.bf_sandbox_lookup(text,text),public.bf_sandbox_record(uuid,text,text,text,timestamptz,text,text) from public,anon,authenticated,service_role;
grant execute on function public.bf_sandbox_checkout(uuid,uuid,text,text),public.bf_sandbox_attach(uuid,text,text),
  public.bf_sandbox_lookup(text,text),public.bf_sandbox_record(uuid,text,text,text,timestamptz,text,text) to service_role;
notify pgrst,'reload schema';
commit;
