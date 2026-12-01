begin;

create function campusbite_private.pickup_candidates(s public.commerce_stalls, checked_at timestamptz)
returns setof timestamptz language sql stable set search_path='' as $$
  with bounds as (
    select date_trunc('minute',checked_at) as first_time,
      checked_at+make_interval(mins=>s.advance_minutes) as last_time,
      (checked_at at time zone 'Asia/Kolkata')::date as today
  ), days as (
    select first_time,last_time,today+delta as d from bounds cross join generate_series(-1,1) delta
  ), shifts as (
    select first_time,last_time,d,
      (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])
        [extract(isodow from d)::integer] as weekday
    from days
  ), openings as (
    select first_time,last_time,(d+case when s.weekly_hours ? weekday
      then (s.weekly_hours->weekday->>'opens')::time else s.opens end) at time zone 'Asia/Kolkata' as opens_at
    from shifts
  )
  select distinct candidate
  from openings cross join lateral generate_series(
    opens_at+make_interval(mins=>s.pickup_minutes*greatest(0,
      ceil(extract(epoch from (first_time-opens_at))/(s.pickup_minutes*60))::integer)),
    last_time,make_interval(mins=>s.pickup_minutes)
  ) candidate
  where campusbite_private.pickup_fits(s,candidate,s.pickup_minutes)
