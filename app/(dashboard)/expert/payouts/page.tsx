import { redirect } from "next/navigation"
import { Check, ChevronDown, TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { getStripe, stripeLivemode } from "@/lib/stripe"
import { billingConfigured } from "@/lib/billing-server"
import { bookingServer } from "@/lib/bookings-server"
import {
  feeTerms,
  payoutAccountFor,
  payoutCountries,
  refreshPayoutStatus,
  type PayoutStatus,
} from "@/lib/payouts-server"
import {
  FREE_CANCEL_HOURS,
  GLOBAL_PAYOUT_EVERY_DAYS,
  SERVICE_FEE_CENTS,
  countryName,
  formatCents,
  formatCurrency,
  formatPercent,
  type FeeTerms,
  type PayoutCountry,
} from "@/lib/payouts"
import { plural } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { PenTick } from "@/components/pen-marks"
import {
  AwaitPayouts,
  PayoutBankButton,
  PayoutContinue,
  PayoutDashboardButton,
  PayoutSetup,
} from "@/components/payout-actions"
import { BRAND } from "@/lib/brand"
import { fieldWords } from "@/lib/expert-field"

export const metadata = { title: "Payouts" }

interface PayoutRow {
  id: string
  amount_cents: number
  currency: string
  sessions: number
  status: "open" | "sent" | "paid" | "held"
  failure: string | null
  created_at: string
}

/** Where a payout to the expert's bank stands, in words for the expert. */
function payoutState(row: PayoutRow): { label: string; tone: "brand" | "warning" | "muted"; note?: string } {
  if (row.status === "paid") return { label: "Paid", tone: "brand" }
  if (row.status === "sent") return { label: "On its way", tone: "muted" }
  if (row.status === "held") {
    return { label: "Being checked", tone: "warning", note: "We are looking at this payout. You don't need to do anything." }
  }
  switch (row.failure) {
    case null:
    case "waiting_for_funds":
      return { label: "Being prepared", tone: "muted", note: "Waiting for the card payments to clear." }
    case "no_bank_account":
      return { label: "Needs a bank account", tone: "warning", note: "Add a bank account on Stripe and it will be sent." }
    case "needs_review":
    case "mismatch":
    case "canceled":
      return { label: "Being checked", tone: "warning", note: "We are looking at this payout. You don't need to do anything." }
    default:
      return {
        label: "Not accepted by your bank",
        tone: "warning",
        note: "Check your bank details. It is sent again once they change.",
      }
  }
}

export default async function ExpertPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>
}) {
  const { setup } = await searchParams
  const supabase = await createClient()
  const user = await getViewer()
  if (!user) redirect("/login")

  const { data: profile } = await supabase.from("users").select("role").eq("id", user.id).single()
  if (profile?.role !== "expert") redirect("/")

  const { data: expert } = await supabase.from("expert_profiles").select("id, field").eq("user_id", user.id).single()
  const words = fieldWords(expert?.field)

  const stripe = getStripe()
  const server = bookingServer()
  const configured = Boolean(stripe && server && billingConfigured())
  const livemode = stripeLivemode()

  const account = configured ? await payoutAccountFor(supabase, user.id) : null

  // Ask Stripe how the account stands each time the page opens; this is also
  // what the expert sees right after coming back from Stripe's pages.
  let status: PayoutStatus | null = null
  let unreachable = false
  if (account && stripe && server) {
    try {
      status = await refreshPayoutStatus(stripe, server, account.stripe_account_id)
    } catch (error) {
      console.error("[payouts] could not read the account", error)
      unreachable = true
      status = { active: account.transfers_active, needsDetails: !account.transfers_active }
    }
  }

  let terms: FeeTerms | null = null
  let countries: PayoutCountry[] = []
  let history: PayoutRow[] = []
  if (configured && server) {
    try {
      terms = await feeTerms(server, user.id)
      if (!account) countries = await payoutCountries(supabase)
      if (account?.rail === "global") {
        // Row level security returns only the expert's own payouts.
        const { data } = await supabase
          .from("payout_batches")
          .select("id, amount_cents, currency, sessions, status, failure, created_at")
          .eq("livemode", livemode)
          .order("created_at", { ascending: false })
          .limit(12)
        history = (data ?? []) as PayoutRow[]
      }
    } catch (error) {
      console.error("[payouts] could not read the fee terms", error)
    }
  }

  const active = status?.active ?? false
  const global = account?.rail === "global"
  const country = account ? countryName(account.country) : null
  // Payouts are on, yet nothing on offer is paid by card: say so, or the expert wonders why nothing arrives.
  const { count: cardPriced } = await supabase
    .from("services")
    .select("id", { count: "exact", head: true })
    .eq("expert_id", expert?.id ?? "")
    .eq("is_active", true)
    .eq("pay_online", true)
    .gt("price_cents", 0)
  const noRate = (cardPriced ?? 0) === 0

  // What is waiting to be paid out: the expert's share of sessions charged by
  // card and not yet sent. The sweep sends a session an hour after it has
  // ended, so one still to come is shown apart from the next payout.
  let waiting = { cents: 0, sessions: 0, laterCents: 0, laterSessions: 0 }
  let bankCostCents: number | null = null
  if (active && expert) {
    const now = Date.now()
    const [{ data: due }, { data: place }] = await Promise.all([
      supabase
        .from("appointments")
        .select("expert_cents, scheduled_at, duration_minutes, risk_event")
        .eq("expert_id", expert.id)
        .eq("payment_livemode", livemode)
        .eq("payment_status", "captured")
        .eq("payout_status", "due")
        .in("status", ["approved", "completed", "cancelled"]),
      account ? supabase.from("payout_countries").select("payout_fee_cents").eq("code", account.country).maybeSingle() : Promise.resolve({ data: null }),
    ])
    for (const row of (due ?? []) as { expert_cents: number | null; scheduled_at: string; duration_minutes: number; risk_event: string | null }[]) {
      // A payment that is contested or was refunded is not paid out.
      if (row.risk_event) continue
      const over = new Date(row.scheduled_at).getTime() + (row.duration_minutes + 60) * 60_000 < now
      if (over) {
        waiting.cents += row.expert_cents ?? 0
        waiting.sessions += 1
      } else {
        waiting.laterCents += row.expert_cents ?? 0
        waiting.laterSessions += 1
      }
    }
    const fee = (place as { payout_fee_cents?: number | null } | null)?.payout_fee_cents
    bankCostCents = global && typeof fee === "number" && fee > 0 ? fee : null
  }
  // On the weekly rail the next payout is not before a week after the last one.
  const lastPayoutAt = global && history[0] ? new Date(history[0].created_at).getTime() : null
  const notBefore = lastPayoutAt && lastPayoutAt + GLOBAL_PAYOUT_EVERY_DAYS * 86_400_000 > Date.now() ? new Date(lastPayoutAt + GLOBAL_PAYOUT_EVERY_DAYS * 86_400_000) : null

  // The fine print, kept out of the way in a block the expert can open.
  const rules = [
    `A ${words.client}'s card is charged when their booking is confirmed: at once, or when you approve the request, as you set in your hours. Until then it is only held.`,
    !account
      ? `Your share is sent after the ${words.meeting}. How it reaches your bank depends on your country.`
      : global
        ? `Your share is paid to your bank account at most once every ${GLOBAL_PAYOUT_EVERY_DAYS} days, for all ${words.meeting}s whose payment has cleared (about a week after each ${words.meeting}). Stripe's cost for the payout${terms?.payout_fee_cents ? `, about ${formatCents(terms.payout_fee_cents)},` : ""} is taken from it once, and a payout waits until that cost is no more than a quarter of it.`
        : `Your share is sent within a day of the ${words.meeting} ending, then paid to your bank by Stripe.`,
    `A ${words.client} can cancel up to ${FREE_CANCEL_HOURS} hours before the start and gets the price back; the service fee stays. Later than that, you are still paid. If you cancel, they get everything back.`,
    `A ${words.meeting} you set to be paid directly is not charged here and carries no fee.`,
    `The fee on a booking is set when the ${words.client} sends the request and does not change afterwards.`,
    ...(terms
      ? [
          `A paid ${words.meeting} costs at least ${formatCents(terms.min_price_cents)}, and only ${words.meeting}s at that price or more count towards a lower fee.`,
        ]
      : []),
    `Card fees are not taken from your share. The ${words.client} pays a ${formatCents(terms?.service_fee_cents ?? SERVICE_FEE_CENTS)} service fee on top of your price, shown before they book.`,
    ...(account ? [] : ["Stripe handles the setup: you enter your identity and bank details on its pages, not here."]),
  ]

  // The fee in a few characters: "12.5%" (older terms also had a fixed part: "12.5% + $0.62").
  const feeFigure = terms
    ? `${formatPercent(terms.bps)}${terms.fixed_cents ? ` + ${formatCents(terms.fixed_cents)}` : ""}`
    : null

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader
        kicker="Account"
        title="Payouts"
        description={
          active
            ? global
              ? "You take paid bookings. Your share is paid to your bank account."
              : `You take paid bookings. Your share is sent after each ${words.meeting}.`
            : `Set up payouts to charge for your ${words.meeting}s. Until then, ${words.client}s book you free.`
        }
      />

      {setup === "returned" && account && !active && !unreachable && <AwaitPayouts />}

      {unreachable && (
        <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          We couldn&apos;t reach Stripe just now, so this may be out of date. Reload in a moment.
        </p>
      )}

      {active && noRate && (
        <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          Nothing you offer is paid by card yet, so nothing is charged here.{" "}
          <a href="/#offer" className="font-medium underline underline-offset-4">
            Set a price by card
          </a>
        </p>
      )}

      {/* What is on its way: the first thing an expert with payouts on wants to know */}
      {active && (
        <section aria-labelledby="next-payout" className="max-w-2xl rounded-xl border bg-card p-6 sm:p-8">
          <h2 id="next-payout" className="type-overline">
            Next payout
          </h2>
          <p className="mt-1.5 font-heading text-[2.25rem] leading-none tabular-nums">{formatCents(waiting.cents)}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {waiting.sessions > 0
              ? `Your share of ${plural(waiting.sessions, words.meeting)}${bankCostCents ? `, less about ${formatCents(bankCostCents)} that the bank transfer costs` : ""}.`
              : `Nothing is waiting to be sent. Your share of a ${words.meeting} paid by card shows here once it is over.`}
          </p>
          {waiting.laterSessions > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {formatCents(waiting.laterCents)} more is paid for {plural(waiting.laterSessions, words.meeting)} still to come, and joins once {waiting.laterSessions === 1 ? "it is" : "they are"} over.
            </p>
          )}
          {waiting.sessions > 0 && (
            <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
              {global
                ? `Sent to your bank${country ? ` in ${country}` : ""} once the card payments have cleared, about a week after each ${words.meeting}, and at most once every ${GLOBAL_PAYOUT_EVERY_DAYS} days.${
                    notBefore ? ` Not before ${notBefore.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}.` : ""
                  }`
                : `Sent within a day of each ${words.meeting} ending, then paid to your bank by Stripe.`}
            </p>
          )}
        </section>
      )}

      <section className="panel-action max-w-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-h2">Getting paid</h2>
          {account && <Badge variant={active ? "brand" : "warning"}>{active ? "Payouts on" : "Setup not finished"}</Badge>}
        </div>

        {/* The three facts that matter, as figures */}
        {account && feeFigure && (
          <dl className="mt-5 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="type-overline">{BRAND.name}&apos;s fee</dt>
              <dd className="type-figure mt-1.5">{feeFigure}</dd>
              <dd className="text-[0.8125rem] leading-5 text-muted-foreground">of each {words.meeting}</dd>
            </div>
            <div>
              <dt className="type-overline">Paid</dt>
              <dd className="mt-1.5 font-medium">{global ? "Once a week" : `After each ${words.meeting}`}</dd>
              <dd className="text-[0.8125rem] leading-5 text-muted-foreground">
                {global ? "to your bank account" : "through Stripe"}
              </dd>
            </div>
            <div>
              <dt className="type-overline">Country</dt>
              <dd className="mt-1.5 font-medium">{country}</dd>
            </div>
          </dl>
        )}

        <div className="mt-6">
          {!configured ? (
            <p className="text-sm text-muted-foreground">Paid {words.meeting}s are not switched on yet.</p>
          ) : !account ? (
            <PayoutSetup countries={countries} feeBps={terms?.bps ?? 1250} meeting={words.meeting} />
          ) : active ? (
            global ? (
              <PayoutBankButton />
            ) : (
              <PayoutDashboardButton />
            )
          ) : (
            <div className="space-y-3">
              <PayoutContinue />
              <p className="max-w-prose text-sm text-muted-foreground">
                Stripe still needs who you are and the bank account to pay. Checking them can take a few minutes.
              </p>
            </div>
          )}
        </div>

        {configured && !livemode && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
            Test mode: no real money moves, and test payouts do not make your public profile paid.
          </p>
        )}
      </section>

      {/* What lowers the fee: two rows, each with where the expert stands */}
      {terms && (
        <section className="max-w-2xl" aria-labelledby="lower-fee">
          <h2 id="lower-fee" className="type-h3 mb-3">
            Lower your fee
          </h2>
          <ul className="row-list">
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 p-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{terms.record.bps / 100} points off for a clean record</p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {terms.record.needed} paid sessions and no disputed payment in the past year
                </p>
              </div>
              {terms.record.earned ? (
                <Badge variant="brand">
                  <Check aria-hidden />
                  Earned
                </Badge>
              ) : (
                <p className="tabular-nums text-muted-foreground">
                  {terms.record.disputed
                    ? "A payment was disputed"
                    : `${Math.min(terms.record.sessions, terms.record.needed)} of ${terms.record.needed}`}
                </p>
              )}
            </li>
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 p-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">
                  {terms.rating.bps / 100} {terms.rating.bps === 100 ? "point" : "points"} off for a high rating
                </p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {terms.rating.min_rating} or higher from {terms.rating.min_reviews} paying clients
                </p>
              </div>
              {terms.rating.earned ? (
                <Badge variant="brand">
                  <Check aria-hidden />
                  Earned
                </Badge>
              ) : (
                <p className="tabular-nums text-muted-foreground">
                  {terms.rating.reviews > 0
                    ? `${Number(terms.rating.rating).toFixed(1)} from ${Math.min(terms.rating.reviews, terms.rating.min_reviews)} of ${terms.rating.min_reviews}`
                    : `0 of ${terms.rating.min_reviews}`}
                </p>
              )}
            </li>
          </ul>
        </section>
      )}

      <details className="group max-w-2xl rounded-xl border bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl p-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          How payouts work
          <ChevronDown className="size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden />
        </summary>
        <ul className="space-y-2.5 border-t p-4">
          {rules.map((line) => (
            <li key={line} className="flex items-start gap-2.5 text-sm">
              <PenTick className="mt-px" />
              {line}
            </li>
          ))}
        </ul>
      </details>

      {global && history.length > 0 && (
        <section className="max-w-2xl rounded-xl border bg-card p-6 sm:p-8">
          <h2 className="type-h2">Payouts to your bank</h2>
          <ul className="mt-4 divide-y">
            {history.map((row) => {
              const state = payoutState(row)
              return (
                <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <div>
                    <p className="font-medium tabular-nums">{formatCurrency(row.amount_cents, row.currency)}</p>
                    <p className="text-muted-foreground">
                      {new Date(row.created_at).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
                      {" · "}
                      {plural(row.sessions, words.meeting)}
                    </p>
                    {state.note && <p className="mt-1 max-w-prose text-muted-foreground">{state.note}</p>}
                  </div>
                  <Badge variant={state.tone}>{state.label}</Badge>
                </li>
              )
            })}
          </ul>
          <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
            Amounts are in the currency {BRAND.name} holds them in; your bank receives them in your own.
          </p>
        </section>
      )}
    </div>
  )
}
