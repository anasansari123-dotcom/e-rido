-- Ride notifications that know about Private and Sharing rides.
-- Run in the Supabase SQL editor AFTER push-notifications.sql, push-ride-alarm.sql and
-- ride-sharing.sql. Safe to re-run. It replaces notify_ride_change() and the rides_notify trigger.
-- IMPORTANT: push-ride-dispatch.sql replaces push_ride_request() below with the "500 m first, then
-- wider" wave model. Whenever you run this file, run push-ride-dispatch.sql again after it.
--
-- Captain (driver) notifications
--   * New request leads with how many passengers and the type, in capitals:
--       "👥 3 PASSENGERS · SHARING · ₹45 (Cash)"  or  "🔒 4 PASSENGERS · PRIVATE · ₹80 (Cash)"
--     then a Hindi line ("3 सवारी · शेयरिंग"), the pickup distance, trip length and drop.
--     Sharing: 1-4 seats per booking. Private is always one passenger.
--   * Only captains who can take the ride are alerted:
--       - free captains within ~8 km get every request;
--       - a captain on a private trip gets nothing;
--       - a captain on a sharing trip gets only sharing requests that fit the free seats, with
--         the pickup within 2 km and going the same way (same rules as the app's "On your route").
--   * A passenger who switches Sharing -> Private (or back) while waiting is announced again,
--     so captains hear about the new fare.
--   * Trip completed tells the captain how many passengers are still on board.
--
-- Passenger notifications
--   * "Driver is on the way" says Private / Sharing.
--   * Sharing passengers already on board hear when another passenger is joining (no names).

-- Compass bearing in degrees (0 = north) from point 1 to point 2.
-- First ride free columns (also created by first-ride-and-ratings.sql), so this file runs in any order.
alter table public.rides
  add column if not exists promo text,
  add column if not exists list_fare integer;

create or replace function public.geo_bearing(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select mod(
    degrees(atan2(
      sin(radians(p_lng2 - p_lng1)) * cos(radians(p_lat2)),
      cos(radians(p_lat1)) * sin(radians(p_lat2))
        - sin(radians(p_lat1)) * cos(radians(p_lat2)) * cos(radians(p_lng2 - p_lng1))
    ))::numeric + 360,
    360
  )::double precision;
$$;

-- Straight-line distance in km.
create or replace function public.geo_km(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 6371 * 2 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

revoke all on function public.geo_bearing(double precision, double precision, double precision, double precision) from public, anon;
revoke all on function public.geo_km(double precision, double precision, double precision, double precision) from public, anon;

-- Sends a ride request to every captain who can take it, each with their own pickup distance.
-- p_changed: the passenger switched the ride type while waiting (announced as an update).
create or replace function public.push_ride_request(p_ride public.rides, p_changed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity constant integer := 4;
  v_busy_pickup_km constant double precision := 2;
  v_max_angle constant double precision := 60;
  v_row record;
  v_away text;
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
begin
  v_title := case when v_sharing then '👥 ' else '🔒 ' end
    || v_seats || ' PASSENGER' || case when v_seats = 1 then '' else 'S' end
    || case when v_sharing then ' · SHARING' else ' · PRIVATE' end
    || ' · ' || v_fare;
  v_count := v_seats || ' सवारी · ' || case when v_sharing then 'शेयरिंग राइड' else 'प्राइवेट राइड (पूरा ई-रिक्शा)' end;
  if p_changed then
    v_title := '🔄 Changed to ' || v_title;
  end if;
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
      -- Where the captain's current trip is heading: the farthest drop on board.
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
       -- ~8 km box around the pickup (cheap, no PostGIS needed).
       and abs(l.lat - p_ride.pickup_lat) < 0.072
       and abs(l.lng - p_ride.pickup_lng) < 0.072 / greatest(cos(radians(p_ride.pickup_lat)), 0.2)
  loop
    if v_row.trips > 0 then
      -- Busy captain: only a sharing request that fits, is near, and goes the same way.
      continue when v_row.locked > 0 or not v_sharing;
      continue when v_row.seats_used + v_seats > v_capacity;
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

    v_away := case
      when v_row.away_km < 1 then (greatest(50, round(v_row.away_km * 20) * 50))::int::text || ' m'
      else round(v_row.away_km::numeric, 1)::text || ' km'
    end;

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
  end loop;
end;
$$;

revoke all on function public.push_ride_request(public.rides, boolean) from public, anon, authenticated;

create or replace function public.notify_ride_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fare text := '₹' || new.fare::text;
  v_free boolean := new.promo = 'first_ride_free';
  v_vehicle text := coalesce(nullif(new.vehicle_number, ''), 'your e-rickshaw');
  v_driver text := coalesce(nullif(new.driver_name, ''), 'Your driver');
  v_sharing boolean := new.ride_type = 'sharing';
  v_kind text := case when new.ride_type = 'sharing' then 'Sharing' else 'Private' end;
  v_passenger_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'passenger');
  v_driver_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'driver');
  v_others uuid[];
  v_left integer;
begin
  -- A notification must never block or fail a booking / status change.
  begin
    if tg_op = 'INSERT' then
      if new.status = 'requested' then
        perform public.push_ride_request(new, false);
      end if;
      return new;
    end if;

    -- Passenger switched Sharing <-> Private (or the seats) while still waiting for a driver.
    if new.status = 'requested'
       and old.status = 'requested'
       and (new.ride_type is distinct from old.ride_type or new.seats is distinct from old.seats) then
      perform public.push_ride_request(new, true);
      return new;
    end if;

    if new.status is not distinct from old.status then
      return new;
    end if;

    case new.status
      when 'accepted' then
        perform public.push_to_users(
          array[new.passenger_id],
          v_driver || ' is on the way · ' || v_kind || ' ride',
          v_vehicle || ' is coming to ' || new.pickup || '. Your OTP is ' || new.otp || '.'
            || case when v_sharing
                 then ' Other passengers going your way may share the ride.'
                 else ' The whole e-rickshaw is booked for you.'
               end,
          v_passenger_data
        );
        -- Tell sharing passengers already with this captain that someone is joining.
        if v_sharing and new.driver_id is not null then
          select array_agg(r.passenger_id)
            into v_others
            from public.rides r
           where r.driver_id = new.driver_id
             and r.id <> new.id
             and r.ride_type = 'sharing'
             and r.status in ('accepted', 'arriving', 'ongoing')
             and r.created_at > now() - interval '24 hours';
          if v_others is not null then
            perform public.push_to_users(
              v_others,
              '👥 Another passenger is joining',
              'Your driver will make a short stop to pick up a sharing passenger. Your fare does not change.',
              jsonb_build_object('for', 'passenger')
            );
          end if;
        end if;
      when 'arriving' then
        perform public.push_to_users(
          array[new.passenger_id],
          'Your driver has arrived',
          v_vehicle || ' is at the pickup point. Share OTP ' || new.otp || ' to start.',
          v_passenger_data
        );
      when 'ongoing' then
        perform public.push_to_users(
          array[new.passenger_id],
          'Ride started',
          'On the way to ' || new.dropoff || '. Have a safe ride!',
          v_passenger_data
        );
      when 'completed' then
        perform public.push_to_users(
          array[new.passenger_id],
          'Ride completed',
          case
            when v_free then 'You reached ' || new.dropoff || '. Your first ride was FREE, nothing to pay.'
            else 'You reached ' || new.dropoff || '. Please pay ' || v_fare || ' in cash.'
          end,
          v_passenger_data
        );
        if new.driver_id is not null then
          select count(*)
            into v_left
            from public.rides r
           where r.driver_id = new.driver_id
             and r.id <> new.id
             and r.status in ('accepted', 'arriving', 'ongoing')
             and r.created_at > now() - interval '24 hours';
          perform public.push_to_users(
            array[new.driver_id],
            'Trip completed · ' || v_kind,
            case
              when v_free then 'FREE first ride for ' || new.passenger_name || ': do not collect cash. MTUK pays you ₹'
                || coalesce(new.list_fare, 0)::text || '.'
              else 'Collect ' || v_fare || ' in cash from ' || new.passenger_name || '.'
            end
              || case
                   when v_left > 0 then ' ' || v_left || ' more passenger'
                     || case when v_left = 1 then '' else 's' end || ' on this trip.'
                   else ''
                 end,
            v_driver_data
          );
        end if;
      when 'cancelled' then
        if coalesce(new.cancelled_by, '') <> 'driver' then
          if new.driver_id is not null then
            perform public.push_to_users(
              array[new.driver_id],
              'Ride cancelled · ' || v_kind,
              case when new.cancelled_by = 'passenger'
                then new.passenger_name || ' cancelled the ride from ' || new.pickup || '.'
                else 'The ride from ' || new.pickup || ' was cancelled.'
              end
                || case when v_sharing then ' Their seat is free again.' else '' end,
              v_driver_data
            );
          end if;
        end if;
        if coalesce(new.cancelled_by, '') <> 'passenger' then
          perform public.push_to_users(
            array[new.passenger_id],
            'Ride cancelled',
            case when new.cancelled_by = 'system'
              then 'No driver could complete your ride from ' || new.pickup || '. You can book again.'
              else 'Your ride from ' || new.pickup || ' was cancelled. You can book again.'
            end,
            v_passenger_data
          );
        end if;
      else
        null;
    end case;
  exception when others then
    raise warning 'notify_ride_change failed: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.notify_ride_change() from public, anon, authenticated;

-- Also fire when the passenger changes the ride type or seats while waiting.
drop trigger if exists rides_notify on public.rides;
create trigger rides_notify
  after insert or update of status, ride_type, seats on public.rides
  for each row execute function public.notify_ride_change();
