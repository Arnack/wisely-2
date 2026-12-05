-- Profile pictures: each person writes and removes only inside their own folder.
--
-- Run with supabase/tests/run.sh. Storage itself is a stand-in here (see
-- prelude.sql); what is tried is the policies.

insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a1@fixture.invalid', '{"full_name":"Ana One","role":"expert"}'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a2@fixture.invalid', '{"full_name":"Ben Two","role":"user"}');

do $$ begin
  assert (select public and file_size_limit <= 1048576 and allowed_mime_types @> array['image/webp', 'image/jpeg']
          from storage.buckets where id = 'avatars'), 'the bucket is public, small and takes pictures only';
end $$;

-- ---- Ana ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
declare
  n integer;
begin
  insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/one.webp');
  insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/two.webp');

  -- Not into someone else's folder, not at the top, not into another bucket.
  begin
    insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a2/mine-now.webp');
    raise exception 'TEST FAILED: wrote into another person''s folder';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('avatars', 'loose.webp');
    raise exception 'TEST FAILED: wrote outside any folder';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('other', '00000000-0000-4000-8000-0000000000a1/x.webp');
    raise exception 'TEST FAILED: wrote into another bucket';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;

  select count(*) into n from storage.objects;
  assert n = 2, 'she sees her own two pictures';
end $$;

-- ---- Ben ----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
do $$
declare
  n integer;
begin
  select count(*) into n from storage.objects;
  assert n = 0, 'he cannot list hers';
  delete from storage.objects where name like '00000000-0000-4000-8000-0000000000a1/%';
  get diagnostics n = row_count;
  assert n = 0, 'nor remove them';
  update storage.objects set name = '00000000-0000-4000-8000-0000000000a2/taken.webp';
  get diagnostics n = row_count;
  assert n = 0, 'nor move them';
end $$;

-- ---- a visitor ----------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare
  n integer;
begin
  select count(*) into n from storage.objects;
  assert n = 0, 'a visitor lists nothing (a picture is seen by its public address)';
  begin
    insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/anon.webp');
    raise exception 'TEST FAILED: a visitor uploaded a picture';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---- Ana removes one of hers ----------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
do $$
declare
  n integer;
begin
  delete from storage.objects where name = '00000000-0000-4000-8000-0000000000a1/one.webp';
  get diagnostics n = row_count;
  assert n = 1, 'she removes her own';
end $$;
reset role;
