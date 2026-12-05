import { redirect } from "next/navigation"
import { TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { stripeLivemode } from "@/lib/stripe"
import { billingConfigured } from "@/lib/billing-server"
import { PLANS, PRO_FEATURES, PRO_PRICE_USD, freeFeatures, isEntitled, planForRole } from "@/lib/billing"
import { emailConfigured } from "@/lib/email"
import { formatMoney } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import Link from "next/link"
import { Check } from "lucide-react"
import { AccountTabs } from "@/components/account-tabs"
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
  const user = await getViewer()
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
      {offered && <AccountTabs />}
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

      {offered ? (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section aria-labelledby="plan-free" className={subscription ? "rounded-xl border bg-card p-6 sm:p-7 lg:self-start" : "panel-action p-6 sm:p-7 lg:self-start"}>
              <h2 id="plan-free" className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                Free
                {!subscription && <Badge>Your plan</Badge>}
              </h2>
              <p className="mt-2.5 text-[2.5rem] font-semibold leading-[2.75rem] tracking-[-0.01em] tabular-nums">$0</p>
              <p className="mt-1.5 text-muted-foreground">Everything you need to take bookings, for as long as you like.</p>
              <ul className="mt-5 space-y-2.5 border-t pt-5 text-sm leading-[1.375rem]">
                {freeFeatures({ emails: emailConfigured() }).map((line) => (
                  <li key={line} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                    {line}
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="plan-pro" className="panel-action flex flex-col p-6 sm:p-7">
              <h2 id="plan-pro" className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                Pro
                {subscription && <Badge>Your plan</Badge>}
                <span className="rounded-md bg-brand-soft px-2 py-0.5 font-sans text-xs font-medium text-brand-soft-foreground">
                  Everything in Free, and
                </span>
              </h2>
              <p className="mt-2.5 text-[2.5rem] font-semibold leading-[2.75rem] tracking-[-0.01em] tabular-nums">
                {formatMoney(PRO_PRICE_USD)}
                <span className="text-[0.9375rem] font-normal leading-6 tracking-normal text-muted-foreground"> a month</span>
              </p>
              <p className="mt-1.5 text-muted-foreground">More ways to sell your time, and a room made for teaching.</p>
              <div className="mb-6 mt-5 space-y-[1.125rem] border-t pt-5">
                {PRO_FEATURES.map((group) => (
                  <div key={group.group}>
                    <h3 className="type-overline font-semibold tracking-[0.06em]">{group.group}</h3>
                    <ul className="mt-2 space-y-2 text-sm leading-[1.375rem]">
                      {group.lines.map((line) => (
                        <li key={line.name} className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="font-medium">{line.name}</span> <span className="text-muted-foreground">{line.text}</span>
                          </span>
                          {line.soon && (
                            <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4 text-muted-foreground">
                              Soon
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-3">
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
                ) : configured ? (
                  <>
                    <UpgradeButton label={`Get Pro for ${price.replace(" / month", " a month")}`} />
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

          {configured && (
            <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border bg-card p-5 sm:px-7">
              <div className="min-w-0 flex-1 basis-80">
                <h2 className="font-semibold">Card payments are separate from your plan</h2>
                <p className="mt-0.5 text-sm leading-[1.375rem] text-muted-foreground">
                  A fee applies only to sessions paid by card through the site, on Free and on Pro alike. Anything paid to you
                  directly has no fee.
                </p>
              </div>
              <Link
                href="/expert/payouts"
                className="inline-flex h-10 items-center rounded-md border border-input bg-background px-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                See payouts and your fee
              </Link>
            </section>
          )}
        </>
      ) : (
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
      )}
    </div>
  )
}
