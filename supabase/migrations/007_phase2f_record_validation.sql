-- Phase 2F local/disposable rehearsal only. Never apply to any hosted database.
-- Replaces the existing validation function without modifying data or old migrations.
begin;
create function bf_private.phase2f_numeric(rec jsonb, unsigned_fields text[], signed_fields text[], percent_fields text[])
returns void language plpgsql set search_path='' as $$
declare k text; v numeric;
begin
  if jsonb_typeof(rec) is distinct from 'object' then raise exception 'Invalid nested record'; end if;
  foreach k in array unsigned_fields || signed_fields || percent_fields loop
    if not (rec ? k) then continue; end if;
    if jsonb_typeof(rec->k) is distinct from 'number' then raise exception 'Invalid numeric record field'; end if;
    v := (rec->>k)::numeric;
    if k=any(percent_fields) then
      if v<0 or v>100 then raise exception 'Invalid percentage record field'; end if;
    elsif abs(v)>9007199254740991 or trunc(v)<>v or (k=any(unsigned_fields) and v<0) then
      raise exception 'Invalid integer record field';
    end if;
  end loop;
end;
$$;
revoke all on function bf_private.phase2f_numeric(jsonb,text[],text[],text[]) from public,anon,authenticated,service_role;

create or replace function bf_private.validate_workspace(
  p_name text, p_industry text, p_country text, p_currency text, p_payload jsonb
) returns void
language plpgsql
set search_path = ''
as $$
declare
  k text;
  rec jsonb;
  item jsonb;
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
  -- Stored records must be objects, never arbitrary scalar markup. This is
  -- deliberately additive: optional legacy fields are checked only if present.
  foreach k in array allowed_arrays loop
    for rec in select value from jsonb_array_elements(p_payload->k) loop
      if jsonb_typeof(rec) is distinct from 'object' then
        raise exception 'Invalid workspace record';
      end if;
      case k
        when 'products' then perform bf_private.phase2f_numeric(rec,array['cost','price','stock','min'],array[]::text[],array['tax']);
        when 'expenses' then perform bf_private.phase2f_numeric(rec,array['amount'],array[]::text[],array[]::text[]);
        when 'moves' then perform bf_private.phase2f_numeric(rec,array[]::text[],array['delta'],array[]::text[]);
        when 'purchases' then perform bf_private.phase2f_numeric(rec,array['qty'],array[]::text[],array[]::text[]);
        when 'leads' then perform bf_private.phase2f_numeric(rec,array['value'],array[]::text[],array[]::text[]);
        when 'sales' then
          perform bf_private.phase2f_numeric(rec,array['subtotal','discount','tax','total','paid','cogs'],array[]::text[],array[]::text[]);
          if rec ? 'items' then
            if jsonb_typeof(rec->'items') is distinct from 'array' then raise exception 'Invalid sale items'; end if;
            for item in select value from jsonb_array_elements(rec->'items') loop
              perform bf_private.phase2f_numeric(item,array['qty','price','cost'],array[]::text[],array['tax']);
            end loop;
          end if;
          if rec ? 'payments' then
            if jsonb_typeof(rec->'payments') is distinct from 'array' then raise exception 'Invalid sale payments'; end if;
            for item in select value from jsonb_array_elements(rec->'payments') loop
              perform bf_private.phase2f_numeric(item,array['amount'],array[]::text[],array[]::text[]);
            end loop;
          end if;
        else null;
      end case;
    end loop;
  end loop;
end;
$$;
revoke all on function bf_private.validate_workspace(text,text,text,text,jsonb)
from public, anon, authenticated;


commit;
