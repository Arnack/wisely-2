-- A request the client never paid for never reached the expert, so the expert
-- should not see it afterwards either. Until now an abandoned checkout turned
-- up in the expert's list as a cancelled booking once it was given up.
--
-- A paid booking carries its payment id from the moment the card is held, so
-- "has a payment id" is exactly "the expert was shown it". Free bookings have
-- no payment at all and are always visible.

drop policy "Read own bookings" on public.appointments;

create policy "Read own bookings"
  on public.appointments for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      (payment_status = 'none' or stripe_payment_intent_id is not null)
      and expert_id in (select e.id from public.expert_profiles e where e.user_id = (select auth.uid()))
    )
  );
