-- "Is this link free?", as the sign-up page and the first-run setup ask it:
-- free, taken, or not a link the site allows. What it calls free can be saved.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hana@fixture.invalid', now(), '{"full_name":"Hana Handle","role":"expert"}');

-- A visitor, before any account.
set local role anon;
do $$
begin
  assert public.handle_state('hana-handle') = 'taken', 'a link someone has is taken';
  assert public.handle_state('someone-new') = 'free', 'a link nobody has is free';
  assert public.handle_state('tutor') = 'invalid', 'a word the site keeps is not offered';
  assert public.handle_state('pricing') = 'invalid', 'a path of the site is not offered';
  assert public.handle_state('ab') = 'invalid', 'two letters are too few';
  assert public.handle_state('Anna') = 'invalid', 'capitals are not a link';
  assert public.handle_state('a--b') = 'invalid', 'two hyphens in a row are not a link';
  assert public.handle_state('anna-') = 'invalid', 'a link does not end with a hyphen';
  assert public.handle_state('') = 'invalid', 'nothing is not a link';
  assert public.handle_state(null) = 'invalid', 'no answer for no question';

  -- The rule itself stays out of a visitor's reach.
  begin
    perform private.valid_handle('someone-new');
    raise exception 'TEST FAILED: a visitor ran the private rule';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- The owner of a page: the same answers, and a free link can be saved.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
do $$
begin
  assert public.handle_state('hana-handle') = 'taken', 'their own link is taken too; the page knows it is theirs';
  assert public.handle_state('hana-teaches') = 'free', 'a new link is free';

  update public.expert_profiles set handle = 'hana-teaches' where user_id = '00000000-0000-4000-8000-0000000000d1';
  assert public.handle_state('hana-teaches') = 'taken', 'once saved, it is taken';
  assert public.handle_state('hana-handle') = 'free', 'and the old one is free again';

  begin
    update public.expert_profiles set handle = 'pricing' where user_id = '00000000-0000-4000-8000-0000000000d1';
    raise exception 'TEST FAILED: a link the check calls invalid was saved';
  exception when check_violation then null;
  end;
end $$;
reset role;
