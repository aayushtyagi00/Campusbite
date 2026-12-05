begin;

create or replace function public.claim_order_push()
returns table(id bigint,lease uuid,endpoint text,keys jsonb,body text,audience text)
language sql security definer set search_path='' as $$
  with candidates as (
    select q.id,recipient.eligible
    from campusbite_private.push_jobs q
    join public.push_subscriptions s on s.endpoint=q.endpoint
    join public.commerce_orders o on o.id=q.order_id
    cross join lateral (select (
      (s.audience='student' and q.topic in ('order','refund') and s.student_id=o.student_id
        and (case when q.topic='refund' then s.refund_alerts else s.order_alerts end))
      or (s.audience='vendor' and q.topic in ('new','deadline') and o.status='awaiting'
        and o.accept_until>now() and s.shop_id=o.shop_id
        and exists(select 1 from campusbite_private.vendor_sessions v join auth.users u on u.id=v.user_id
          join public.vendor_access a on a.email=v.email and a.shop_id=s.shop_id
          where v.session_id=s.staff_session_id and v.email=s.email and lower(u.email)=v.email and u.email_confirmed_at is not null))
      or (s.audience='admin' and q.topic='exception' and s.email=campusbite_private.owner_email()
        and exists(select 1 from campusbite_private.admin_sessions a where a.session_id=s.staff_session_id
          and campusbite_private.owner_identity(a.user_id,a.google_subject)
          and exists(select 1 from auth.mfa_factors f where f.user_id=a.user_id and f.factor_type='totp' and f.status='verified')))
    ) is true as eligible) recipient
    where q.finished_at is null and q.attempts<8 and q.due<=now()
    -- Keep the existing retry limit for temporarily ineligible jobs when the batch has room.
    order by recipient.eligible desc,q.due,q.id limit 40 for update of q skip locked
  ), claimed as (
    update campusbite_private.push_jobs j
    set lease=gen_random_uuid(),attempts=j.attempts+1,due=now()+interval '2 minutes'
    from candidates c where j.id=c.id returning j.id,j.lease,j.endpoint,j.body,c.eligible
  )
  select j.id,j.lease,s.endpoint,s.keys,j.body,s.audience
  from claimed j join public.push_subscriptions s on s.endpoint=j.endpoint
  where j.eligible
$$;
revoke all on function public.claim_order_push() from public,anon,authenticated;
grant execute on function public.claim_order_push() to service_role;

commit;
