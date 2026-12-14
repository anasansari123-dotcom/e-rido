-- Ride request dispatch in waves ("nearest captains first, then wider").
-- Run in the Supabase SQL editor AFTER push-ride-types.sql (it replaces push_ride_request()).
-- Needs pg_cron (Database > Extensions). Safe to re-run.
--
-- How a new booking reaches captains
--   Wave 1, at booking   : EVERY online captain within 500 m of the pickup who can take it:
--                          all free captains, and captains on a sharing trip with enough free seats
--                          (within 500 m the "same direction" rule is not applied).
--                          If fewer than 3 captains got it, it widens straight away to 2 km, 4 km, 8 km
--                          until at least 3 have it, so a quiet area does not wait.
--   Wave 2, after 30 s   : still not accepted -> everyone within 2 km.
--   Wave 3, after 60 s   : -> 4 km.
--   Wave 4, after 90 s   : -> 8 km.
--   Reminder, after 2 min: still waiting -> rings again for every captain who already got it.
--   Waves stop when a captain accepts, the passenger cancels, or after 10 minutes.
--   Busy (sharing) captains further than 500 m only get it within 2 km and going the same way,
--   as before. Captains on a private trip never get requests.
--   A captain is never sent the same request twice (except the reminder and a ride-type change).
--
-- Passenger app: ride_dispatch_status(ride_id) says how many captains were alerted and how far.

-- First ride free columns (also created by first-ride-and-ratings.sql), so this file runs in any order.
alter table public.rides
  add column if not exists promo text,
  add column if not exists list_fare integer;

-- 1. Bookkeeping --------------------------------------------------------------------------

create table if not exists public.ride_request_pushes (
  ride_id uuid not null references public.rides (id) on delete cascade,
  provider_id uuid not null references auth.users (id) on delete cascade,
  away_km double precision,
  sent_at timestamptz not null default now(),
  primary key (ride_id, provider_id)
);

