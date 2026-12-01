import { redirect } from "next/navigation"
import { TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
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
  countryName,
  formatCents,
  formatCurrency,
  formatPercent,
  type FeeTerms,
  type PayoutCountry,
} from "@/lib/payouts"
import { plural } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { PageHeader } from "@/components/page-header"
import { PenTick } from "@/components/pen-marks"
import {
  AwaitPayouts,
  PayoutBankButton,
  PayoutContinue,
  PayoutDashboardButton,
  PayoutSetup,
} from "@/components/payout-actions"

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
      return { label: "Being prepared", tone: "muted", note: "Waiting for the clients' payments to clear." }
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

/** The fee as one sentence: "12.5% of the session price plus $0.50 a session". */
function feeSentence(terms: FeeTerms): string {
  const percent = `${formatPercent(terms.bps)} of the session price`
  if (terms.fixed_cents === null) return `${percent} plus a fixed amount per session that depends on your country`
  return terms.fixed_cents > 0 ? `${percent} plus ${formatCents(terms.fixed_cents)} a session` : percent
}

export default async function ExpertPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>
}) {
  const { setup } = await searchParams
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect("/login")

  const { data: profile } = await supabase.from("users").select("role").eq("id", user.id).single()
  if (profile?.role !== "expert") redirect("/")

  const { data: expert } = await supabase.from("expert_profiles").select("hourly_rate").eq("user_id", user.id).single()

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
  const noRate = !(Number(expert?.hourly_rate) > 0)

  const rules = [
    "A client's card is held when they send a request, and charged when you approve it.",
    terms
      ? `Wisely's fee is ${feeSentence(terms)}. Card fees are paid from it; you receive the rest.`
      : "Wisely keeps a fee from each session and pays the card fees from it; you receive the rest.",
    !account
      ? "Your share is sent after the session. How it reaches your bank depends on your country."
      : global
        ? `Your share is paid to your bank account at most once every ${GLOBAL_PAYOUT_EVERY_DAYS} days, for all sessions whose payment has cleared (about a week after each session).`
        : "Your share is sent within a day of the session ending, then paid to your bank by Stripe.",
    `A client can cancel free of charge up to ${FREE_CANCEL_HOURS} hours before the start. Later than that, you are still paid.`,
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Account"
        title="Payouts"
        description={
          active
            ? global
              ? "You take paid bookings. Your share is paid to your bank account."
              : "You take paid bookings. Your share is sent after each session."
            : "Set up payouts to charge for your sessions. Until then, clients book you free."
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
          Your hourly rate is not set, so sessions are still booked free. Set it on your profile.
        </p>
      )}

      <section className="panel-action max-w-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-h2">Getting paid</h2>
          {account && <Badge variant={active ? "brand" : "warning"}>{active ? "Payouts on" : "Setup not finished"}</Badge>}
        </div>

        <ul className="mt-5 space-y-2.5">
          {rules.map((line) => (
            <li key={line} className="flex items-start gap-2.5 text-sm">
              <PenTick className="mt-px" />
              {line}
            </li>
          ))}
        </ul>

        <div className="mt-7">
          {!configured ? (
            <p className="text-sm text-muted-foreground">Paid sessions are not switched on yet.</p>
          ) : !account ? (
            <PayoutSetup countries={countries} feeBps={terms?.bps ?? 1250} />
          ) : active ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              {global ? <PayoutBankButton /> : <PayoutDashboardButton />}
              <p className="text-sm text-muted-foreground">
                {country ? `Paid in ${country}. ` : ""}
                {global ? "Your bank details are kept by Stripe." : "Payouts and bank details live on Stripe."}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <PayoutContinue />
              <p className="max-w-prose text-sm text-muted-foreground">
                Stripe still needs some details from you{country ? ` (${country})` : ""}: who you are and the bank
                account to pay. It can take a few minutes to check them after you finish.
              </p>
            </div>
          )}
        </div>

        {configured && !account && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] leading-5 text-muted-foreground">
            Payouts are available in the countries on the list. Stripe handles the setup: you enter your identity and
            bank details on its pages, not here.
          </p>
        )}

        {configured && !livemode && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
            Test mode: no real money moves, and test payouts do not make your public profile paid.
          </p>
        )}
      </section>

      {terms && (
        <section className="max-w-2xl rounded-xl border bg-card p-6 sm:p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="type-h2">Your fee</h2>
            <p className="text-sm text-muted-foreground">
              Now {formatPercent(terms.bps)}
              {terms.fixed_cents ? ` + ${formatCents(terms.fixed_cents)}` : ""} a session
            </p>
          </div>

          <ul className="mt-5 space-y-3 text-sm">
            <li>
              <p className="font-medium">
                {terms.record.bps / 100} points lower with a clean record
                {terms.record.earned ? " · earned" : ""}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                After {terms.record.needed} paid sessions, with no payment disputed by a client&apos;s bank in the past
                year.{" "}
                {terms.record.disputed
                  ? "A payment was disputed in the past year."
                  : terms.record.earned
                    ? ""
                    : `You have ${plural(terms.record.sessions, "paid session")}.`}
              </p>
            </li>
            <li>
              <p className="font-medium">
                {terms.rating.bps / 100} {terms.rating.bps === 100 ? "point" : "points"} lower with a high rating
                {terms.rating.earned ? " · earned" : ""}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                With a rating of {terms.rating.min_rating} or higher from {terms.rating.min_reviews} or more clients who
                paid for their session (the latest review from each).{" "}
                {terms.rating.reviews > 0
                  ? `Yours is ${Number(terms.rating.rating).toFixed(1)} from ${plural(terms.rating.reviews, "paying client")}.`
                  : "No paying client has reviewed you yet."}
              </p>
            </li>
          </ul>

          <p className="mt-5 border-t pt-4 text-[0.8125rem] leading-5 text-muted-foreground">
            The fee on a booking is set when the client sends the request and does not change afterwards. It is never
            more than half the session price. A paid session costs at least {formatCents(terms.min_price_cents)}: a
            shorter or cheaper time can&apos;t be booked, and only sessions at that price or more count towards the
            discounts.
          </p>
        </section>
      )}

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
                      {plural(row.sessions, "session")}
                    </p>
                    {state.note && <p className="mt-1 max-w-prose text-muted-foreground">{state.note}</p>}
                  </div>
                  <Badge variant={state.tone}>{state.label}</Badge>
                </li>
              )
            })}
          </ul>
          <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
            Amounts are in the currency Wisely holds them in; your bank receives them in your own.
          </p>
        </section>
      )}
    </div>
  )
}