$$;
revoke all on function campusbite_private.pickup_candidates(public.commerce_stalls,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function public.commerce_pickup_availability(stall text, items jsonb, actor uuid default null, request uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  s public.commerce_stalls;
  held public.commerce_orders;
  basket record;
  checked_at timestamptz := statement_timestamp();
  windows jsonb;
begin
  if (select paused from public.ordering_control where singleton) then
    return jsonb_build_object('slots','[]'::jsonb,'message','Campus ordering is paused.');
  end if;
  select c.* into s from public.commerce_stalls c where c.slug=stall and c.published and c.standing='approved'
    and exists(select 1 from public.vendor_applications a where a.shop_id=c.shop_id and a.status='approved'
      and a.applicant_id is not null and a.verified_at is not null);
  if not found then return jsonb_build_object('slots','[]'::jsonb,'message','Shop unavailable'); end if;
  if actor is not null and request is not null then
    select * into held from public.commerce_orders o where o.student_id=actor and o.request_id=request
      and o.shop_id=s.shop_id and o.status='unpaid' and o.reserved_until>checked_at
      and jsonb_array_length(o.detail->'items')=jsonb_array_length(items)
      and o.detail->'items' @> items;
  end if;
  select * into basket from campusbite_private.check_basket(s,items,checked_at);
  select coalesce(jsonb_agg(jsonb_build_object('start',extract(epoch from t)*1000,
    'end',extract(epoch from (t+make_interval(mins=>duration)))*1000) order by t),'[]') into windows
  from (
    select t,s.pickup_minutes as duration from campusbite_private.pickup_candidates(s,checked_at) t
    where t is distinct from held.pickup_at and basket.problem is null and t>=checked_at+make_interval(mins=>basket.prep)+make_interval(secs=>s.acceptance_seconds+30,mins=>s.buffer_minutes)
      and campusbite_private.has_pickup_capacity(s,t,s.pickup_minutes,checked_at)
    union select held.pickup_at,held.pickup_minutes where held.id is not null
  ) offered;
  return jsonb_build_object('slots',windows,'message',case when windows='[]'::jsonb then coalesce(basket.problem,case
      when not s.enabled then 'This stall is accepting menu views only. Paid ordering is disabled.'
      when s.vendor_paused then 'The vendor has paused new orders.'
      when not exists(select 1 from campusbite_private.pickup_candidates(s,checked_at) candidate) then
        format('No scheduled pickup window fits in the next %s minutes. Check the weekday hours, pickup cutoff and closure dates.',s.advance_minutes)
      when not exists(select 1 from campusbite_private.pickup_candidates(s,checked_at) candidate
        where candidate >= checked_at+make_interval(mins=>basket.prep+s.buffer_minutes,secs=>s.acceptance_seconds+30)) then
        'The remaining windows are too soon to prepare this bag.'
      else 'All suitable pickup windows are full. Refresh to check again.' end) end);
end $$;

create or replace function public.save_vendor_storefront(target_shop uuid, expected_revision integer, details jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  current_row public.commerce_stalls;
  slug_value text := details->>'slug';
  display_value text := btrim(details->>'display_name');
  payment text := details->>'payment_status';
  standing_value text := details->>'standing';
  published_value boolean := (details->>'published')::boolean;
  enabled_value boolean := (details->>'enabled')::boolean;
  opens_value time := (details->>'opens')::time;
  closes_value time := (details->>'closes')::time;
  saved_revision integer;
begin
  if not campusbite_private.is_admin() then raise exception 'Administrator access required'; end if;
  perform 1 from public.vendor_shops where id=target_shop for update;
  if not found then raise exception 'Shop unavailable'; end if;
  select * into current_row from public.commerce_stalls where shop_id=target_shop for update;
  if coalesce(current_row.revision,-1) <> expected_revision then raise exception 'Shop changed. Reload before continuing'; end if;
  if current_row.slug is not null and current_row.slug <> slug_value then raise exception 'Existing storefront URL must be preserved'; end if;
  if slug_value !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(slug_value)>80 or length(display_value) not between 2 and 100
    or not exists(select 1 from public.food_courts c where c.id=details->>'court')
    or length(btrim(details->>'location')) not between 2 and 150 or length(btrim(details->>'cuisine')) not between 2 and 120
    or opens_value = closes_value or opens_value is null or closes_value is null then raise exception 'Check storefront details and hours'; end if;
  if payment='legacy_enabled' and current_row.payment_status is distinct from 'legacy_enabled' then raise exception 'Verify payment onboarding'; end if;
  if payment='verified' and nullif(btrim(details->>'provider_ref'),'') is null then raise exception 'Enter the verified provider account reference'; end if;
  if standing_value='suspended' then published_value:=false; enabled_value:=false; end if;
  if published_value and not exists(select 1 from public.vendor_applications
    where shop_id=target_shop and status in ('approved','suspended')
      and applicant_id is not null and verified_at is not null) then
    raise exception 'Link an approved, email-verified vendor application before publishing';
  end if;
  if enabled_value and (not published_value or payment not in ('verified','legacy_enabled') or
      not exists(select 1 from public.commerce_menu where stall_slug=slug_value)) then
    raise exception 'Publish the listing, configure its menu and verify payment onboarding before enabling checkout';
  end if;
  insert into public.commerce_stalls as s(slug,shop_id,display_name,court,location,cuisine,opens,closes,capacity,
      payment_status,provider_ref,standing,published,enabled,revision)
    values(slug_value,target_shop,display_value,details->>'court',btrim(details->>'location'),btrim(details->>'cuisine'),
      opens_value,closes_value,(details->>'capacity')::int,payment,btrim(details->>'provider_ref'),standing_value,
      published_value,enabled_value,1)
    on conflict(slug) do update set shop_id=excluded.shop_id,display_name=excluded.display_name,court=excluded.court,
      location=excluded.location,cuisine=excluded.cuisine,opens=excluded.opens,closes=excluded.closes,capacity=excluded.capacity,
      payment_status=excluded.payment_status,provider_ref=excluded.provider_ref,standing=excluded.standing,
      published=excluded.published,enabled=excluded.enabled,revision=s.revision+1
    where s.shop_id is null or s.shop_id=target_shop returning revision into saved_revision;
  if saved_revision is null then raise exception 'Storefront URL already belongs to another shop'; end if;
  update public.vendor_applications set status=standing_value,revision=revision+1
    where shop_id=target_shop and status <> standing_value and status in ('approved','suspended');
end $$;

create function campusbite_private.redact_vendor_ticket_items()
returns trigger language plpgsql set search_path='' as $$
begin
  if jsonb_typeof(new.items)='array' then
    select coalesce(jsonb_agg(ticket.item-'price' order by ticket.position),'[]'::jsonb)
      into new.items from jsonb_array_elements(new.items) with ordinality as ticket(item,position);
  end if;
  return new;
end $$;
revoke all on function campusbite_private.redact_vendor_ticket_items() from public,anon,authenticated,service_role;
create trigger redact_vendor_ticket_items before insert or update of items on public.vendor_orders
  for each row execute function campusbite_private.redact_vendor_ticket_items();
-- Apply the same projection to existing rows readable through Realtime or PostgREST.
update public.vendor_orders v set items=v.items
  where exists(select 1 from jsonb_array_elements(
    case when jsonb_typeof(v.items)='array' then v.items else '[]'::jsonb end
  ) item where item ? 'price');

create or replace function public.vendor_order_feed(target_shop uuid, selected_order uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare can_see_finances boolean;
begin
  if not campusbite_private.has_shop_role(target_shop,array['owner','manager','staff']) then raise insufficient_privilege; end if;
  can_see_finances := campusbite_private.has_shop_role(target_shop,array['owner','manager']);
  return (with active as (
    select v.* from public.vendor_orders v join public.commerce_orders o on o.id=v.id and o.shop_id=v.shop_id
      where v.shop_id=target_shop and v.status in ('awaiting','accepted','preparing','ready')
      and o.status=v.status and campusbite_private.has_captured_funds(o)
      and (selected_order is null or v.id=selected_order)
  ), recent as (
    select * from public.vendor_orders where shop_id=target_shop and status not in ('awaiting','accepted','preparing','ready')
      and (selected_order is null or id=selected_order) order by pickup_at desc,id limit 30
  ), visible as (select * from active union all select * from recent)
  select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'shop_id',v.shop_id,'reference',v.reference,'status',v.status,
    'pickup_at',v.pickup_at,'pickup_minutes',coalesce(c.pickup_minutes,10),'items',case when can_see_finances then coalesce(c.detail->'items',v.items) else v.items end,'preparation_note',v.preparation_note,'accept_until',c.accept_until,
    'buffer_minutes',coalesce((c.detail->>'buffer_minutes')::integer,2),'holding_until',c.holding_until,
    'prep_minutes',coalesce((c.detail->>'prep_minutes')::integer,estimate.minutes),
    'rejection_reason',c.detail->>'rejection_reason','amount_paise',case when can_see_finances then c.amount_paise end,
    'refund',case when can_see_finances then c.refund end,
    'events',case when selected_order is not null then coalesce(c.events,'[]'::jsonb) else '[]'::jsonb end)
    order by v.pickup_at,v.id),'[]'::jsonb)
  from visible v left join public.commerce_orders c on c.id=v.id and c.shop_id=v.shop_id
  left join lateral (select case when count(i.qty)>0 then greatest(4,max(m.prep))+2*greatest(0,sum(i.qty)-1) end as minutes
    from jsonb_to_recordset(v.items) i(id text,qty integer) left join public.commerce_menu m on m.id=i.id) estimate
    on c.detail->>'prep_minutes' is null);
end $$;

commit;
