"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, ExternalLink, LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { countryName, formatCents, formatPercent, type PayoutCountry } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"

/** Asks our server for a one-time Stripe link and goes there. */
function useStripeLink() {
  const [pending, setPending] = useState(false)
  const { toast } = useToast()
  const t = useTranslations("money")

  const go = async (path: string, body?: Record<string, unknown>) => {
    setPending(true)
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body ?? {}),
      })
      const reply = await response.json().catch(() => ({}))
      if (response.ok && typeof reply.url === "string") {
        window.location.assign(reply.url)
        return
      }
      toast({
        title: reply.error === "country-unsupported" ? t("payoutActions.toast.country.title") : t("payoutActions.toast.failed.title"),
        description:
          reply.error === "country-unsupported"
            ? t("payoutActions.toast.country.text")
            : t("payoutActions.toast.failed.text"),
        variant: "destructive",
      })
    } catch {
      toast({
        title: t("payoutActions.toast.failed.title"),
        description: t("payoutActions.toast.connection.text"),
        variant: "destructive",
      })
    }
    setPending(false)
  }

  return { pending, go }
}

/**
 * Back from Stripe's pages: Stripe takes up to a minute to check the details.
 * Re-read the page until payouts are on, for about a minute.
 */
export function AwaitPayouts() {
  const router = useRouter()
  const t = useTranslations("money")

  useEffect(() => {
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      router.refresh()
      if (tries >= 20) window.clearInterval(timer)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [router])

  return (
    <p role="status" className="flex items-center gap-2.5 rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
      <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
      {t("payoutActions.checking")}
    </p>
  )
}

/**
 * First step: choose the country the expert is paid in, then continue on
 * Stripe. The country decides the fixed part of the fee and how payouts
 * arrive, so both are shown before the choice is made final.
 */
export function PayoutSetup({
  countries,
  feeBps,
  meeting = "session",
}: {
  countries: PayoutCountry[]
  feeBps: number
  /** "lesson" or "session": the word the messages choose by */
  meeting?: string
}) {
  const t = useTranslations("money")
  const [country, setCountry] = useState("")
  const { pending, go } = useStripeLink()
  const chosen = countries.find((option) => option.code === country)

  return (
    <div className="space-y-4">
      <div className="max-w-xs space-y-2">
        <Label htmlFor="payout-country">{t("payoutActions.setup.country.label")}</Label>
        <Select value={country} onValueChange={setCountry}>
          <SelectTrigger id="payout-country">
            <SelectValue placeholder={t("payoutActions.setup.country.placeholder")} />
          </SelectTrigger>
          <SelectContent>
            {countries.map((option) => (
              <SelectItem key={option.code} value={option.code}>
                {countryName(option.code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[0.8125rem] leading-5 text-muted-foreground">
          {t("payoutActions.setup.country.hint")}
        </p>
      </div>

      {chosen && (
        <p role="status" className="max-w-prose rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
          {t("payoutActions.setup.fee", { meeting, brand: BRAND.name, percent: formatPercent(feeBps) })}{" "}
          {chosen.rail === "global"
            ? t("payoutActions.setup.global", { cost: formatCents(chosen.payout_fee_cents), country: countryName(chosen.code) })
            : t("payoutActions.setup.connect", { meeting })}
        </p>
      )}

      <Button
        variant="pen"
        size="lg"
        disabled={!country || pending}
        onClick={() => go("/api/payouts/onboard", { country })}
      >
        {t("payoutActions.setup.action")}
        {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <ArrowRight aria-hidden />}
      </Button>
    </div>
  )
}

/** Carry on with Stripe's questions where the expert left off. */
export function PayoutContinue() {
  const t = useTranslations("money")
  const { pending, go } = useStripeLink()
  return (
    <Button variant="pen" size="lg" disabled={pending} onClick={() => go("/api/payouts/onboard")}>
      {t("payoutActions.continue")}
      {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <ArrowRight aria-hidden />}
    </Button>
  )
}

/** The expert's own Stripe dashboard: payouts made, bank account, tax forms. */
export function PayoutDashboardButton() {
  const t = useTranslations("money")
  const { pending, go } = useStripeLink()
  return (
    <Button variant="outline" disabled={pending} onClick={() => go("/api/payouts/dashboard")}>
      {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
      {t("payoutActions.dashboard")}
    </Button>
  )
}

/** For an expert paid straight to their bank: Stripe's page for changing the bank account. */
export function PayoutBankButton() {
  const t = useTranslations("money")
  const { pending, go } = useStripeLink()
  return (
    <Button variant="outline" disabled={pending} onClick={() => go("/api/payouts/dashboard")}>
      {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
      {t("payoutActions.bank")}
    </Button>
  )
}
