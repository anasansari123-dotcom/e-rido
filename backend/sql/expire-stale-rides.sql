-- Closes rides that are still open 24 hours after booking (nobody accepted, the driver accepted
-- but never picked up, or the trip was never marked complete), so they stop showing as the active
-- ride on the passenger and service provider screens.
-- Run once in the Supabase SQL editor (after rides.sql). It runs every 15 minutes after that.

create or replace function public.expire_stale_rides()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  closed integer;
begin
  update public.rides
     set status = 'cancelled',
         cancelled_at = now(),
         updated_at = now(),
         cancelled_by = 'system',
         cancel_reason = 'Closed automatically: the ride was not completed within 24 hours.'
   where status in ('requested', 'accepted', 'arriving', 'ongoing')
     and created_at < now() - interval '24 hours';
  get diagnostics closed = row_count;
  return closed;
end;
$$;

revoke all on function public.expire_stale_rides() from public, anon, authenticated;

-- Close the rides that are already stuck right now.
select public.expire_stale_rides();

-- Schedule it with pg_cron (Database > Extensions > pg_cron must be enabled).
create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule('expire-stale-rides');
exception
  when others then null;
end $$;

select cron.schedule('expire-stale-rides', '*/15 * * * *', $$select public.expire_stale_rides();$$);
