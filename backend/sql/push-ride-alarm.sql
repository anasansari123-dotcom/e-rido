-- Rapido-Captain-style ride request alerts: alarm tone + long vibration, and each driver sees
-- how far the pickup is from them.
--
-- Run in the Supabase SQL editor AFTER push-notifications.sql. Safe to re-run.
-- Nothing breaks for phones with the older app: they never register with p_ride_alarm, so they
-- keep receiving requests on the "rides" channel exactly as before.

-- 1. Remember which phones have the alarm channel ("ride_requests") -------------------------

alter table public.push_tokens
  add column if not exists ride_alarm boolean not null default false;

-- Same as register_push_token, plus the ride_alarm flag. The app falls back to the old function
-- if this one does not exist yet.
create or replace function public.register_push_token_v2(
  p_token text,
  p_platform text,
  p_ride_alarm boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$' then
    raise exception 'Invalid push token.' using errcode = '22023';
  end if;
  insert into public.push_tokens (token, user_id, platform, ride_alarm, updated_at)
  values (p_token, auth.uid(), left(coalesce(p_platform, ''), 20), coalesce(p_ride_alarm, false), now())
  on conflict (token) do update
  set user_id = excluded.user_id,
      platform = excluded.platform,
      ride_alarm = excluded.ride_alarm,
      updated_at = now();
end;
$$;

revoke all on function public.register_push_token_v2(text, text, boolean) from public, anon;
grant execute on function public.register_push_token_v2(text, text, boolean) to authenticated;

-- 2. Sending: ride requests go to the alarm channel on phones that have it --------------------

create or replace function public.push_to_users(
  p_user_ids uuid[],
  p_title text,
  p_body text,
  p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_messages jsonb;
  v_request boolean := p_data->>'kind' = 'request';
begin
  select jsonb_agg(jsonb_build_object(
           'to', t.token,
           'title', p_title,
           'body', p_body,
           'data', p_data,
           'priority', 'high',
           'ttl', case when v_request then 60 else 600 end,
           'channelId', case when v_request and t.ride_alarm then 'ride_requests' else 'rides' end,
           'sound', case when v_request and t.ride_alarm then 'ride_request.wav' else 'default' end
         ) || case
           -- Ride requests get Accept / Reject buttons (category registered by the app).
           when v_request then jsonb_build_object('categoryId', 'ride_request')
           else '{}'::jsonb
         end)
    into v_messages
    from (
      select token, ride_alarm from public.push_tokens
      where user_id = any (p_user_ids)
      order by updated_at desc
      limit 100
    ) t;

  if v_messages is null then
    return;
  end if;

  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := v_messages,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json')
  );
end;
$$;

revoke all on function public.push_to_users(uuid[], text, text, jsonb) from public, anon, authenticated;

-- 3. Ride events: same as push-notifications.sql, but a new booking is sent to each nearby
--    driver separately with their own distance to the pickup ---------------------------------

create or replace function public.notify_ride_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_driver_row record;
  v_away_km numeric;
  v_away text;
  v_fare text := '₹' || new.fare::text;
  v_trip text := round(new.distance_km::numeric, 1)::text || ' km';
  v_vehicle text := coalesce(nullif(new.vehicle_number, ''), 'your e-rickshaw');
  v_driver text := coalesce(nullif(new.driver_name, ''), 'Your driver');
  v_passenger_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'passenger');
  v_driver_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'driver');
begin
  -- A notification must never block or fail a booking / status change.
  begin
    if tg_op = 'INSERT' then
      if new.status = 'requested' then
        for v_driver_row in
          select l.provider_id, l.lat, l.lng
            from public.driver_locations l
            join public.providers p on p.id = l.provider_id and p.verification_status = 'approved'
           where l.is_online
             and l.updated_at > now() - interval '2 hours'
             and l.provider_id <> new.passenger_id
             -- ~8 km box around the pickup (cheap, no PostGIS needed).
             and abs(l.lat - new.pickup_lat) < 0.072
             and abs(l.lng - new.pickup_lng) < 0.072 / greatest(cos(radians(new.pickup_lat)), 0.2)
        loop
          -- Straight-line distance from this driver to the pickup (haversine).
          v_away_km := 6371 * 2 * asin(sqrt(
            power(sin(radians(new.pickup_lat - v_driver_row.lat) / 2), 2)
            + cos(radians(v_driver_row.lat)) * cos(radians(new.pickup_lat))
              * power(sin(radians(new.pickup_lng - v_driver_row.lng) / 2), 2)
          ));
          v_away := case
            when v_away_km < 1 then (greatest(50, round(v_away_km * 20) * 50))::int::text || ' m'
            else round(v_away_km, 1)::text || ' km'
          end;
          perform public.push_to_users(
            array[v_driver_row.provider_id],
            '🛺 New ride · ' || v_fare || ' (Cash)',
            '📍 ' || v_away || ' away · ' || new.pickup || E'\n'
              || '🏁 ' || v_trip || ' trip · ' || new.dropoff,
            jsonb_build_object(
              'rideId', new.id,
              'for', 'driver',
              'kind', 'request',
              'awayKm', round(v_away_km, 2)
            )
          );
        end loop;
      end if;
      return new;
    end if;

    if new.status is not distinct from old.status then
      return new;
    end if;

    case new.status
      when 'accepted' then
        perform public.push_to_users(
          array[new.passenger_id],
          v_driver || ' is on the way',
          v_vehicle || ' is coming to ' || new.pickup || '. Your OTP is ' || new.otp || '.',
          v_passenger_data
        );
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
          'You reached ' || new.dropoff || '. Please pay ' || v_fare || ' in cash.',
          v_passenger_data
        );
        if new.driver_id is not null then
          perform public.push_to_users(
            array[new.driver_id],
            'Trip completed',
            'Collect ' || v_fare || ' in cash from ' || new.passenger_name || '.',
            v_driver_data
          );
        end if;
      when 'cancelled' then
        if coalesce(new.cancelled_by, '') <> 'driver' then
          if new.driver_id is not null then
            perform public.push_to_users(
              array[new.driver_id],
              'Ride cancelled',
              case when new.cancelled_by = 'passenger'
                then new.passenger_name || ' cancelled the ride from ' || new.pickup || '.'
                else 'The ride from ' || new.pickup || ' was cancelled.'
              end,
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
-- The rides_notify trigger from push-notifications.sql already calls notify_ride_change().
