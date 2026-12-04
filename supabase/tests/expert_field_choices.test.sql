-- The fields an expert can pick: the new ones are accepted, the old ones still
-- are, and anything else is refused.
--
-- Run with supabase/tests/run.sh.

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cora@fixture.invalid', now(), '{"full_name":"Cora Coach","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ivan@fixture.invalid', now(), '{"full_name":"Ivan Engineer","role":"expert"}');

-- A page made before consulting had its own name.
update public.expert_profiles set field = 'it' where user_id = '00000000-0000-4000-8000-0000000000e2';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated"}', true);

do $$
declare
  me constant uuid := '00000000-0000-4000-8000-0000000000e1';
  wanted text;
begin
  assert (select field from public.expert_profiles where user_id = me) = 'languages', 'a new page starts as language tutoring';

  foreach wanted in array array['tutoring', 'coaching', 'consulting', 'other', 'it', 'languages'] loop
    update public.expert_profiles set field = wanted where user_id = me;
    assert (select field from public.expert_profiles where user_id = me) = wanted, format('the field %s is accepted', wanted);
  end loop;

  foreach wanted in array array['mentoring', 'Coaching', ''] loop
    begin
      update public.expert_profiles set field = wanted where user_id = me;
      raise exception 'TEST FAILED: the field "%" was accepted', wanted;
    exception when check_violation then null;
    end;
  end loop;

  -- Someone else's page is not theirs to change.
  update public.expert_profiles set field = 'coaching' where user_id = '00000000-0000-4000-8000-0000000000e2';
  assert (select field from public.expert_profiles where user_id = '00000000-0000-4000-8000-0000000000e2') = 'it',
    'an older page keeps its field until its owner changes it';
end $$;

reset role;
