-- Experts in Europe are paid to their bank account once a week (the global rail),
-- like everyone outside Europe, instead of through Stripe Connect. Connect costs
-- Speak Pick a monthly fee for every expert paid that month plus a fee on every
-- payout; a bank payout costs one fixed fee per weekly payout, which the expert's
-- payout carries, as it does elsewhere.
--
-- The United Kingdom stays on Connect for now: Stripe pays UK banks from a UK
-- account over Faster Payments, which this site does not ask for yet. Gibraltar
-- stays too: Stripe does not pay banks there.
--
-- Nobody had a live payout account in these countries when this was written.

-- Stripe's price per payout from a UK account: 0.50 EUR by SEPA to the euro area,
-- 2.50 GBP by local transfer elsewhere. In US cents, rounded up.
update public.payout_countries
set rail = 'global',
    fee_fixed_cents = 0,
    payout_fee_cents = case
      when code in ('AT','BE','BG','HR','CY','EE','FI','FR','DE','GR','IE','IT','LV','LT','LU','MT','NL','PT','SK','SI','ES') then 60
      else 320
    end
where code in (
  'AT','BE','BG','HR','CY','EE','FI','FR','DE','GR','IE','IT','LV','LT','LU','MT','NL','PT','SK','SI','ES',
  'CZ','DK','HU','LI','NO','PL','RO','SE','CH'
)
and rail = 'connect';
