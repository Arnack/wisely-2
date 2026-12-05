-- Messages between an expert and a client: who reads what, who may write,
-- and that nothing is open without the server's secret.
--
-- Run with supabase/tests/run.sh. The secret is a fixture.

insert into private.server_secrets (name, sha256) values
  ('billing:test', encode(sha256(convert_to('fixture-test-secret-0123456789abcdef0123', 'UTF8')), 'hex'))
on conflict (name) do update set sha256 = excluded.sha256;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'lena@fixture.invalid', now(), '{"full_name":"Lena Tutor","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'omar@fixture.invalid', now(), '{"full_name":"Omar Other","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cleo@fixture.invalid', now(), '{"full_name":"Cleo Client","role":"user"}');

create temporary table t_ids (k text primary key, v uuid, t text) on commit drop;
grant all on t_ids to anon, authenticated;

-- Two bookings for one guest (found twice by the same typed email, so one
-- client record), and two made by an account.
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  added jsonb;
begin
  added := public.session_add(secret, '00000000-0000-4000-8000-0000000000d1', null,
    'Gus Guest', 'gus@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '1 day'], 0, null, null);
  insert into t_ids values ('a', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
  added := public.session_add(secret, '00000000-0000-4000-8000-0000000000d1', null,
    'Gus Guest', 'gus@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '2 days'], 0, null, null);
  insert into t_ids values ('b', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
end $$;
reset role;

with made as (
  insert into public.appointments (user_id, expert_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status)
  select '00000000-0000-4000-8000-0000000000c1', e.id, v.k, now() + v.starts, 60, 'approved', 0, 'none'
  from public.expert_profiles e, (values ('own1', interval '3 days'), ('own2', interval '4 days')) as v(k, starts)
  where e.user_id = '00000000-0000-4000-8000-0000000000d1'
  returning id, title
)
insert into t_ids select title, id, null from made;

insert into t_ids
select 'guest', a.client_id, null from public.appointments a where a.id = (select v from t_ids where k = 'a')
union all
select 'cleo', a.client_id, null from public.appointments a where a.id = (select v from t_ids where k = 'own1');

do $$ begin
  assert (select client_id from public.appointments where id = (select v from t_ids where k = 'b')) = (select v from t_ids where k = 'guest'),
    'fixture: both guest bookings fall to one client record';
  assert (select v from t_ids where k = 'cleo') is not null and (select v from t_ids where k = 'cleo') <> (select v from t_ids where k = 'guest'),
    'fixture: the account has a client record of its own';
end $$;

-- ---- the server, as it calls: the site's ordinary key and the secret --------------
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  omar constant uuid := '00000000-0000-4000-8000-0000000000d2';
  cleo constant uuid := '00000000-0000-4000-8000-0000000000c1';
  link_a text := (select t from t_ids where k = 'a');
  link_b text := (select t from t_ids where k = 'b');
  guest uuid := (select v from t_ids where k = 'guest');
  r jsonb;
  m jsonb;
  n integer;
begin
  -- A guest writes from one booking's link.
  r := public.messages_for_client(secret, link_a, null, null);
  assert (r ->> 'can_send')::boolean and jsonb_array_length(r -> 'messages') = 0, 'a new booking: nothing yet, and it may write';
  m := public.message_send_client(secret, link_a, null, null, '  Hello, can we start ten minutes later?  ');
  assert m ->> 'sender' = 'client' and m ->> 'body' = 'Hello, can we start ten minutes later?', 'the message comes back, trimmed';
  assert (m ->> 'appointment')::uuid = (select v from t_ids where k = 'a'), 'and it is about the booking it was written from';

  -- The other booking's link does not open it, though the client record is the same.
  r := public.messages_for_client(secret, link_b, null, null);
  assert jsonb_array_length(r -> 'messages') = 0, 'another booking''s link reads nothing of it';
  r := public.messages_for_client(secret, link_a, null, null);
  assert jsonb_array_length(r -> 'messages') = 1, 'its own link reads it';

  -- The expert reads the whole conversation, and the count of what is unread.
  r := public.messages_for_expert(secret, lena, guest);
  assert jsonb_array_length(r -> 'messages') = 1 and (r ->> 'unread')::int = 1 and (r ->> 'can_send')::boolean, 'the expert reads it, unread';
  r := public.messages_for_expert(secret, lena, null);
  assert (r ->> 'unread')::int = 1 and (r -> 'by_client' ->> guest::text)::int = 1, 'and has it counted, by client';

  -- An answer without a booking named goes where the client last wrote from.
  m := public.message_send_expert(secret, lena, guest, null, 'Yes, that works.');
  assert (m ->> 'appointment')::uuid = (select v from t_ids where k = 'a'), 'an answer follows the booking the client wrote from';
  -- One about the other booking is read from that booking's link only.
  m := public.message_send_expert(secret, lena, guest, (select v from t_ids where k = 'b'), 'About Thursday: bring the book.');
  r := public.messages_for_client(secret, link_a, null, null);
  assert jsonb_array_length(r -> 'messages') = 2 and (r ->> 'unread')::int = 1, 'link A: its two, one of them new';
  r := public.messages_for_client(secret, link_b, null, null);
  assert jsonb_array_length(r -> 'messages') = 1 and (r ->> 'unread')::int = 1, 'link B: the one about it';
  r := public.messages_for_expert(secret, lena, guest);
  assert jsonb_array_length(r -> 'messages') = 3, 'the expert has all three';
  assert r -> 'messages' -> 0 ->> 'sender' = 'client' and r -> 'messages' -> 2 ->> 'body' = 'About Thursday: bring the book.', 'oldest first';

  -- Seen: each side marks only what it can read.
  n := public.messages_seen_by_client(secret, link_a, null, null);
  assert n = 1, 'link A marks its one as seen';
  r := public.messages_for_client(secret, link_b, null, null);
  assert (r ->> 'unread')::int = 1, 'and leaves link B''s unread';
  n := public.messages_seen_by_expert(secret, lena, guest);
  assert n = 1, 'the expert marks the client''s as seen';
  r := public.messages_for_expert(secret, lena, null);
  assert (r ->> 'unread')::int = 0, 'nothing unread after that';
  r := public.messages_for_expert(secret, lena, guest);
  assert (r -> 'messages' -> 1 ->> 'read')::boolean and not (r -> 'messages' -> 2 ->> 'read')::boolean, 'the expert sees which of theirs were read';

  -- Another expert: not their client.
  assert public.messages_for_expert(secret, omar, guest) is null, 'another expert reads nothing';
  assert public.messages_seen_by_expert(secret, omar, guest) = 0, 'and marks nothing';
  begin
    perform public.message_send_expert(secret, omar, guest, null, 'Hi');
    raise exception 'TEST FAILED: another expert wrote to the client';
  exception when insufficient_privilege then null;
  end;
  -- Nor may the expert pin a message to someone else's booking.
  begin
    perform public.message_send_expert(secret, lena, guest, (select v from t_ids where k = 'own1'), 'Hi');
    raise exception 'TEST FAILED: a message was pinned to another client''s booking';
  exception when insufficient_privilege then null;
  end;
  -- Someone who is no expert at all.
  assert public.messages_for_expert(secret, cleo, null) is null, 'no booking page, no inbox';

  -- What is not a message.
  begin
    perform public.message_send_client(secret, link_a, null, null, '   ');
    raise exception 'TEST FAILED: an empty message was sent';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.message_send_expert(secret, lena, guest, null, repeat('x', 2001));
    raise exception 'TEST FAILED: a message that is too long was sent';
  exception when invalid_parameter_value then null;
  end;

  -- A link that is nobody's, and an account that did not make the booking.
  assert public.messages_for_client(secret, 'f00d', null, null) is null, 'an unknown link reads nothing';
  assert public.messages_for_client(secret, null, (select v from t_ids where k = 'a'), cleo) is null, 'an account reads nothing of a booking it did not make';
  begin
    perform public.message_send_client(secret, null, (select v from t_ids where k = 'a'), cleo, 'Hi');
    raise exception 'TEST FAILED: an account wrote into a booking it did not make';
  exception when insufficient_privilege then null;
  end;

  -- Without the secret, nothing.
  begin
    perform public.messages_for_client('not-the-secret-not-the-secret-not-the', link_a, null, null);
    raise exception 'TEST FAILED: read with a wrong secret';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.message_send_expert('not-the-secret-not-the-secret-not-the', lena, guest, null, 'Hi');
    raise exception 'TEST FAILED: written with a wrong secret';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.message_nudge_claim('not-the-secret-not-the-secret-not-the', (m ->> 'id')::uuid);
    raise exception 'TEST FAILED: a nudge was claimed with a wrong secret';
  exception when insufficient_privilege then null;
  end;

  -- The table itself is closed.
  begin
    perform count(*) from public.messages;
    raise exception 'TEST FAILED: a visitor read the table';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ---- someone signed in: the whole conversation, whichever booking they open --------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  cleo constant uuid := '00000000-0000-4000-8000-0000000000c1';
  own1 uuid := (select v from t_ids where k = 'own1');
  own2 uuid := (select v from t_ids where k = 'own2');
  r jsonb;
  m jsonb;
begin
  begin
    perform count(*) from public.messages;
    raise exception 'TEST FAILED: a signed-in person read the table';
  exception when insufficient_privilege then null;
  end;

  m := public.message_send_client(secret, null, own1, cleo, 'Could you send the worksheet?');
  m := public.message_send_expert(secret, lena, (select v from t_ids where k = 'cleo'), own2, 'Sent. See you on the 9th.');
  r := public.messages_for_client(secret, null, own1, cleo);
  assert jsonb_array_length(r -> 'messages') = 2, 'an account reads the whole conversation from one booking';
  r := public.messages_for_client(secret, null, own2, cleo);
  assert jsonb_array_length(r -> 'messages') = 2 and (r ->> 'unread')::int = 1, 'and from the other';
  assert public.messages_seen_by_client(secret, null, own2, cleo) = 1, 'and marks the expert''s as seen';
  -- The guest's conversation is another client record: none of it is here.
  assert not exists (
    select 1 from jsonb_array_elements(r -> 'messages') x where x ->> 'body' like '%ten minutes%'
  ), 'nothing of another client''s conversation';
end $$;
reset role;

-- ---- bookings that may not write: never paid for, or declined ----------------------
select set_config('wisely.server_call', '1', true);
update public.appointments set status = 'pending', payment_status = 'awaiting' where id = (select v from t_ids where k = 'a');
update public.appointments set status = 'declined' where id = (select v from t_ids where k = 'b');
select set_config('wisely.server_call', '', true);

set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  r jsonb;
  which text;
begin
  foreach which in array array['a', 'b'] loop
    r := public.messages_for_client(secret, (select t from t_ids where k = which), null, null);
    assert not (r ->> 'can_send')::boolean, format('booking %s is told it cannot write', which);
    begin
      perform public.message_send_client(secret, (select t from t_ids where k = which), null, null, 'Hi');
      raise exception 'TEST FAILED: booking % wrote', which;
    exception when object_not_in_prerequisite_state then null;
    end;
  end loop;
  -- What was said before can still be read.
  r := public.messages_for_client(secret, (select t from t_ids where k = 'a'), null, null);
  assert jsonb_array_length(r -> 'messages') = 2, 'earlier messages stay readable';
end $$;
reset role;

select set_config('wisely.server_call', '1', true);
update public.appointments set status = 'approved', payment_status = 'none' where id = (select v from t_ids where k = 'a');
select set_config('wisely.server_call', '', true);

-- ---- no flood ------------------------------------------------------------------------
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  link_a text := (select t from t_ids where k = 'a');
  i integer;
begin
  -- One was sent above; nineteen more are the most in ten minutes.
  for i in 1..19 loop
    perform public.message_send_client(secret, link_a, null, null, 'again ' || i);
  end loop;
  begin
    perform public.message_send_client(secret, link_a, null, null, 'one too many');
    raise exception 'TEST FAILED: a twenty-first message in ten minutes was sent';
  exception when sqlstate 'LIM01' then null;
  end;
end $$;
reset role;

-- ---- the email nudge: one per side in half an hour, none for what was read ----------
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  guest uuid := (select v from t_ids where k = 'guest');
  link_a text := (select t from t_ids where k = 'a');
  m jsonb;
  due jsonb;
begin
  m := public.message_send_expert(secret, lena, guest, (select v from t_ids where k = 'a'), 'First of two.');
  due := public.message_nudge_claim(secret, (m ->> 'id')::uuid);
  assert due ->> 'to' = 'client' and due ->> 'client_email' = 'gus@fixture.invalid' and due ->> 'token' = link_a
    and due ->> 'expert_name' = 'Lena Tutor', 'the first message is worth an email, to the client, with the booking''s link';
  assert not (due ? 'body'), 'the email is never given the message itself';

  m := public.message_send_expert(secret, lena, guest, (select v from t_ids where k = 'a'), 'Second of two.');
  assert public.message_nudge_claim(secret, (m ->> 'id')::uuid) is null, 'a second one straight after is not';
end $$;
reset role;

do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  guest uuid := (select v from t_ids where k = 'guest');
  latest uuid;
  due jsonb;
begin
  -- The other side has its own half hour: a client's message, for the expert.
  select id into latest from public.messages where client_id = guest and sender = 'client' order by created_at desc, id desc limit 1;
  update public.messages set read_at = null where id = latest;
  due := public.message_nudge_claim(secret, latest);
  assert due ->> 'to' = 'expert' and due ->> 'expert_email' = 'lena@fixture.invalid', 'the expert''s side is told separately';
  assert public.message_nudge_claim(secret, latest) is null, 'and once';

  -- After half an hour another is due, unless the message was read meanwhile.
  update private.message_nudges set sent_at = now() - interval '31 minutes' where client_id = guest and side = 'expert';
  update public.messages set read_at = now() where id = latest;
  assert public.message_nudge_claim(secret, latest) is null, 'nothing for a message already read';
  update public.messages set read_at = null where id = latest;
  assert public.message_nudge_claim(secret, latest) ->> 'to' = 'expert', 'due again after half an hour';
end $$;

-- ---- the expert writes first; and someone with no booking at all ----------------------
set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  added jsonb;
  nina uuid;
  m jsonb;
begin
  added := public.session_add(secret, lena, null, 'Nina New', 'nina@fixture.invalid', null, null, 'Lesson', 50, array[now() + interval '5 days'], 0, null, null);
  insert into t_ids values ('n1', (added -> 'added' -> 0 ->> 'id')::uuid, added -> 'added' -> 0 ->> 'token');
end $$;
reset role;
insert into t_ids select 'nina', a.client_id, null from public.appointments a where a.id = (select v from t_ids where k = 'n1');
insert into public.clients (expert_id, name)
select e.id, 'Hand Added' from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d1';
insert into t_ids select 'hand', c.id, null from public.clients c where c.name = 'Hand Added';

set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  r jsonb;
  m jsonb;
begin
  -- No message yet, no booking named: it goes with the client's latest booking, where they will read it.
  m := public.message_send_expert(secret, lena, (select v from t_ids where k = 'nina'), null, 'Welcome! Bring a notebook.');
  assert (m ->> 'appointment')::uuid = (select v from t_ids where k = 'n1'), 'the expert''s first message goes with the latest booking';
  r := public.messages_for_client(secret, (select t from t_ids where k = 'n1'), null, null);
  assert jsonb_array_length(r -> 'messages') = 1 and (r ->> 'unread')::int = 1, 'and is read from that booking''s link';
  perform public.message_send_client(secret, (select t from t_ids where k = 'n1'), null, null, 'Will do.');

  -- Someone the expert added by hand, who has never booked: there is nowhere for them to read.
  r := public.messages_for_expert(secret, lena, (select v from t_ids where k = 'hand'));
  assert not (r ->> 'can_send')::boolean and jsonb_array_length(r -> 'messages') = 0, 'a client with no booking: told it cannot be written to';
  begin
    perform public.message_send_expert(secret, lena, (select v from t_ids where k = 'hand'), null, 'Hello');
    raise exception 'TEST FAILED: wrote to a client with no booking';
  exception when object_not_in_prerequisite_state then null;
  end;
end $$;
reset role;

-- ---- a guest booking is added to an account: what was said about it comes along --------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
do $$ begin
  perform public.booking_claim((select t from t_ids where k = 'n1'));
end $$;
reset role;

do $$
declare
  cleo_row uuid := (select v from t_ids where k = 'cleo');
begin
  assert (select client_id from public.appointments where id = (select v from t_ids where k = 'n1')) = cleo_row,
    'fixture: the claimed booking is on the account''s own client record';
  assert (select count(*) from public.messages m where m.appointment_id = (select v from t_ids where k = 'n1')) = 2
    and not exists (select 1 from public.messages m where m.appointment_id = (select v from t_ids where k = 'n1') and m.client_id <> cleo_row),
    'both messages about the booking moved with it, none was lost';
end $$;

set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  cleo constant uuid := '00000000-0000-4000-8000-0000000000c1';
  cleo_row uuid := (select v from t_ids where k = 'cleo');
  r jsonb;
begin
  r := public.messages_for_client(secret, null, (select v from t_ids where k = 'own1'), cleo);
  assert jsonb_array_length(r -> 'messages') = 4, 'the account reads its two conversations as one: four messages';
  r := public.messages_for_expert(secret, lena, cleo_row);
  assert jsonb_array_length(r -> 'messages') = 4, 'and so does the expert, on one client record';

end $$;
reset role;

-- Somebody books as a guest and types the account's email address: the booking lands on the
-- account's client record (it is found by the address), but it is not the account's, and its
-- link is not the account. Made directly here, as the booking form would leave it.
with made as (
  insert into public.appointments (user_id, expert_id, client_id, title, scheduled_at, duration_minutes, status, price_cents, payment_status, booked_email)
  select null, e.id, (select v from t_ids where k = 'cleo'), 'g3', now() + interval '6 days', 50, 'approved', 0, 'none', 'cleo@fixture.invalid'
  from public.expert_profiles e where e.user_id = '00000000-0000-4000-8000-0000000000d1'
  returning id
)
insert into t_ids select 'g3', id, repeat('a', 64) from made;
insert into private.booking_tokens (appointment_id, token) select v, t from t_ids where k = 'g3';

do $$ begin
  assert (select client_id from public.appointments where id = (select v from t_ids where k = 'g3')) = (select v from t_ids where k = 'cleo'),
    'fixture: a guest booking under the account''s address shares its client record';
  assert (select user_id from public.appointments where id = (select v from t_ids where k = 'g3')) is null, 'fixture: and belongs to no account';
end $$;

set local role anon;
do $$
declare
  secret constant text := 'fixture-test-secret-0123456789abcdef0123';
  lena constant uuid := '00000000-0000-4000-8000-0000000000d1';
  cleo constant uuid := '00000000-0000-4000-8000-0000000000c1';
  cleo_row uuid := (select v from t_ids where k = 'cleo');
  link_g3 text := (select t from t_ids where k = 'g3');
  r jsonb;
  m jsonb;
begin
  -- The link reads nothing of the account's conversation.
  r := public.messages_for_client(secret, link_g3, null, null);
  assert jsonb_array_length(r -> 'messages') = 0, 'a guest link under the same address reads none of the account''s messages';

  -- The expert writes to the client without naming a booking: it goes with the account's own
  -- booking, not with the guest one, though that was made last.
  m := public.message_send_expert(secret, lena, cleo_row, null, 'The room code for Friday is 4417.');
  assert (m ->> 'appointment')::uuid <> (select v from t_ids where k = 'g3'), 'an unnamed message does not go to a guest booking that shares the record';
  assert (m ->> 'appointment')::uuid in (select v from t_ids where k in ('own1', 'own2', 'n1')), 'it goes with one of the account''s own';
  r := public.messages_for_client(secret, link_g3, null, null);
  assert jsonb_array_length(r -> 'messages') = 0, 'so the guest link still reads nothing';

  -- What is said about the guest booking stays with its link; the account does not read it.
  perform public.message_send_client(secret, link_g3, null, null, 'Written from the guest link.');
  m := public.message_send_expert(secret, lena, cleo_row, (select v from t_ids where k = 'g3'), 'An answer about that booking.');
  r := public.messages_for_client(secret, link_g3, null, null);
  assert jsonb_array_length(r -> 'messages') = 2, 'the link reads its own two';
  r := public.messages_for_client(secret, null, (select v from t_ids where k = 'own1'), cleo);
  assert jsonb_array_length(r -> 'messages') = 5, 'the account reads its own five';
  assert not exists (select 1 from jsonb_array_elements(r -> 'messages') x where x ->> 'body' like '%guest link%' or x ->> 'body' like '%about that booking%'),
    'and nothing said about a booking it does not own';
  -- Unread for the account: the welcome that came with the claimed booking, and the room code. Not the answer about the guest booking.
  assert (r ->> 'unread')::int = 2, 'its unread count leaves the guest booking out';
  assert public.messages_seen_by_client(secret, null, (select v from t_ids where k = 'own1'), cleo) = 2, 'and marking as seen touches only its own';
  r := public.messages_for_client(secret, link_g3, null, null);
  assert (r ->> 'unread')::int = 1, 'the guest link''s unread message is still unread';
end $$;
reset role;

-- ---- the conversation goes with the client, and outlives a booking -------------------
do $$
declare
  guest uuid := (select v from t_ids where k = 'guest');
  before integer;
begin
  select count(*) into before from public.messages where client_id = guest;
  perform set_config('wisely.server_call', '1', true);
  delete from public.appointments where id = (select v from t_ids where k = 'b');
  assert (select count(*) from public.messages where client_id = guest) = before, 'removing a booking keeps what was said';
  assert not exists (select 1 from public.messages where appointment_id = (select v from t_ids where k = 'b')), 'only its tie to that booking goes';
  delete from public.appointments where client_id = guest;
  delete from public.clients where id = guest;
  assert (select count(*) from public.messages where client_id = guest) = 0, 'removed with the client';
end $$;
