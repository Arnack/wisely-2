import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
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
import { dateLocale } from "@/lib/i18n"
import { dashboardLocale } from "@/lib/i18n-server"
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
import { fieldArgs } from "@/lib/expert-field"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale: await dashboardLocale(), namespace: "money" })
  return { title: t("payouts.title") }
}

interface PayoutRow {
  id: string
  amount_cents: number
  currency: string
  sessions: number
  status: "open" | "sent" | "paid" | "held"
  failure: string | null
  created_at: string
}

/**
 * Where a payout to the expert's bank stands: the name its words for the
 * expert are found by (`money.payouts.history.state.*`), and whether a note
 * goes with the label.
 */
function payoutState(row: PayoutRow): {
  label: "paid" | "sent" | "prepared" | "noBank" | "checked" | "refused"
  tone: "brand" | "warning" | "muted"
  note?: "prepared" | "noBank" | "checked" | "refused"
} {
  if (row.status === "paid") return { label: "paid", tone: "brand" }
  if (row.status === "sent") return { label: "sent", tone: "muted" }
  if (row.status === "held") {
    return { label: "checked", tone: "warning", note: "checked" }
  }
  switch (row.failure) {
    case null:
    case "waiting_for_funds":
      return { label: "prepared", tone: "muted", note: "prepared" }
    case "no_bank_account":
      return { label: "noBank", tone: "warning", note: "noBank" }
    case "needs_review":
    case "mismatch":
    case "canceled":
      return { label: "checked", tone: "warning", note: "checked" }
    default:
      return {
        label: "refused",
        tone: "warning",
        note: "refused",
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
  const { meeting, client } = fieldArgs(expert?.field)
  const locale = await dashboardLocale()
  const t = await getTranslations({ locale, namespace: "money" })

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
    t("payouts.rules.charged", { client }),
    !account
      ? t("payouts.rules.shareNoAccount", { meeting })
      : global
        ? terms?.payout_fee_cents
          ? t("payouts.rules.shareGlobalCost", { meeting, days: GLOBAL_PAYOUT_EVERY_DAYS, cost: formatCents(terms.payout_fee_cents) })
          : t("payouts.rules.shareGlobal", { meeting, days: GLOBAL_PAYOUT_EVERY_DAYS })
        : t("payouts.rules.shareConnect", { meeting }),
    t("payouts.rules.cancel", { client, hours: FREE_CANCEL_HOURS }),
    t("payouts.rules.packages", { meeting }),
    t("payouts.rules.direct", { meeting }),
    t("payouts.rules.feeSet", { client }),
    ...(terms
      ? [
          t("payouts.rules.minPrice", { meeting, price: formatCents(terms.min_price_cents) }),
        ]
      : []),
    t("payouts.rules.cardFees", { client, fee: formatCents(terms?.service_fee_cents ?? SERVICE_FEE_CENTS) }),
    ...(account ? [] : [t("payouts.rules.stripeSetup")]),
  ]

  // The fee in a few characters: "12.5%" (older terms also had a fixed part: "12.5% + $0.62").
  const feeFigure = terms
    ? `${formatPercent(terms.bps)}${terms.fixed_cents ? ` + ${formatCents(terms.fixed_cents)}` : ""}`
    : null

  return (
    <div className="space-y-6">
      <AccountTabs />
      <PageHeader
        kicker={t("payouts.kicker")}
        title={t("payouts.title")}
        description={
          active
            ? global
              ? t("payouts.description.global")
              : t("payouts.description.connect", { meeting })
            : t("payouts.description.off", { meeting, client })
        }
      />

      {setup === "returned" && account && !active && !unreachable && <AwaitPayouts />}

      {unreachable && (
        <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("payouts.alert.unreachable")}
        </p>
      )}

      {active && noRate && (
        <p role="alert" className="flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t.rich("payouts.alert.noRate", {
            link: (chunks) => (
              <a href="/#offer" className="font-medium underline underline-offset-4">
                {chunks}
              </a>
            ),
          })}
        </p>
      )}

      {/* What is on its way: the first thing an expert with payouts on wants to know */}
      {active && (
        <section aria-labelledby="next-payout" className="max-w-2xl rounded-xl border bg-card p-6 sm:p-8">
          <h2 id="next-payout" className="type-overline">
            {t("payouts.next.title")}
          </h2>
          <p className="mt-1.5 font-heading text-[2.25rem] leading-none tabular-nums">{formatCents(waiting.cents)}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {waiting.sessions > 0
              ? bankCostCents
                ? t("payouts.next.shareLessCost", { meeting, count: waiting.sessions, cost: formatCents(bankCostCents) })
                : t("payouts.next.share", { meeting, count: waiting.sessions })
              : t("payouts.next.nothing", { meeting })}
          </p>
          {waiting.laterSessions > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {t("payouts.next.later", { meeting, count: waiting.laterSessions, amount: formatCents(waiting.laterCents) })}
            </p>
          )}
          {waiting.sessions > 0 && (
            <p className="mt-3 text-[0.8125rem] leading-5 text-muted-foreground">
              {global ? (
                <>
                  {country
                    ? t("payouts.next.sentGlobalCountry", { meeting, country, days: GLOBAL_PAYOUT_EVERY_DAYS })
                    : t("payouts.next.sentGlobal", { meeting, days: GLOBAL_PAYOUT_EVERY_DAYS })}
                  {notBefore && (
                    <>
                      {" "}
                      {t("payouts.next.notBefore", {
                        date: notBefore.toLocaleDateString(dateLocale(locale), { day: "numeric", month: "short", timeZone: "UTC" }),
                      })}
                    </>
                  )}
                </>
              ) : (
                t("payouts.next.sentConnect", { meeting })
              )}
            </p>
          )}
        </section>
      )}

      <section className="panel-action max-w-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="type-h2">{t("payouts.getting.title")}</h2>
          {account && (
            <Badge variant={active ? "brand" : "warning"}>{active ? t("payouts.getting.badge.on") : t("payouts.getting.badge.unfinished")}</Badge>
          )}
        </div>

        {/* The three facts that matter, as figures */}
        {account && feeFigure && (
          <dl className="mt-5 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="type-overline">{t("payouts.getting.fee.label", { brand: BRAND.name })}</dt>
              <dd className="type-figure mt-1.5">{feeFigure}</dd>
              <dd className="text-[0.8125rem] leading-5 text-muted-foreground">{t("payouts.getting.fee.of", { meeting })}</dd>
            </div>
            <div>
              <dt className="type-overline">{t("payouts.getting.paid.label")}</dt>
              <dd className="mt-1.5 font-medium">{global ? t("payouts.getting.paid.weekly") : t("payouts.getting.paid.each", { meeting })}</dd>
              <dd className="text-[0.8125rem] leading-5 text-muted-foreground">
                {global ? t("payouts.getting.paid.weeklyHow") : t("payouts.getting.paid.eachHow")}
              </dd>
            </div>
            <div>
              <dt className="type-overline">{t("payouts.getting.country.label")}</dt>
              <dd className="mt-1.5 font-medium">{country}</dd>
            </div>
          </dl>
        )}

        <div className="mt-6">
          {!configured ? (
            <p className="text-sm text-muted-foreground">{t("payouts.getting.notOn", { meeting })}</p>
          ) : !account ? (
            <PayoutSetup countries={countries} feeBps={terms?.bps ?? 1250} meeting={meeting} />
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
                {t("payouts.getting.stripeNeeds")}
              </p>
            </div>
          )}
        </div>

        {configured && !livemode && (
          <p className="mt-5 border-t pt-4 text-[0.8125rem] text-muted-foreground">
            {t("payouts.getting.testMode")}
          </p>
        )}
      </section>

      {/* What lowers the fee: two rows, each with where the expert stands */}
      {terms && (
        <section className="max-w-2xl" aria-labelledby="lower-fee">
          <h2 id="lower-fee" className="type-h3 mb-3">
            {t("payouts.lower.title")}
          </h2>
          <ul className="row-list">
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 p-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{t("payouts.lower.record.title", { points: terms.record.bps / 100 })}</p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {t("payouts.lower.record.text", { count: terms.record.needed })}
                </p>
              </div>
              {terms.record.earned ? (
                <Badge variant="brand">
                  <Check aria-hidden />
                  {t("payouts.lower.earned")}
                </Badge>
              ) : (
                <p className="tabular-nums text-muted-foreground">
                  {terms.record.disputed
                    ? t("payouts.lower.record.disputed")
                    : t("payouts.lower.progress", {
                        done: String(Math.min(terms.record.sessions, terms.record.needed)),
                        needed: String(terms.record.needed),
                      })}
                </p>
              )}
            </li>
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 p-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">
                  {t("payouts.lower.rating.title", { points: terms.rating.bps / 100 })}
                </p>
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {t("payouts.lower.rating.text", { rating: terms.rating.min_rating, count: terms.rating.min_reviews })}
                </p>
              </div>
              {terms.rating.earned ? (
                <Badge variant="brand">
                  <Check aria-hidden />
                  {t("payouts.lower.earned")}
                </Badge>
              ) : (
                <p className="tabular-nums text-muted-foreground">
                  {terms.rating.reviews > 0
                    ? t("payouts.lower.rating.progress", {
                        rating: Number(terms.rating.rating).toFixed(1),
                        done: String(Math.min(terms.rating.reviews, terms.rating.min_reviews)),
                        needed: String(terms.rating.min_reviews),
                      })
                    : t("payouts.lower.progress", { done: "0", needed: String(terms.rating.min_reviews) })}
                </p>
              )}
            </li>
          </ul>
        </section>
      )}

      <details className="group max-w-2xl rounded-xl border bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl p-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          {t("payouts.rules.title")}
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
          <h2 className="type-h2">{t("payouts.history.title")}</h2>
          <ul className="mt-4 divide-y">
            {history.map((row) => {
              const state = payoutState(row)
              return (
                <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <div>
                    <p className="font-medium tabular-nums">{formatCurrency(row.amount_cents, row.currency)}</p>
                    <p className="text-muted-foreground">
                      {new Date(row.created_at).toLocaleDateString(dateLocale(locale, "en-US"), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
                      {" · "}
                      {t("payouts.history.sessions", { meeting, count: row.sessions })}
                    </p>
                    {state.note && <p className="mt-1 max-w-prose text-muted-foreground">{t(`payouts.history.state.${state.note}.note`)}</p>}
                  </div>
                  <Badge variant={state.tone}>{t(`payouts.history.state.${state.label}.label`)}</Badge>
                </li>
              )
            })}
          </ul>
          <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
            {t("payouts.history.currency", { brand: BRAND.name })}
          </p>
        </section>
      )}
    </div>
  )
}
