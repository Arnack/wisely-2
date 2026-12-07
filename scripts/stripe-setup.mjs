#!/usr/bin/env node
// Creates what the Pro plans need in Stripe, once per Stripe environment
// (each sandbox, and live mode). Safe to run again: it skips what exists.
//
//   node --env-file=.env.local scripts/stripe-setup.mjs
//
// It reads STRIPE_SECRET_KEY and prints ids only, never the key.
// With a live key it stops unless you pass --live: live products are real.

import Stripe from "stripe"

const key = process.env.STRIPE_SECRET_KEY
if (!key) {
  console.error("STRIPE_SECRET_KEY is not set.")
  process.exit(1)
}

const stripe = new Stripe(key)
const live = /^(sk|rk)_live_/.test(key)
if (live && !process.argv.includes("--live")) {
  console.error("This is a LIVE key. Nothing was created. Run again with --live if you mean it.")
  process.exit(1)
}
const SITE = process.env.WISELY_SITE_URL || "https://www.speakpick.com"

// Keep in step with lib/billing.ts.
const PLANS = [
  {
    lookupKey: "wisely_expert_pro_monthly",
    name: "Speak Pick Expert Pro",
    description: "For experts: a Pro badge and a place ahead of free profiles.",
  },
  {
    lookupKey: "wisely_client_pro_monthly",
    name: "Speak Pick Client Pro",
    description: "For clients: booking requests marked Pro and shown to experts first.",
  },
]

// What a Pro renewal shows on the card statement, after the account's own prefix.
// Keep in step with STATEMENT_SUFFIX in lib/bookings-server.ts.
const STATEMENT = "SPEAKPICK"

console.log(`Stripe mode: ${live ? "LIVE" : "test"}`)

for (const plan of PLANS) {
  const existing = await stripe.prices.list({ lookup_keys: [plan.lookupKey], active: true, limit: 1 })
  if (existing.data[0]) {
    console.log(`= ${plan.name}: price ${existing.data[0].id} already exists`)
    const productId = typeof existing.data[0].product === "string" ? existing.data[0].product : existing.data[0].product.id
    const product = await stripe.products.retrieve(productId)
    if (product.statement_descriptor !== STATEMENT) {
      await stripe.products.update(productId, { statement_descriptor: STATEMENT })
      console.log(`  ${plan.name}: card statement now shows ${STATEMENT} (was ${product.statement_descriptor ?? "the account's own"})`)
    }
    continue
  }

  // One Product per plan, so Checkout and invoices show the right name.
  const product = await stripe.products.create({
    name: plan.name,
    description: plan.description,
    statement_descriptor: STATEMENT,
  })
  const price = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: 900,
    recurring: { interval: "month" },
    lookup_key: plan.lookupKey,
  })
  console.log(`+ ${plan.name}: product ${product.id}, price ${price.id}`)
}

// Wisely gets its own customer portal configuration, marked in metadata, so it
// does not borrow the wording and links of another product on the same account.
let wiselyPortal = null
for await (const configuration of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
  if (configuration.metadata?.app === "wisely") {
    wiselyPortal = configuration
    break
  }
}

if (wiselyPortal) {
  console.log(`= customer portal: configuration ${wiselyPortal.id} already exists`)
} else {
  const portal = await stripe.billingPortal.configurations.create({
    metadata: { app: "wisely" },
    business_profile: {
      headline: "Manage your Speak Pick Pro plan",
      privacy_policy_url: `${SITE}/privacy`,
      terms_of_service_url: `${SITE}/terms`,
    },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  })
  console.log(`+ customer portal: configuration ${portal.id}`)
}

console.log("Done.")
