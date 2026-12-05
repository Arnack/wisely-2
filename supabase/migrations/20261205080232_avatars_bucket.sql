-- Profile pictures a person uploads themselves.
--
-- A public bucket: a picture is shown to anyone who sees the person's page, by
-- its address. Each person writes only inside a folder named by their own id,
-- and the pictures are made small in the browser before they are sent (the
-- size and type limits here are the backstop).
--
-- Nothing here lets anyone list or read through the API what is in the bucket
-- except their own folder; the public address of a picture is how it is seen.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "Add own profile pictures"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Needed to replace or remove one's own: the storage service reads the row first.
create policy "See own profile pictures"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Remove own profile pictures"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
