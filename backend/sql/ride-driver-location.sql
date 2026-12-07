-- Live driver position for the passenger of an active ride ("driver is 4 min away").
-- Run once in the Supabase SQL editor (after rides.sql and the admin traffic.sql that creates
-- public.driver_locations).
--
-- driver_locations stays locked (no table policies). This function returns one row only when:
--   * the caller is the passenger of the ride,
--   * the ride is accepted / arriving / ongoing (never before a driver accepts or after it ends),
--   * the driver's last GPS fix is less than 2 minutes old.

create or replace function public.ride_driver_location(p_ride_id uuid)
returns table (
  lat double precision,
  lng double precision,
  heading real,
  speed real,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.lat, l.lng, l.heading, l.speed, l.updated_at
  from public.rides r
  join public.driver_locations l on l.provider_id = r.driver_id
  where r.id = p_ride_id
    and r.passenger_id = auth.uid()
    and r.status in ('accepted', 'arriving', 'ongoing')
    and l.updated_at > now() - interval '2 minutes';
$$;

revoke all on function public.ride_driver_location(uuid) from public, anon;
grant execute on function public.ride_driver_location(uuid) to authenticated;
