-- In-app "Delete my account" (Google Play account-deletion policy).
--
-- Run in the Supabase SQL editor. Safe to re-run.
-- The app calls request_account_deletion(); the request lands in account_deletion_requests and
-- the MTUK team deletes the account within 30 days (as the website privacy page says), keeping
-- only ride / payment records the law requires. Older apps without this function fall back to
-- an email request, so nothing breaks before this file is run.

create table if not exists public.account_deletion_requests (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'done', 'cancelled')),
  requested_at timestamptz not null default now(),
  handled_at timestamptz
);

-- Only the server-side function writes here; admins read it with the service role / dashboard.
alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from anon, authenticated;

create or replace function public.request_account_deletion(p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;

  insert into public.account_deletion_requests (user_id, email, reason)
  select v_uid, u.email, left(nullif(trim(p_reason), ''), 500)
  from auth.users u
  where u.id = v_uid
  on conflict (user_id) do update
    set status = 'pending',
        reason = excluded.reason,
        requested_at = now(),
        handled_at = null;

  -- Stop ride alerts to this account right away.
  delete from public.push_tokens where user_id = v_uid;
end;
$$;

revoke all on function public.request_account_deletion(text) from public, anon;
grant execute on function public.request_account_deletion(text) to authenticated;
