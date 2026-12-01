begin;

alter table campusbite_private.student_recoveries add column delivered_at timestamptz;
update campusbite_private.student_recoveries set delivered_at=requested_at where active;

create function public.student_prepare_recovery(email_hash text, ip_hash text, challenge_passed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  moment timestamptz;
  first_send timestamptz;
  last_send timestamptz;
  sends integer;
  traffic integer;
  retry_at timestamptz;
  attempt uuid;
begin
  if email_hash is null or email_hash !~ '^[0-9a-f]{64}$' or ip_hash is null or ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid recovery request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('recovery-ip:'||ip_hash,0));
  perform pg_advisory_xact_lock(hashtextextended('recovery-email:'||email_hash,0));
  moment := clock_timestamp();
  delete from campusbite_private.student_recoveries where requested_at<=moment-interval '1 hour';
  delete from campusbite_private.student_recovery_traffic where seen_at<=moment-interval '1 hour';
  select count(*) into traffic from campusbite_private.student_recovery_traffic where ip_key=ip_hash;
  if traffic>=19 and challenge_passed is not true then return jsonb_build_object('challenge',true); end if;
  insert into campusbite_private.student_recovery_traffic(ip_key,seen_at) values(ip_hash,moment);
  select min(requested_at),max(requested_at),count(*) into first_send,last_send,sends
    from campusbite_private.student_recoveries where email_key=email_hash;
  retry_at := last_send + interval '60 seconds';
  if sends>=5 then retry_at := greatest(retry_at,first_send+interval '1 hour'); end if;
  if retry_at>moment then return jsonb_build_object('wait',ceil(extract(epoch from retry_at-moment))); end if;
  insert into campusbite_private.student_recoveries(email_key,requested_at,active)
    values(email_hash,moment,false) returning id into attempt;
  return jsonb_build_object('attempt',attempt,'wait',60);
end $$;

create function public.student_activate_recovery(attempt uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  email_hash text;
  pending campusbite_private.student_recoveries;
begin
  select email_key into email_hash from campusbite_private.student_recoveries where id=attempt;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('recovery-email:'||email_hash,0));
  select * into pending from campusbite_private.student_recoveries where id=attempt for update;
  if not found or pending.requested_at<=clock_timestamp()-interval '1 hour' then return false; end if;
  if pending.delivered_at is not null then return pending.active; end if;
  if exists(select 1 from campusbite_private.student_recoveries where email_key=email_hash
    and requested_at>pending.requested_at and delivered_at is not null) then return false; end if;
  update campusbite_private.student_recoveries set active=false,grant_key=null,sealed_access=null
    where email_key=email_hash and active;
  update campusbite_private.student_recoveries set active=true,delivered_at=clock_timestamp() where id=attempt;
  return true;
end $$;

-- Keep the existing RPC callable while the app and database are deployed separately.
create or replace function public.student_request_recovery(email_hash text, ip_hash text, challenge_passed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  result := public.student_prepare_recovery(email_hash,ip_hash,challenge_passed);
  if result ? 'attempt' then perform public.student_activate_recovery((result->>'attempt')::uuid); end if;
  return result;
end $$;

revoke all on function public.student_prepare_recovery(text,text,boolean),public.student_activate_recovery(uuid)
  from public,anon,authenticated;
grant execute on function public.student_prepare_recovery(text,text,boolean),public.student_activate_recovery(uuid)
  to service_role;
commit;
