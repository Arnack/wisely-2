import type React from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import { TriangleAlert } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getViewer } from "@/lib/viewer"
import { stripeLivemode } from "@/lib/stripe"
import { billingConfigured } from "@/lib/billing-server"
import { PLANS, PRO_FEATURES, PRO_PRICE_USD, freeFeatureLines, isEntitled, planForRole } from "@/lib/billing"
import { emailConfigured } from "@/lib/email"
import { formatMoney } from "@/lib/format"
import { dashboardLocale } from "@/lib/i18n-server"
import { Badge } from "@/components/ui/badge"
import Link from "next/link"
import { Check } from "lucide-react"
import { AccountTabs } from "@/components/account-tabs"
import { PageHeader } from "@/components/page-header"
import { PenTick } from "@/components/pen-marks"
import { LocalTime } from "@/components/local-time"
import { AwaitPlan, ManageButton, UpgradeButton } from "@/components/billing-actions"
import { CreatePageButton } from "@/components/create-page-button"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "money" })
  return { title: t("billing.title") }
}

// The two parts of a Pro line, as the landing page's messages mark them (`landing.pricing.pro.lines.*`).
const lead = (chunks: React.ReactNode) => <span className="font-medium">{chunks}</span>
const rest = (chunks: React.ReactNode) => <span className="text-muted-foreground">{chunks}</span>
// The day a subscription renews or ends, in the viewer's own time zone: fills the tag of "Renews on <date></date>".
const day = (iso: string) => () => <LocalTime iso={iso} variant="date" className="text-foreground" />

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>
}) {
  const supabase = await createClient()
  const user = await getViewer()
  if (!user) redirect("/login")

  // What the plans include is said once, in the landing page's messages; the rest of this page has its own.
  const locale = await dashboardLocale()
  const [t, landing] = await Promise.all([
    getTranslations({ locale, namespace: "money" }),
    getTranslations({ locale, namespace: "landing" }),
  ])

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
  const price = formatMoney(PRO_PRICE_USD)

  return (
    <div className="space-y-6">
      {offered && <AccountTabs />}
      <PageHeader
        kicker={t("billing.kicker")}
        title={t("billing.title")}
        description={
          subscription
            ? t("billing.description.subscribed", { plan: details.name })
            : offered
              ? t("billing.description.free", { plan: details.name, price })
              : t("billing.description.notOffered")
        }
      />

      {checkout === "success" && !subscription && <AwaitPlan />}

      {subscription?.status === "past_due" && (
        <p
          role="alert"
          className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("billing.pastDue")}
        </p>
      )}

      {offered ? (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section aria-labelledby="plan-free" className={subscription ? "rounded-xl border bg-card p-6 sm:p-7 lg:self-start" : "panel-action p-6 sm:p-7 lg:self-start"}>
              <h2 id="plan-free" className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {landing("pricing.free.name")}
                {!subscription && <Badge>{t("billing.yourPlan")}</Badge>}
              </h2>
              <p className="mt-2.5 text-[2.5rem] font-semibold leading-[2.75rem] tracking-[-0.01em] tabular-nums">{formatMoney(0)}</p>
              <p className="mt-1.5 text-muted-foreground">{landing("pricing.free.text")}</p>
              <ul className="mt-5 space-y-2.5 border-t pt-5 text-sm leading-[1.375rem]">
                {freeFeatureLines({ emails: emailConfigured() }).map((line) => (
                  <li key={line.key} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                    {landing(`pricing.free.lines.${line.key}`)}
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="plan-pro" className="panel-action flex flex-col p-6 sm:p-7">
              <h2 id="plan-pro" className="type-h2 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {landing("pricing.pro.name")}
                {subscription && <Badge>{t("billing.yourPlan")}</Badge>}
                <span className="rounded-md bg-brand-soft px-2 py-0.5 font-sans text-xs font-medium text-brand-soft-foreground">
                  {landing("pricing.pro.badge")}
                </span>
              </h2>
              <p className="mt-2.5 text-[2.5rem] font-semibold leading-[2.75rem] tracking-[-0.01em] tabular-nums">
                {landing.rich("pricing.pro.price", {
                  price,
                  per: (chunks) => <span className="text-[0.9375rem] font-normal leading-6 tracking-normal text-muted-foreground">{chunks}</span>,
                })}
              </p>
              <p className="mt-1.5 text-muted-foreground">{landing("pricing.pro.text")}</p>
              <div className="mb-6 mt-5 space-y-[1.125rem] border-t pt-5">
                {PRO_FEATURES.map((group) => (
                  <div key={group.key}>
                    <h3 className="type-overline font-semibold tracking-[0.06em]">{landing(`pricing.pro.groups.${group.key}`)}</h3>
                    <ul className="mt-2 space-y-2 text-sm leading-[1.375rem]">
                      {group.lines.map((line) => (
                        <li key={line.key} className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2.5} aria-hidden />
                          <span className="min-w-0 flex-1">{landing.rich(`pricing.pro.lines.${line.key}`, { b: lead, rest })}</span>
                          {line.soon && (
                            <span className="mt-0.5 shrink-0 rounded-md bg-muted px-1.5 py-px text-[0.6875rem] font-medium leading-4 text-muted-foreground">
                              {landing("pricing.pro.soon")}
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
                        {subscription.cancel_at_period_end
                          ? t.rich("billing.ends", { date: day(subscription.current_period_end) })
                          : t.rich("billing.renews", { date: day(subscription.current_period_end) })}
                      </p>
                    )}
                  </>
                ) : configured ? (
                  <>
                    <UpgradeButton label={t("billing.getPro", { price })} />
                    <p className="text-sm text-muted-foreground">{t("billing.payOnStripe")}</p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("billing.notOnSale")}</p>
                )}
              </div>

              {configured && !livemode && (
                <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
                  {t("billing.testMode")}
                </p>
              )}
            </section>
          </div>

          {configured && (
            <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border bg-card p-5 sm:px-7">
              <div className="min-w-0 flex-1 basis-80">
                <h2 className="font-semibold">{t("billing.card.title")}</h2>
                <p className="mt-0.5 text-sm leading-[1.375rem] text-muted-foreground">
                  {t("billing.card.text")}
                </p>
              </div>
              <Link
                href="/expert/payouts"
                className="inline-flex h-10 items-center rounded-md border border-input bg-background px-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("billing.card.action")}
              </Link>
            </section>
          )}
        </>
      ) : (
      <section className="panel-action max-w-2xl p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-h2">{offered || subscription ? details.name : PLANS.expert_pro.name}</h2>
            {subscription ? <Badge variant="brand">{t("billing.active")}</Badge> : <p className="type-figure">{t("billing.perMonth", { price })}</p>}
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
                    {subscription.cancel_at_period_end
                      ? t.rich("billing.ends", { date: day(subscription.current_period_end) })
                      : t.rich("billing.renews", { date: day(subscription.current_period_end) })}
                  </p>
                )}
              </>
            ) : !offered ? (
              <>
                <CreatePageButton variant="pen" />
                <p className="text-sm text-muted-foreground">{t("billing.whoFor")}</p>
              </>
            ) : configured ? (
              <>
                <UpgradeButton label={t("billing.getPlan", { plan: details.name })} />
                <p className="text-sm text-muted-foreground">{t("billing.payOnStripe")}</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("billing.notOnSale")}</p>
            )}
          </div>
  
          {configured && !livemode && (
            <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
              {t("billing.testMode")}
            </p>
          )}
        </section>
      )}
    </div>
  )
}
