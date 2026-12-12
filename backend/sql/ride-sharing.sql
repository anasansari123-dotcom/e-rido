-- Private and Sharing rides.
-- Run once in the Supabase SQL editor, after rides.sql. Run it BEFORE deploying the backend
-- that selects ride_type / seats, or the ride APIs will fail with "column does not exist".
--
--   private : the whole e-rickshaw for one booking. The driver takes no other passenger until
--             it is completed or cancelled. Fare = sharing fare x 4 (set in backend fareFor).
--   sharing : the passenger books 1 or 2 seats. The driver may accept more sharing bookings
--             on the way, up to 4 seats in total. Fare = sharing fare x seats.
--
-- Rides booked before this change (and by old app builds that do not send a type) are
-- 'sharing' with 1 seat: that is exactly the fare those builds show.

alter table public.rides
  add column if not exists ride_type text not null default 'sharing',
  add column if not exists seats smallint not null default 1;

do $$
begin
  alter table public.rides
    add constraint rides_ride_type_check check (ride_type in ('private', 'sharing'));
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter table public.rides
    add constraint rides_seats_check check (seats between 1 and 4);
exception
  when duplicate_object then null;
end $$;

-- Fast lookup of a driver's open trips (used by the capacity check below).
create index if not exists rides_driver_open_idx
  on public.rides (driver_id, status)
  where status in ('accepted', 'arriving', 'ongoing');

-- Capacity guard. Runs whenever a ride gets a driver, from the backend or straight from the
-- Supabase client, so the rules hold even if two accepts arrive at the same moment:
--   * a private ride needs a driver with no open trip;
--   * a driver on a private trip takes nothing else;
--   * sharing seats on one e-rickshaw never go above 4.
-- The advisory lock makes two accepts by the same driver run one after the other.
create or replace function public.rides_check_driver_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_capacity constant integer := 4;
  v_open integer;
  v_private integer;
  v_seats integer;
begin
  if new.driver_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.driver_id is not distinct from new.driver_id then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('ride-driver:' || new.driver_id::text));

  select count(*),
         count(*) filter (where ride_type = 'private'),
         coalesce(sum(seats), 0)
    into v_open, v_private, v_seats
    from public.rides
   where driver_id = new.driver_id
     and id <> new.id
     and status in ('accepted', 'arriving', 'ongoing')
     and created_at > now() - interval '24 hours';

  if v_open = 0 then
    return new;
  end if;
  if new.ride_type = 'private' or v_private > 0 then
    raise exception 'DRIVER_BUSY' using errcode = 'P0001',
      hint = 'Finish the current trip before accepting a private ride.';
  end if;
  if v_seats + new.seats > v_capacity then
    raise exception 'SHARING_FULL' using errcode = 'P0001',
      hint = 'Not enough free seats in the e-rickshaw.';
  end if;
  return new;
end;
$$;

revoke all on function public.rides_check_driver_capacity() from public, anon, authenticated;

drop trigger if exists rides_driver_capacity on public.rides;
create trigger rides_driver_capacity
  before insert or update of driver_id on public.rides
  for each row execute function public.rides_check_driver_capacity();

-- How many other passengers (seats) share the e-rickshaw with this sharing ride right now.
-- Only the ride's own passenger can ask, and only a count comes back: never names or phones.
create or replace function public.ride_co_riders(p_ride_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(other.seats), 0)::integer
    from public.rides mine
    join public.rides other
      on other.driver_id = mine.driver_id
     and other.id <> mine.id
     and other.status in ('accepted', 'arriving', 'ongoing')
     and other.created_at > now() - interval '24 hours'
   where mine.id = p_ride_id
     and mine.passenger_id = auth.uid()
     and mine.driver_id is not null
     and mine.ride_type = 'sharing';
$$;

revoke all on function public.ride_co_riders(uuid) from public, anon;
grant execute on function public.ride_co_riders(uuid) to authenticated;
