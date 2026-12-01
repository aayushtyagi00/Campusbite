begin;

create function public.commerce_record_refund(payment text, amount integer, outcome text, refund_reference text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  purchase public.commerce_orders;
  cancel_ticket boolean;
begin
  if outcome is null or outcome not in ('Pending','Succeeded')
    or (refund_reference is not null and refund_reference !~ '^rfnd_[A-Za-z0-9]+$') then return false; end if;
  select * into purchase from public.commerce_orders
    where provider_payment=payment and amount_paise=amount for update;
  if not found then return false; end if;
  if purchase.refund='Succeeded' then
    if refund_reference is not null and purchase.provider_refund is null then
      update public.commerce_orders set provider_refund=refund_reference,refund_error=null where id=purchase.id;
    end if;
    return outcome='Succeeded';
  end if;
  if outcome='Pending' and purchase.refund not in ('Requested','Pending') then return false; end if;
  cancel_ticket := outcome='Succeeded' and purchase.status in ('awaiting','accepted','preparing','ready');
  update public.commerce_orders set refund=outcome,
    provider_refund=coalesce(provider_refund,refund_reference),
    refund_error=case when refund_reference is not null then null else refund_error end,
    status=case when cancel_ticket then 'cancelled' else status end,
    events=case when cancel_ticket then events||jsonb_build_array(jsonb_build_object(
      'status','Cancelled','at',extract(epoch from clock_timestamp())*1000)) else events end,
    refund_after=case when outcome='Succeeded' then null else clock_timestamp()+interval '10 minutes' end
    where id=purchase.id;
  if cancel_ticket then
    update public.vendor_orders set status='cancelled' where id=purchase.id;
  end if;
  return true;
end $$;

create or replace function public.commerce_record_refund(payment text, amount integer, outcome text)
returns boolean language sql security definer set search_path='' as $$
  select public.commerce_record_refund(payment,amount,outcome,null)
$$;

-- Record the verified provider reference in the same transaction as the webhook event.
create function public.commerce_apply_razorpay_event(
  event_id text, kind text, payment_id text, gateway_order text, amount integer, currency text, key_mode text, refund_reference text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if kind is distinct from 'refund.processed' or refund_reference is null
    or refund_reference !~ '^rfnd_[A-Za-z0-9]+$' then return false; end if;
  if not public.commerce_apply_razorpay_event(event_id,kind,payment_id,gateway_order,amount,currency,key_mode)
    then return false; end if;
  if not public.commerce_record_refund(payment_id,amount,'Succeeded',refund_reference) then
    raise exception 'Refund reference needs reconciliation';
  end if;
  return true;
end $$;

revoke all on function public.commerce_record_refund(text,integer,text,text),
  public.commerce_apply_razorpay_event(text,text,text,text,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.commerce_record_refund(text,integer,text,text),
  public.commerce_apply_razorpay_event(text,text,text,text,integer,text,text,text) to service_role;

commit;
