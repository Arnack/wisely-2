-- Experts in the United Kingdom are paid to their bank account once a week too,
-- over Faster Payments, instead of through Stripe Connect. Only Gibraltar is
-- left on Connect: Stripe does not pay banks there.
--
-- Stripe charges 0.50 GBP for a Faster Payments payout; in US cents, rounded up.
-- Nobody had a live payout account in the UK when this was written.
update public.payout_countries
set rail = 'global', fee_fixed_cents = 0, payout_fee_cents = 65
where code = 'GB' and rail = 'connect';
