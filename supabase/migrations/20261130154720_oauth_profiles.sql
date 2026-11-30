-- Google and Apple sign-in.
-- 1. New profiles take the name and picture a provider sends.
-- 2. become_expert(): a provider sign-up cannot carry a role, so the app calls
--    this after sign-in when the person chose to offer consultations.

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  chosen_role text := case when meta ->> 'role' = 'expert' then 'expert' else 'user' end;
  display_name text := coalesce(nullif(btrim(meta ->> 'full_name'), ''), nullif(btrim(meta ->> 'name'), ''), '');
  picture text := coalesce(meta ->> 'avatar_url', meta ->> 'picture');
begin
  insert into public.users (id, email, full_name, role, avatar_url)
  values (
    new.id,
    coalesce(new.email, ''),
    left(display_name, 120),
    chosen_role,
    case when picture ~ '^https://' and length(picture) <= 1000 then picture end
  );

  if chosen_role = 'expert' then
    insert into public.expert_profiles (user_id) values (new.id);
  end if;

  return new;
end;
$$;

-- Makes the caller an expert. One way, and safe to call twice.
create function public.become_expert()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  update public.users set role = 'expert' where id = uid and role <> 'expert';
  insert into public.expert_profiles (user_id) values (uid) on conflict (user_id) do nothing;
end;
$$;

revoke execute on function public.become_expert() from public, anon;
grant execute on function public.become_expert() to authenticated;
