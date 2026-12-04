-- Notes from a session: the expert writes them, nobody else can, and the
-- client sees them only once they are sent, by account or by the booking's link.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000e7', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nina@fixture.invalid', now(), '{"full_name":"Nina Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000e8', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'otto@fixture.invalid', now(), '{"full_name":"Otto Coach","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pia@fixture.invalid', now(), '{"full_name":"Pia Pupil","role":"user"}');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;

-- Nina adds two sessions: one for a guest, one for Pia, who has an account.
set local role anon;
do $$
declare
  added jsonb;
begin
  added := public.session_add('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000e7', null,
    'Gus Guest', 'gus@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '1 day'], 0, null, null);
  insert into t_ids (k, v, t) values ('guest', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');

  added := public.session_add('fixture-test-secret-0123456789abcdef0123', '00000000-0000-4000-8000-0000000000e7', null,
    'Pia Pupil', 'pia@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '2 days'], 0, null, null);
  insert into t_ids (k, v, t) values ('pias', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
end $$;
reset role;

-- Pia's booking is on her account.
update public.appointments set user_id = '00000000-0000-4000-8000-0000000000e9' where id = (select v from t_ids where k = 'pias');

-- ---- the expert writes a draft ------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e7","role":"authenticated"}', true);
do $$
declare
  guest constant uuid := (select v from t_ids where k = 'guest');
  pias constant uuid := (select v from t_ids where k = 'pias');
  saved jsonb;
begin
  saved := public.session_notes_save(guest, 'Good with the present perfect.', 'to return: to go back', 'Five sentences with since');
  assert saved ->> 'shared_at' is null, 'what is saved is a draft until it is sent';
  assert saved ->> 'homework' = 'Five sentences with since', 'the draft is kept';

  -- Saved again, it replaces itself.
  saved := public.session_notes_save(guest, 'Good with the present perfect. Strong vocabulary.', 'to return: to go back', 'Five sentences with since');
  assert (select count(*) from public.session_notes) = 1, 'one record for a session, and the expert reads her own';
  assert (select notes from public.session_notes where appointment_id = guest) like '%Strong vocabulary.', 'the later text is the one kept';

  perform public.session_notes_save(pias, '', '', '');
  begin
    perform public.session_notes_save(pias, '', ' ', '', true);
    raise exception 'TEST FAILED: empty notes were sent';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.session_notes_save(guest, repeat('x', 4001), '', '');
    raise exception 'TEST FAILED: notes longer than the limit were saved';
  exception when check_violation then null;
  end;

  -- The table itself is not written to, by anyone.
  begin
    update public.session_notes set shared_at = now() where appointment_id = guest;
    raise exception 'TEST FAILED: the table was written to directly';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.session_notes where appointment_id = guest;
    raise exception 'TEST FAILED: the table was deleted from directly';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---- another expert: neither reads nor writes ---------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e8","role":"authenticated"}', true);
do $$
declare
  guest constant uuid := (select v from t_ids where k = 'guest');
begin
  assert (select count(*) from public.session_notes) = 0, 'another expert sees no notes';
  begin
    perform public.session_notes_save(guest, 'Mine now', '', '', true);
    raise exception 'TEST FAILED: another expert wrote over the notes';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---- the client, before anything is sent ---------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e9","role":"authenticated"}', true);
do $$
declare
  pias constant uuid := (select v from t_ids where k = 'pias');
begin
  assert (select count(*) from public.session_notes) = 0, 'a draft is not the client''s to read';
  begin
    perform public.session_notes_save(pias, 'I did great', '', '', true);
    raise exception 'TEST FAILED: the client wrote the notes';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---- a visitor with the booking's link, before anything is sent -----------------
set local role anon;
do $$
declare
  token constant text := (select t from t_ids where k = 'guest');
begin
  assert public.session_notes_for_guest('fixture-test-secret-0123456789abcdef0123', token) is null, 'a draft is not on the booking''s page';

  begin
    perform public.session_notes_for_guest('not-the-secret', token);
    raise exception 'TEST FAILED: a wrong secret was taken';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.session_notes;
    raise exception 'TEST FAILED: a visitor read the table';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.session_notes_save((select v from t_ids where k = 'guest'), 'x', '', '', true);
    raise exception 'TEST FAILED: a visitor wrote the notes';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---- the expert sends ----------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e7","role":"authenticated"}', true);
do $$
declare
  guest constant uuid := (select v from t_ids where k = 'guest');
  pias constant uuid := (select v from t_ids where k = 'pias');
  sent jsonb;
  again jsonb;
begin
  sent := public.session_notes_save(guest, 'Good with the present perfect.', 'to return: to go back', 'Five sentences with since', true);
  assert sent ->> 'shared_at' is not null, 'sending marks when';

  sent := public.session_notes_save(pias, 'For Pia', '', 'Read chapter 2', true);
  -- A later change does not take it back, or send it a second time.
  again := public.session_notes_save(pias, 'For Pia, corrected', '', 'Read chapter 2');
  assert again ->> 'shared_at' = sent ->> 'shared_at', 'once sent, it stays sent from the same moment';
end $$;

-- ---- the client now reads her own, and only her own -----------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e9","role":"authenticated"}', true);
do $$
begin
  assert (select count(*) from public.session_notes) = 1, 'the client reads the notes sent to her, not the other client''s';
  assert (select notes from public.session_notes) = 'For Pia, corrected', 'and sees the expert''s later correction';
end $$;

-- ---- and the booking's link shows them ------------------------------------------
set local role anon;
do $$
declare
  shown jsonb := public.session_notes_for_guest('fixture-test-secret-0123456789abcdef0123', (select t from t_ids where k = 'guest'));
begin
  assert shown ->> 'homework' = 'Five sentences with since', 'the booking''s page has the notes once sent';
  assert shown ->> 'words' = 'to return: to go back', 'with the new words';
  assert public.session_notes_for_guest('fixture-test-secret-0123456789abcdef0123', 'no-such-token') is null, 'an unknown link shows nothing';
end $$;
reset role;
