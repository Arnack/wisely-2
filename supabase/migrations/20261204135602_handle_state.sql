-- Is a link free? Asked by the sign-up page and the first-run setup while a
-- person types the link they want, often before they have an account.
--
-- Until now the page could only look for a row with that handle, so a word the
-- site keeps for itself ("tutor", "book", "pricing") looked free and was then
-- refused on saving. This answers with the rule the table itself enforces.
--
-- It tells nothing that is not public already: a handle is the path of a
-- public page, and the kept words only say which paths the site uses.
--
-- Additive: one new function, nothing that exists changes.

create function public.handle_state(p_handle text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_handle is null or not private.valid_handle(p_handle) then 'invalid'
    when exists (select 1 from public.expert_profiles e where e.handle = p_handle) then 'taken'
    else 'free'
  end;
$$;

-- Definer, because a visitor may not run the private rule or see the private schema.
revoke execute on function public.handle_state(text) from public;
grant execute on function public.handle_state(text) to anon, authenticated, service_role;
