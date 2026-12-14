-- Ride safety rules inside the database (closes direct-API loopholes).
--
-- Run in the Supabase SQL editor AFTER first-ride-and-ratings.sql. Safe to re-run.
--
-- The app and website go through the backend, but the backend talks to Supabase with the user's
-- own token, so the same token could also be used directly against the Supabase API. Before this
-- file, that allowed:
--   * any signed-in user to read every waiting ride, with the passenger's phone and trip OTP;
--   * a passenger to change their own ride freely (fare 1, status "completed", a fake
--     "FREE · MTUK pays ₹500" first-ride promo, ...);
--   * any signed-in user, even unapproved, to accept a ride.
-- This file keeps every normal flow working (book, change ride type, accept, arrive, start,
-- complete, cancel, auto-close after 24 h) and rejects everything else.
-- Admin tools and server-side (security definer / cron) functions are not affected: the checks
-- only apply to the app roles "anon" and "authenticated".

-- Columns used below (no-ops when they already exist).
alter table public.rides
  add column if not exists ride_type text not null default 'sharing',
  add column if not exists seats integer not null default 1,
  add column if not exists promo text,
  add column if not exists list_fare integer;

-- 1. Price formula. Keep in sync with fareFor / priceFor in backend/src/index.ts --------------
create or replace function public.mtuk_ride_price(p_distance_km numeric, p_ride_type text, p_seats integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select (case
            when p_distance_km <= 3 then 10
            when p_distance_km <= 5 then 15
            else 15 + ceil(p_distance_km - 5 - 0.000000001)::integer * 5
          end)
         * (case
              when p_ride_type = 'private' then 4
              else greatest(1, least(4, coalesce(p_seats, 1)))
            end);
$$;

-- Straight-line km between two points (no dependency on other files).
create or replace function public.mtuk_straight_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 6371 * 2 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  )));
$$;

-- 2. Guard trigger ------------------------------------------------------------------------------
create or replace function public.rides_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_straight double precision;
  v_price integer;
  v_open constant text[] := array['requested', 'accepted', 'arriving', 'ongoing'];
