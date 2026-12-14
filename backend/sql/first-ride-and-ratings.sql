-- First ride free + ride ratings (passenger -> captain) + app feedback.
--
-- Run in the Supabase SQL editor. Safe to re-run. Then run push-ride-types.sql and
-- push-ride-dispatch.sql again (in that order) so ride alerts say "FREE ride" for free rides.
-- Until this file is run the backend keeps charging normal fares and the app hides ratings.

-- 1. First ride free --------------------------------------------------------------------------
-- fare = what the passenger pays (0 for a free first ride).
-- list_fare = the normal price, which MTUK pays the captain for a free ride.
alter table public.rides
  add column if not exists promo text,
  add column if not exists list_fare integer;

-- 2. Ride ratings -----------------------------------------------------------------------------
create table if not exists public.ride_ratings (
  ride_id uuid primary key references public.rides (id) on delete cascade,
  passenger_id uuid not null references auth.users (id) on delete cascade,
  driver_id uuid not null references auth.users (id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  tags text[] not null default '{}',
  comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ride_ratings_driver_idx on public.ride_ratings (driver_id, created_at desc);
create index if not exists ride_ratings_passenger_idx on public.ride_ratings (passenger_id);

alter table public.ride_ratings enable row level security;

-- Passengers see their own ratings (to know which rides are rated). Captains read theirs only
-- through driver_rating_summary(), which does not reveal who rated.
drop policy if exists "ride ratings read own" on public.ride_ratings;
create policy "ride ratings read own"
  on public.ride_ratings
  for select
  to authenticated
  using (passenger_id = auth.uid());

revoke insert, update, delete on public.ride_ratings from anon, authenticated;

-- Passenger rates a completed ride. Can change the rating for 7 days.
create or replace function public.rate_ride(
  p_ride_id uuid,
  p_stars integer,
  p_tags text[] default '{}',
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ride record;
  v_tags text[];
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then
    raise exception 'Choose 1 to 5 stars.' using errcode = '22023';
  end if;

  select id, passenger_id, driver_id, status
    into v_ride
    from public.rides
   where id = p_ride_id;
  if not found or v_ride.passenger_id <> v_uid then
    raise exception 'Ride not found.' using errcode = '42501';
  end if;
  if v_ride.status <> 'completed' or v_ride.driver_id is null then
    raise exception 'You can rate a ride after it is completed.' using errcode = '22023';
  end if;

  select coalesce(array_agg(t), '{}')
    into v_tags
    from (
      select left(trim(tag), 40) as t
        from unnest(coalesce(p_tags, '{}')) as tag
       where trim(tag) <> ''
       limit 8
    ) cleaned;

  insert into public.ride_ratings (ride_id, passenger_id, driver_id, stars, tags, comment)
  values (p_ride_id, v_uid, v_ride.driver_id, p_stars, v_tags, left(nullif(trim(p_comment), ''), 500))
  on conflict (ride_id) do update
    set stars = excluded.stars,
        tags = excluded.tags,
        comment = excluded.comment,
        updated_at = now()
    where public.ride_ratings.created_at > now() - interval '7 days';
end;
$$;

revoke all on function public.rate_ride(uuid, integer, text[], text) from public, anon;
grant execute on function public.rate_ride(uuid, integer, text[], text) to authenticated;

-- Average rating of a captain. Anyone signed in sees average + count (the passenger sees it on
-- the driver card). The captain also gets their recent feedback, without passenger names.
create or replace function public.driver_rating_summary(p_driver_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_driver uuid := coalesce(p_driver_id, auth.uid());
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  select jsonb_build_object(
           'average', coalesce(round(avg(stars)::numeric, 1), 0),
           'count', count(*)
         )
    into v_result
    from public.ride_ratings
   where driver_id = v_driver;

  if v_driver = v_uid then
    v_result := v_result || jsonb_build_object(
      'breakdown', (
        select jsonb_object_agg(s, coalesce(c, 0))
          from generate_series(1, 5) s
          left join (
            select stars, count(*) c from public.ride_ratings where driver_id = v_driver group by stars
          ) x on x.stars = s
      ),
      'topTags', coalesce((
        select jsonb_agg(jsonb_build_object('tag', tag, 'count', c) order by c desc)
          from (
            select tag, count(*) c
              from public.ride_ratings, unnest(tags) tag
             where driver_id = v_driver and stars >= 4
             group by tag
             order by c desc
             limit 5
          ) t
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object('stars', stars, 'tags', tags, 'comment', comment, 'at', created_at)
                         order by created_at desc)
          from (
            select stars, tags, comment, created_at
              from public.ride_ratings
             where driver_id = v_driver
             order by created_at desc
             limit 10
          ) r
      ), '[]'::jsonb)
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.driver_rating_summary(uuid) from public, anon;
grant execute on function public.driver_rating_summary(uuid) to authenticated;

-- 3. App feedback (both apps, Profile > Send feedback) ------------------------------------------
create table if not exists public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  email text,
  app text not null default 'passenger',
  category text not null default 'suggestion' check (category in ('suggestion', 'problem', 'praise', 'other')),
  stars smallint check (stars between 1 and 5),
  message text not null,
  app_version text,
  platform text,
  status text not null default 'new' check (status in ('new', 'seen', 'done')),
  created_at timestamptz not null default now()
);

create index if not exists app_feedback_created_idx on public.app_feedback (created_at desc);

alter table public.app_feedback enable row level security;
revoke all on public.app_feedback from anon, authenticated;

create or replace function public.submit_app_feedback(
  p_category text,
  p_message text,
  p_stars integer default null,
  p_app text default 'passenger',
  p_app_version text default null,
  p_platform text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_recent integer;
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_message is null or length(trim(p_message)) < 3 then
    raise exception 'Please write a few words.' using errcode = '22023';
  end if;
  -- At most 5 messages an hour per account.
  select count(*) into v_recent
    from public.app_feedback
   where user_id = v_uid and created_at > now() - interval '1 hour';
  if v_recent >= 5 then
    raise exception 'Too many messages. Please try again later.' using errcode = '22023';
  end if;

  insert into public.app_feedback (user_id, email, app, category, stars, message, app_version, platform)
  select v_uid,
         u.email,
         case when p_app = 'captain' then 'captain' else 'passenger' end,
         case when p_category in ('suggestion', 'problem', 'praise', 'other') then p_category else 'other' end,
         case when p_stars between 1 and 5 then p_stars else null end,
         left(trim(p_message), 1000),
         left(p_app_version, 20),
         left(p_platform, 20)
    from auth.users u
   where u.id = v_uid;
end;
$$;

revoke all on function public.submit_app_feedback(text, text, integer, text, text, text) from public, anon;
grant execute on function public.submit_app_feedback(text, text, integer, text, text, text) to authenticated;
