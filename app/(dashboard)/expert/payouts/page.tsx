import { redirect } from "next/navigation"
import { TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getStripe, stripeLivemode } from "@/lib/stripe"
import { billingConfigured } from "@/lib/billing-server"
import { bookingServer } from "@/lib/bookings-server"
import { payoutAccountFor, refreshPayoutStatus, type PayoutStatus } from "@/lib/payouts-server"
import { EXPERT_SHARE_PERCENT, FREE_CANCEL_HOURS, PAYOUT_COUNTRIES } from "@/lib/payouts"
import { Badge } from "@/components/ui/badge"
import { PageHeader } from "@/components/page-header"
import { PenTick } from "@/components/pen-marks"
import { AwaitPayouts, PayoutContinue, PayoutDashboardButton, PayoutSetup } from "@/components/payout-actions"

export const metadata = { title: "Payouts" }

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

  const active = status?.active ?? false
  const country = account ? PAYOUT_COUNTRIES.find((c) => c.code.toLowerCase() === account.country)?.name : null
  const noRate = !(Number(expert?.hourly_rate) > 0)

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Account"
        title="Payouts"
        description={
          active
            ? "You take paid bookings. Your share is sent after each session."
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
          {[
            "A client's card is held when they send a request, and charged when you approve it.",
            `You receive ${EXPERT_SHARE_PERCENT}% of the session price. Wisely keeps the rest and pays the card fees from it.`,
            "Your share is sent within a day of the session ending, then paid to your bank by Stripe.",
            `A client can cancel free of charge up to ${FREE_CANCEL_HOURS} hours before the start. Later than that, you are still paid.`,
          ].map((line) => (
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
            <PayoutSetup />
          ) : active ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <PayoutDashboardButton />
              <p className="text-sm text-muted-foreground">
                {country ? `Paid in ${country}. ` : ""}Payouts and bank details live on Stripe.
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
            Payouts are available to experts in the EU, the UK, Switzerland, Norway, Liechtenstein and Gibraltar. Stripe
            handles the setup: you enter your
            identity and bank details on its pages, not here.
          </p>
        )}

        {configured && !livemode && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
            Test mode: no real money moves, and test payouts do not make your public profile paid.
          </p>
        )}
      </section>
    </div>
  )
}
