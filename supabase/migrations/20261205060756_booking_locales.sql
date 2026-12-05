-- The language a booking's client reads, so that emails to them can be in it.
--
-- A guest has no account to keep a language on. The web server notes the
-- language of the page a booking was made from, and of the booking's own page
-- each time the client opens it (a session the expert added by hand has no
-- language until then). Emails to the client are written in it; with nothing
-- noted they stay in English.
--
-- Kept beside the booking, not on it: the bookings table is guarded and
-- watched, and this is neither money nor schedule.
--
-- Read and written by the server only (its functions ask for its secret).
--
-- Additive: one table and two functions.

create table public.booking_locales (
  appointment_id uuid primary key references public.appointments (id) on delete cascade,
  -- A language tag as the site names its languages: "ru", "pt", "zh-Hans".
  locale text not null check (locale ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'),
  updated_at timestamptz not null default now()
);

alter table public.booking_locales enable row level security;
-- No policies: nobody reads or writes it but the two functions below.

-- Notes the language for a booking, named by its id or by the secret part of its link.
-- Does nothing for a booking that does not exist.
create function public.booking_locale_set(p_secret text, p_id uuid, p_token text, p_locale text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment uuid;
begin
  perform private.secret_livemode(p_secret);
  if p_locale is null or p_locale !~ '^[a-z]{2}(-[A-Za-z]{2,4})?$' then
    raise exception 'not a language' using errcode = '22023';
  end if;

  if p_id is not null then
    select a.id into appointment from public.appointments a where a.id = p_id;
  elsif p_token is not null then
    select t.appointment_id into appointment from private.booking_tokens t where t.token = p_token;
  end if;
  if appointment is null then
    return;
  end if;

  insert into public.booking_locales (appointment_id, locale)
  values (appointment, p_locale)
  on conflict (appointment_id) do update
    set locale = excluded.locale, updated_at = now()
    where public.booking_locales.locale is distinct from excluded.locale;
end;
$$;

-- The language noted for a booking, or null.
create function public.booking_locale_get(p_secret text, p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.secret_livemode(p_secret);
  return (select l.locale from public.booking_locales l where l.appointment_id = p_id);
end;
$$;

revoke all on public.booking_locales from anon, authenticated;
grant all on public.booking_locales to service_role;

-- The server calls these with the public key and its secret, as it does the booking functions.
revoke execute on function public.booking_locale_set(text, uuid, text, text) from public;
grant execute on function public.booking_locale_set(text, uuid, text, text) to anon, authenticated;
revoke execute on function public.booking_locale_get(text, uuid) from public;
grant execute on function public.booking_locale_get(text, uuid) to anon, authenticated;
