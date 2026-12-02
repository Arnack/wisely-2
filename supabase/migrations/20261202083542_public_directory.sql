-- The expert directory is open to visitors who are not signed in.
--
-- A visitor can read expert profiles, the experts' names and pictures, their
-- open times still ahead and their reviews (through reviews_for_expert, which
-- gives no names). Nothing else: no email addresses, no clients, no bookings,
-- and nothing can be written without signing in.

create policy "Visitors read expert profiles"
  on public.expert_profiles for select to anon
  using (true);

grant select on table public.expert_profiles to anon;

-- Name and picture only. The grant is by column, so a visitor cannot read an
-- expert's email address whatever the request asks for.
create policy "Visitors read experts' names"
  on public.users for select to anon
  using (role = 'expert');

grant select (id, full_name, avatar_url) on table public.users to anon;

-- Times that are still open and still ahead.
create policy "Visitors read open slots"
  on public.availability_slots for select to anon
  using (not is_booked and start_time > now());

grant select on table public.availability_slots to anon;

grant execute on function public.reviews_for_expert(uuid, integer) to anon;
