-- Push notifications for passengers and service providers (works when the app is closed).
-- Run once in the Supabase SQL editor, after rides.sql, providers.sql and the admin traffic.sql
-- (driver_locations).
--
-- How it works:
--   1. The app registers its Expo push token with register_push_token().
--   2. A trigger on public.rides fires on every booking / status change (from the app, the
--      backend or the admin panel) and sends the message through the Expo Push API using
--      pg_net, so nothing has to run in the app or on Render for it to arrive.
--
-- Who gets what:
--   new booking  -> online, approved drivers within 8 km of the pickup
--   accepted     -> passenger  ("Driver is on the way" + vehicle number + OTP)
--   arriving     -> passenger  ("Driver has arrived")
--   ongoing      -> passenger  ("Ride started")
--   completed    -> passenger + driver
--   cancelled    -> the other side (passenger cancelled -> driver; otherwise -> both)

create extension if not exists pg_net;

-- 1. Tokens ------------------------------------------------------------------------------

create table if not exists public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists push_tokens_user_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;
-- No policies: the app only uses the two functions below, the trigger reads as definer.
revoke all on public.push_tokens from anon, authenticated;

create or replace function public.register_push_token(p_token text, p_platform text default '')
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
  -- One device = one account: a token moves to whoever signed in last on that phone.
  insert into public.push_tokens (token, user_id, platform, updated_at)
  values (p_token, auth.uid(), left(coalesce(p_platform, ''), 20), now())
  on conflict (token) do update
  set user_id = excluded.user_id,
      platform = excluded.platform,
      updated_at = now();
end;
$$;

-- Called on logout so the next person on the phone does not get the old account's alerts.
create or replace function public.unregister_push_token(p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
$$;

revoke all on function public.register_push_token(text, text) from public, anon;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;
grant execute on function public.unregister_push_token(text) to authenticated;

-- 2. Sending ----------------------------------------------------------------------------

-- Sends one notification to every device of the given users. Expo accepts up to 100
-- messages per request; a ride alert goes to far fewer.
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
begin
  select jsonb_agg(jsonb_build_object(
           'to', t.token,
           'title', p_title,
           'body', p_body,
           'data', p_data,
           'sound', 'default',
           'priority', 'high',
           'channelId', 'rides',
           'ttl', 600
         ) || case
           -- Ride requests get Accept / Reject buttons (category registered by the app).
           when p_data->>'kind' = 'request' then jsonb_build_object('categoryId', 'ride_request')
           else '{}'::jsonb
         end)
    into v_messages
    from (
      select token from public.push_tokens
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

-- 3. Ride events ------------------------------------------------------------------------

create or replace function public.notify_ride_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_drivers uuid[];
  v_fare text := '₹' || new.fare::text;
  v_vehicle text := coalesce(nullif(new.vehicle_number, ''), 'your e-rickshaw');
  v_driver text := coalesce(nullif(new.driver_name, ''), 'Your driver');
  v_passenger_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'passenger');
  v_driver_data jsonb := jsonb_build_object('rideId', new.id, 'for', 'driver');
begin
  -- A notification must never block or fail a booking / status change.
  begin
    if tg_op = 'INSERT' then
      if new.status = 'requested' then
        select array_agg(l.provider_id)
          into v_drivers
          from public.driver_locations l
          join public.providers p on p.id = l.provider_id and p.verification_status = 'approved'
         where l.is_online
           and l.updated_at > now() - interval '2 hours'
           and l.provider_id <> new.passenger_id
           -- ~8 km box around the pickup (cheap, no PostGIS needed).
           and abs(l.lat - new.pickup_lat) < 0.072
           and abs(l.lng - new.pickup_lng) < 0.072 / greatest(cos(radians(new.pickup_lat)), 0.2);
        if v_drivers is not null then
          perform public.push_to_users(
            v_drivers,
            'New ride request · ' || v_fare,
            new.pickup || ' → ' || new.dropoff,
            jsonb_build_object('rideId', new.id, 'for', 'driver', 'kind', 'request')
          );
        end if;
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

drop trigger if exists rides_notify on public.rides;
create trigger rides_notify
  after insert or update of status on public.rides
  for each row execute function public.notify_ride_change();

-- 4. Housekeeping: forget phones not seen for 60 days ------------------------------------

do $$
begin
  perform cron.unschedule('prune-push-tokens');
exception
  when others then null;
end $$;

select cron.schedule(
  'prune-push-tokens',
  '17 3 * * *',
  $$delete from public.push_tokens where updated_at < now() - interval '60 days';$$
);
