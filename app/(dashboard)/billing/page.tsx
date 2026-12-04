import { redirect } from "next/navigation"
import { TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { stripeLivemode } from "@/lib/stripe"
import { billingConfigured } from "@/lib/billing-server"
import { PLANS, PRO_PRICE_USD, isEntitled, planForRole } from "@/lib/billing"
import { formatMoney } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { PageHeader } from "@/components/page-header"
import { PenTick } from "@/components/pen-marks"
import { LocalTime } from "@/components/local-time"
import { AwaitPlan, ManageButton, UpgradeButton } from "@/components/billing-actions"
import { CreatePageButton } from "@/components/create-page-button"

export const metadata = { title: "Plan and billing" }

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect("/login")

  const { data: profile } = await supabase.from("users").select("role").eq("id", user.id).single()
  const plan = planForRole(profile?.role)
  const details = PLANS[plan]
  // Pro is for people who take bookings. Someone without a booking page has nothing to buy here.
  const offered = plan === "expert_pro"

  const configured = billingConfigured()
  const livemode = stripeLivemode()

  const { data: rows } = await supabase
    .from("subscriptions")
    .select("status, cancel_at_period_end, current_period_end")
    .eq("plan", plan)
    .eq("livemode", livemode)
    .order("created_at", { ascending: false })

  const subscription = rows?.find((row) => isEntitled(row.status)) ?? null
  const { checkout } = await searchParams
  const price = `${formatMoney(PRO_PRICE_USD)} / month`

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Account"
        title="Plan and billing"
        description={
          subscription
            ? `You are on ${details.name}.`
            : offered
              ? `You are on the free plan. ${details.name} is ${price}.`
              : "Booking a lesson or a session costs nothing beyond its price. Plans are for people who take bookings."
        }
      />

      {checkout === "success" && !subscription && <AwaitPlan />}

      {subscription?.status === "past_due" && (
        <p
          role="alert"
          className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          Your last payment did not go through. Update your card under Manage subscription to keep Pro.
        </p>
      )}

      <section className="panel-action max-w-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-h2">{offered || subscription ? details.name : PLANS.expert_pro.name}</h2>
          {subscription ? <Badge variant="brand">Active</Badge> : <p className="type-figure">{price}</p>}
        </div>

        <ul className="mt-5 space-y-2.5">
          {(offered || subscription ? details.perks : PLANS.expert_pro.perks).map((perk) => (
            <li key={perk} className="flex items-start gap-2.5 text-sm">
              <PenTick className="mt-px" />
              {perk}
            </li>
          ))}
        </ul>

        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
          {subscription ? (
            <>
              <ManageButton />
              {subscription.current_period_end && (
                <p className="text-sm text-muted-foreground">
                  {subscription.cancel_at_period_end ? "Ends on " : "Renews on "}
                  <LocalTime iso={subscription.current_period_end} variant="date" className="text-foreground" />
                </p>
              )}
            </>
          ) : !offered ? (
            <>
              <CreatePageButton variant="pen" />
              <p className="text-sm text-muted-foreground">Pro is for people who take bookings. Booking others is free.</p>
            </>
          ) : configured ? (
            <>
              <UpgradeButton label={`Get ${details.name}`} />
              <p className="text-sm text-muted-foreground">Cancel any time. You pay on Stripe&apos;s secure page.</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Pro is not on sale yet.</p>
          )}
        </div>

        {configured && !livemode && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
            Test mode: no real card is charged, and a test subscription does not change your public profile.
          </p>
        )}
      </section>
    </div>
  )
}