create table if not exists public.ride_dispatch (
  ride_id uuid primary key references public.rides (id) on delete cascade,
  radius_km double precision not null default 0,
  reminded_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.ride_request_pushes enable row level security;
alter table public.ride_dispatch enable row level security;
-- No policies: only the security definer functions below read or write them.
revoke all on public.ride_request_pushes from anon, authenticated;
revoke all on public.ride_dispatch from anon, authenticated;

-- 2. One wave: alert every captain within p_radius_km who can take the ride -------------------
-- p_resend: also alert captains who already got it (ride type changed, or the reminder).
-- Returns how many captains were alerted by this call.
create or replace function public.dispatch_ride_wave(
  p_ride public.rides,
  p_radius_km double precision,
  p_resend boolean,
  p_prefix text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity constant integer := 4;
  v_all_km constant double precision := 0.5;   -- everyone who can take it, no direction rule
  v_busy_pickup_km constant double precision := 2;
  v_max_angle constant double precision := 60;
  v_row record;
  v_away text;
  v_sent integer := 0;
  v_new boolean;
  v_sharing boolean := p_ride.ride_type = 'sharing';
  v_seats integer := case when p_ride.ride_type = 'sharing' then greatest(1, coalesce(p_ride.seats, 1)) else 1 end;
  v_fare text := case
    when p_ride.promo = 'first_ride_free'
      then 'FREE ride · MTUK pays ₹' || coalesce(p_ride.list_fare, 0)::text
    else '₹' || p_ride.fare::text || ' (Cash)'
  end;
  v_trip text := round(p_ride.distance_km::numeric, 1)::text || ' km';
  v_title text;
  v_meaning text;
  v_count text;
  v_angle double precision;
  v_box double precision := greatest(p_radius_km, 0.1) / 111.0;
begin
  v_title := coalesce(p_prefix, '')
    || case when v_sharing then '👥 ' else '🔒 ' end
    || v_seats || ' PASSENGER' || case when v_seats = 1 then '' else 'S' end
    || case when v_sharing then ' · SHARING' else ' · PRIVATE' end
    || ' · ' || v_fare;
  v_count := v_seats || ' सवारी · ' || case when v_sharing then 'शेयरिंग राइड' else 'प्राइवेट राइड (पूरा ई-रिक्शा)' end;
  v_meaning := case
    when v_sharing then '👥 You can pick up more sharing passengers on the way.'
    else '🔒 Whole e-rickshaw: no other passenger on this trip.'
  end;

  for v_row in
    select l.provider_id,
           l.lat,
           l.lng,
           public.geo_km(l.lat, l.lng, p_ride.pickup_lat, p_ride.pickup_lng) as away_km,
           coalesce(o.trips, 0) as trips,
           coalesce(o.locked, 0) as locked,
           coalesce(o.seats_used, 0) as seats_used,
           f.drop_lat as far_lat,
           f.drop_lng as far_lng
      from public.driver_locations l
      join public.providers p on p.id = l.provider_id and p.verification_status = 'approved'
      left join lateral (
        select count(*) as trips,
               count(*) filter (where r.ride_type <> 'sharing') as locked,
               sum(r.seats) as seats_used
          from public.rides r
         where r.driver_id = l.provider_id
           and r.status in ('accepted', 'arriving', 'ongoing')
           and r.created_at > now() - interval '24 hours'
      ) o on true
      left join lateral (
        select r.drop_lat, r.drop_lng
          from public.rides r
         where r.driver_id = l.provider_id
           and r.status in ('accepted', 'arriving', 'ongoing')
           and r.created_at > now() - interval '24 hours'
         order by public.geo_km(l.lat, l.lng, r.drop_lat, r.drop_lng) desc
         limit 1
      ) f on true
     where l.is_online
       and l.updated_at > now() - interval '2 hours'
       and l.provider_id <> p_ride.passenger_id
       -- Cheap box first, exact distance below.
       and abs(l.lat - p_ride.pickup_lat) < v_box
       and abs(l.lng - p_ride.pickup_lng) < v_box / greatest(cos(radians(p_ride.pickup_lat)), 0.2)
     order by 4
  loop
    continue when v_row.away_km > p_radius_km;

    if v_row.trips > 0 then
      -- Busy captain: only a sharing request that fits in the free seats.
      continue when v_row.locked > 0 or not v_sharing;
      continue when v_row.seats_used + v_seats > v_capacity;
      if v_row.away_km > v_all_km then
        -- Further away: near enough and going the same way.
        continue when v_row.away_km > v_busy_pickup_km;
        if v_row.far_lat is not null then
          v_angle := abs(
            public.geo_bearing(v_row.lat, v_row.lng, v_row.far_lat, v_row.far_lng)
            - public.geo_bearing(p_ride.pickup_lat, p_ride.pickup_lng, p_ride.drop_lat, p_ride.drop_lng)
          );
          if v_angle > 180 then
            v_angle := 360 - v_angle;
          end if;
          continue when v_angle > v_max_angle;
        end if;
      end if;
    end if;

    insert into public.ride_request_pushes (ride_id, provider_id, away_km)
    values (p_ride.id, v_row.provider_id, v_row.away_km)
    on conflict (ride_id, provider_id) do nothing;
    v_new := found;
    continue when not v_new and not p_resend;
    if not v_new then
      update public.ride_request_pushes
         set sent_at = now(), away_km = v_row.away_km
       where ride_id = p_ride.id and provider_id = v_row.provider_id;
    end if;

    v_away := case
      when v_row.away_km < 1 then (greatest(50, round(v_row.away_km * 20) * 50))::int::text || ' m'
      else round(v_row.away_km::numeric, 1)::text || ' km'
    end;

    -- One captain failing (bad token etc.) must not stop the others.
    begin
      perform public.push_to_users(
        array[v_row.provider_id],
        v_title,
        v_count || E'\n'
          || '📍 ' || v_away || ' away · ' || p_ride.pickup || E'\n'
          || '🏁 ' || v_trip || ' trip · ' || p_ride.dropoff || E'\n'
          || case
               when v_row.trips > 0 then
                 '✅ On your route · ' || (v_capacity - v_row.seats_used) || ' of ' || v_capacity
                   || ' seats free before this booking'
               else v_meaning
             end,
        jsonb_build_object(
          'rideId', p_ride.id,
          'for', 'driver',
          'kind', 'request',
          'rideType', p_ride.ride_type,
          'seats', v_seats,
          'awayKm', round(v_row.away_km::numeric, 2)
        )
      );
      v_sent := v_sent + 1;
    exception when others then
      raise warning 'dispatch push to % failed: %', v_row.provider_id, sqlerrm;
    end;
  end loop;

  insert into public.ride_dispatch (ride_id, radius_km, updated_at)
  values (p_ride.id, p_radius_km, now())
  on conflict (ride_id) do update
    set radius_km = greatest(public.ride_dispatch.radius_km, excluded.radius_km),
        updated_at = now();

  return v_sent;
end;
$$;

revoke all on function public.dispatch_ride_wave(public.rides, double precision, boolean, text) from public, anon, authenticated;

-- 3. Called by the rides trigger (notify_ride_change in push-ride-types.sql) --------------------
create or replace function public.push_ride_request(p_ride public.rides, p_changed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min_captains constant integer := 3;
  v_radius double precision;
  v_total integer;
begin
  if p_changed then
    -- Ride type / seats changed: tell everyone in the area reached so far about the new fare.
    select greatest(coalesce(max(radius_km), 0.5), 0.5) into v_radius
      from public.ride_dispatch where ride_id = p_ride.id;
    perform public.dispatch_ride_wave(p_ride, coalesce(v_radius, 0.5), true, '🔄 Changed to ');
    return;
  end if;

  -- Everyone within 500 m, then wider at once until at least 3 captains have it.
  foreach v_radius in array array[0.5, 2, 4, 8]::double precision[] loop
    perform public.dispatch_ride_wave(p_ride, v_radius, false, null);
    select count(*) into v_total from public.ride_request_pushes where ride_id = p_ride.id;
    exit when v_total >= v_min_captains;
  end loop;
end;
$$;

revoke all on function public.push_ride_request(public.rides, boolean) from public, anon, authenticated;

-- 4. Later waves + reminder (pg_cron, every 15 seconds) ------------------------------------
create or replace function public.dispatch_ride_waves()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ride public.rides;
  v_age double precision;
  v_target double precision;
  v_radius double precision;
  v_reminded timestamptz;
  v_done integer := 0;
begin
  for v_ride in
    select r.*
      from public.rides r
     where r.status = 'requested'
       and r.created_at > now() - interval '10 minutes'
  loop
    begin
      v_age := extract(epoch from now() - v_ride.created_at);
      v_target := case
        when v_age >= 90 then 8
        when v_age >= 60 then 4
        when v_age >= 30 then 2
        else 0.5
      end;
      select d.radius_km, d.reminded_at into v_radius, v_reminded
        from public.ride_dispatch d where d.ride_id = v_ride.id;

      if v_radius is null or v_target > v_radius then
        perform public.dispatch_ride_wave(v_ride, v_target, false, null);
        v_done := v_done + 1;
      end if;

      if v_age >= 120 and v_reminded is null then
        update public.ride_dispatch set reminded_at = now() where ride_id = v_ride.id;
        perform public.dispatch_ride_wave(v_ride, greatest(v_target, coalesce(v_radius, 0)), true, '⏰ Still waiting · ');
      end if;
    exception when others then
      raise warning 'dispatch_ride_waves % failed: %', v_ride.id, sqlerrm;
    end;
  end loop;

  delete from public.ride_dispatch d
   using public.rides r
   where r.id = d.ride_id and r.created_at < now() - interval '2 days';
  return v_done;
end;
$$;

revoke all on function public.dispatch_ride_waves() from public, anon, authenticated;

create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule('ride-dispatch-waves');
exception
  when others then null;
end $$;

-- Second-level schedules need pg_cron 1.5+ (Supabase has it). Falls back to every minute.
do $$
begin
  perform cron.schedule('ride-dispatch-waves', '15 seconds', 'select public.dispatch_ride_waves();');
exception
  when others then
    perform cron.schedule('ride-dispatch-waves', '* * * * *', 'select public.dispatch_ride_waves();');
end $$;

-- 5. For the passenger: "sent to N captains within X" ----------------------------------------
create or replace function public.ride_dispatch_status(p_ride_id uuid)
returns table (captains integer, radius_km double precision, nearest_km double precision)
language sql
stable
security definer
set search_path = ''
as $$
  select (select count(*)::integer from public.ride_request_pushes p where p.ride_id = r.id),
         coalesce((select d.radius_km from public.ride_dispatch d where d.ride_id = r.id), 0),
         (select min(p.away_km) from public.ride_request_pushes p where p.ride_id = r.id)
    from public.rides r
   where r.id = p_ride_id
     and r.passenger_id = auth.uid();
$$;

revoke all on function public.ride_dispatch_status(uuid) from public, anon;
grant execute on function public.ride_dispatch_status(uuid) to authenticated;
