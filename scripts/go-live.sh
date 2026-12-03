#!/usr/bin/env bash
# Switch Speak Pick's production on Vercel to live Stripe payments.
#
# Run it yourself, from the repo root:  bash scripts/go-live.sh
# It asks for the live Stripe secret key and the Supabase service role key
# (typed, not shown), makes the server secrets, creates the live Pro products and
# the two webhooks in Stripe, and stores everything in Vercel (Production).
# No secret is printed. At the end it prints the SHA-256 of the billing secret:
# that hash (not the secret) goes into the database so it knows the live mode.
#
# Before running: in the Stripe dashboard (live), Connect is enabled.
# It does not deploy. Safe to stop at any prompt; it refuses to run twice
# against webhooks that already exist.
set -euo pipefail

SITE="https://www.speakpick.com"
HOOK="$SITE/api/stripe/webhook"
SCOPE="--scope=grigoriyoutlookcoms-projects"
API_VERSION="2026-11-18.endive"

cd "$(dirname "$0")/.."
command -v vercel >/dev/null || { echo "vercel CLI not found"; exit 1; }
command -v python3 >/dev/null || { echo "python3 not found"; exit 1; }

read -rsp "Live Stripe secret key (sk_live_ or rk_live_): " STRIPE_KEY; echo
[[ "$STRIPE_KEY" =~ ^(sk|rk)_live_ ]] || { echo "That is not a live key. Nothing done."; exit 1; }
read -rsp "Supabase service role key (wisely2 project): " SERVICE_ROLE; echo
[[ ${#SERVICE_ROLE} -gt 40 ]] || { echo "That does not look like a service role key. Nothing done."; exit 1; }

stripe_get() { curl -sS -u "$STRIPE_KEY:" "https://api.stripe.com$1"; }

# Refuse if a live webhook to this address exists: its secret cannot be read back.
existing=$(stripe_get "/v1/webhook_endpoints?limit=100" | python3 -c "
import sys, json
d = json.load(sys.stdin)
if 'error' in d: print('ERR ' + d['error'].get('message', '')); sys.exit()
print(sum(1 for w in d['data'] if w['url'] == '$HOOK'))")
[[ "$existing" == ERR* ]] && { echo "Stripe refused the key: ${existing#ERR }"; exit 1; }
[[ "$existing" == "0" ]] || { echo "A live webhook to $HOOK already exists. Delete it in Stripe first, or set the secrets by hand. Nothing done."; exit 1; }

echo "1/4 Live Pro products and prices"
STRIPE_SECRET_KEY="$STRIPE_KEY" WISELY_SITE_URL="$SITE" node scripts/stripe-setup.mjs --live

echo "2/4 Webhook for payments and plans (snapshot)"
SNAPSHOT_SECRET=$(curl -sS -u "$STRIPE_KEY:" https://api.stripe.com/v1/webhook_endpoints \
  -H "Stripe-Version: $API_VERSION" \
  --data-urlencode "url=$HOOK" \
  -d "api_version=$API_VERSION" \
  -d "description=Speak Pick: payments, plans, refunds, disputes" \
  -d "enabled_events[]=checkout.session.completed" \
  -d "enabled_events[]=checkout.session.async_payment_succeeded" \
  -d "enabled_events[]=checkout.session.expired" \
  -d "enabled_events[]=customer.subscription.created" \
  -d "enabled_events[]=customer.subscription.updated" \
  -d "enabled_events[]=customer.subscription.deleted" \
  -d "enabled_events[]=customer.subscription.paused" \
  -d "enabled_events[]=customer.subscription.resumed" \
  -d "enabled_events[]=invoice.paid" \
  -d "enabled_events[]=invoice.payment_failed" \
  -d "enabled_events[]=charge.refunded" \
  -d "enabled_events[]=charge.dispute.created" \
  -d "enabled_events[]=radar.early_fraud_warning.created" \
  | python3 -c "
import sys, json
d = json.load(sys.stdin)
if 'secret' not in d: sys.exit('Stripe: ' + d.get('error', {}).get('message', 'no secret returned'))
sys.stderr.write('   created ' + d['id'] + '\n'); print(d['secret'])")

echo "3/4 Webhook for expert payout accounts (thin)"
THIN_SECRET=$(curl -sS https://api.stripe.com/v2/core/event_destinations \
  -H "Authorization: Bearer $STRIPE_KEY" \
  -H "Stripe-Version: $API_VERSION" \
  -H "Content-Type: application/json" \
  -d "{
    \"name\": \"Speak Pick expert accounts\",
    \"type\": \"webhook_endpoint\",
    \"event_payload\": \"thin\",
    \"enabled_events\": [
      \"v2.core.account[requirements].updated\",
      \"v2.core.account[configuration.recipient].capability_status_updated\",
      \"v2.core.account.closed\"
    ],
    \"webhook_endpoint\": { \"url\": \"$HOOK\" },
    \"include\": [\"webhook_endpoint.signing_secret\"]
  }" \
  | python3 -c "
import sys, json
d = json.load(sys.stdin)
s = (d.get('webhook_endpoint') or {}).get('signing_secret')
if not s: sys.exit('Stripe: ' + str(d.get('error', {}).get('message', 'no signing secret returned')))
sys.stderr.write('   created ' + d['id'] + '\n'); print(s)")

echo "4/4 Secrets into Vercel (Production)"
BILLING_SECRET=$(openssl rand -hex 32)
CRON=$(openssl rand -hex 32)
put() {
  vercel env rm "$1" production -y $SCOPE >/dev/null 2>&1 || true
  printf %s "$2" | vercel env add "$1" production $SCOPE >/dev/null
  echo "   $1 set"
}
put STRIPE_SECRET_KEY "$STRIPE_KEY"
put STRIPE_WEBHOOK_SECRET "$SNAPSHOT_SECRET"
put STRIPE_THIN_WEBHOOK_SECRET "$THIN_SECRET"
put SUPABASE_SERVICE_ROLE_KEY "$SERVICE_ROLE"
put BILLING_SERVER_SECRET "$BILLING_SECRET"
put CRON_SECRET "$CRON"
put WISELY_SITE_URL "$SITE"

echo
echo "Done. Send Claude this hash (it is not the secret):"
printf %s "$BILLING_SECRET" | shasum -a 256 | cut -d' ' -f1