begin
  -- Admin tools, cron jobs and security definer functions run as the table owner.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.passenger_id is distinct from v_uid then
      raise exception 'You can only book rides for yourself.' using errcode = '42501';
    end if;
    -- A new booking always starts as a plain waiting request.
    new.status := 'requested';
    new.driver_id := null;
    new.driver_name := null;
    new.driver_phone := null;
    new.vehicle_number := null;
    new.vehicle_model := null;
    new.accepted_at := null;
    new.arrived_at := null;
    new.started_at := null;
    new.completed_at := null;
    new.cancelled_at := null;
    new.cancel_reason := null;
    new.cancelled_by := null;
    new.created_at := now();
    new.updated_at := now();
    new.ride_type := case when new.ride_type = 'private' then 'private' else 'sharing' end;
    new.seats := case when new.ride_type = 'private' then 1 else greatest(1, least(4, coalesce(new.seats, 1))) end;

    -- The distance cannot be shorter than a straight line (it sets the price).
    v_straight := public.mtuk_straight_km(new.pickup_lat, new.pickup_lng, new.drop_lat, new.drop_lng);
    if new.distance_km is null or new.distance_km < greatest(0.8, v_straight * 0.95) - 0.1 then
      raise exception 'Invalid trip distance.' using errcode = '22023';
    end if;
    v_price := public.mtuk_ride_price(new.distance_km, new.ride_type, new.seats);

    if new.promo is null then
      new.list_fare := null;
      if new.fare is distinct from v_price then
        raise exception 'Invalid fare.' using errcode = '22023';
      end if;
    elsif new.promo = 'first_ride_free' then
      if exists (
        select 1 from public.rides r
         where r.passenger_id = v_uid and r.status <> 'cancelled'
      ) then
        raise exception 'The first-ride offer is already used.' using errcode = '22023';
      end if;
      -- No padded distance to make MTUK pay more.
      if new.distance_km > v_straight * 3 + 2 then
        raise exception 'Invalid trip distance.' using errcode = '22023';
      end if;
      if coalesce(new.fare, -1) <> 0 or new.list_fare is distinct from v_price then
        raise exception 'Invalid fare.' using errcode = '22023';
      end if;
    else
      raise exception 'Unknown offer.' using errcode = '22023';
    end if;
    return new;
  end if;

  -- UPDATE: trip facts never change from the app.
  if new.id is distinct from old.id
     or new.passenger_id is distinct from old.passenger_id
     or new.passenger_name is distinct from old.passenger_name
     or new.passenger_phone is distinct from old.passenger_phone
     or new.pickup is distinct from old.pickup
     or new.pickup_area is distinct from old.pickup_area
     or new.pickup_lat is distinct from old.pickup_lat
     or new.pickup_lng is distinct from old.pickup_lng
     or new.dropoff is distinct from old.dropoff
     or new.drop_area is distinct from old.drop_area
     or new.drop_lat is distinct from old.drop_lat
     or new.drop_lng is distinct from old.drop_lng
     or new.distance_km is distinct from old.distance_km
     or new.minutes is distinct from old.minutes
     or new.otp is distinct from old.otp
     or new.created_at is distinct from old.created_at
     or new.promo is distinct from old.promo then
    raise exception 'This ride detail cannot be changed.' using errcode = '42501';
  end if;

  if v_uid = old.passenger_id then
    -- Passenger: change ride type while waiting, or cancel.
    if new.driver_id is distinct from old.driver_id
       or new.driver_name is distinct from old.driver_name
       or new.driver_phone is distinct from old.driver_phone
       or new.vehicle_number is distinct from old.vehicle_number
       or new.vehicle_model is distinct from old.vehicle_model
       or new.accepted_at is distinct from old.accepted_at
       or new.arrived_at is distinct from old.arrived_at
       or new.started_at is distinct from old.started_at
       or new.completed_at is distinct from old.completed_at then
      raise exception 'Only the driver can update the trip.' using errcode = '42501';
    end if;
    if new.status is distinct from old.status
       and not (new.status = 'cancelled' and old.status = any (v_open)) then
      raise exception 'You can only cancel this ride.' using errcode = '42501';
    end if;
    if new.cancelled_by is distinct from old.cancelled_by
       and new.cancelled_by is not null
       and new.cancelled_by not in ('passenger', 'system') then
      raise exception 'Invalid cancel.' using errcode = '42501';
    end if;
    if new.ride_type is distinct from old.ride_type
       or new.seats is distinct from old.seats
       or new.fare is distinct from old.fare
       or new.list_fare is distinct from old.list_fare then
      if old.status <> 'requested' or old.driver_id is not null then
        raise exception 'A driver has already accepted this ride, so the ride type cannot change now.' using errcode = '22023';
      end if;
      new.ride_type := case when new.ride_type = 'private' then 'private' else 'sharing' end;
      new.seats := case when new.ride_type = 'private' then 1 else greatest(1, least(4, coalesce(new.seats, 1))) end;
      v_price := public.mtuk_ride_price(new.distance_km, new.ride_type, new.seats);
      if old.promo = 'first_ride_free' then
        if coalesce(new.fare, -1) <> 0 or new.list_fare is distinct from v_price then
          raise exception 'Invalid fare.' using errcode = '22023';
        end if;
      elsif new.fare is distinct from v_price or new.list_fare is not null then
        raise exception 'Invalid fare.' using errcode = '22023';
      end if;
    end if;
    return new;
  end if;

  -- Captain: accept a waiting ride (approved partners only) ...
  if old.driver_id is null then
    if new.driver_id is distinct from v_uid or old.status <> 'requested' or new.status <> 'accepted' then
      raise exception 'You can only accept a waiting ride for yourself.' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.providers p where p.id = v_uid and p.verification_status = 'approved'
    ) then
      raise exception 'Your partner account is not approved yet.' using errcode = '42501';
    end if;
  elsif old.driver_id = v_uid then
    -- ... or move their own trip forward, or close it.
    if new.driver_id is distinct from old.driver_id then
      raise exception 'This trip belongs to another driver.' using errcode = '42501';
    end if;
    if new.status is distinct from old.status and not (
         (old.status = 'accepted' and new.status = 'arriving')
      or (old.status = 'arriving' and new.status = 'ongoing')
      or (old.status = 'ongoing' and new.status = 'completed')
      or (old.status = any (v_open) and new.status = 'cancelled')
    ) then
      raise exception 'This ride cannot be updated.' using errcode = '42501';
    end if;
  else
    raise exception 'This ride is not yours.' using errcode = '42501';
  end if;

  -- Captains never change the price or ride type.
  if new.fare is distinct from old.fare
     or new.list_fare is distinct from old.list_fare
     or new.ride_type is distinct from old.ride_type
     or new.seats is distinct from old.seats then
    raise exception 'The fare cannot be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists rides_guard on public.rides;
create trigger rides_guard
  before insert or update on public.rides
  for each row execute function public.rides_guard();

-- 3. Who can read waiting rides ---------------------------------------------------------------
-- Before: every signed-in user. Now: the passenger, the assigned captain, and approved captains
-- (they need to see requests to accept them).
drop policy if exists "rides read own or open" on public.rides;
create policy "rides read own or open"
  on public.rides
  for select
  to authenticated
  using (
    passenger_id = auth.uid()
    or driver_id = auth.uid()
    or (
      status = 'requested'
      and exists (
        select 1 from public.providers p
         where p.id = auth.uid() and p.verification_status = 'approved'
      )
    )
  );
