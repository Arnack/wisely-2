"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ArrowRight, LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"

/** Asks our server for a Stripe page (checkout or the customer portal) and goes there. */
function useStripeRedirect() {
  const [pending, setPending] = useState(false)
  const { toast } = useToast()
  const t = useTranslations("money")

  const go = async (path: string) => {
    setPending(true)
    try {
      const response = await fetch(path, { method: "POST" })
      const body = await response.json().catch(() => ({}))
      if (response.ok && typeof body.url === "string") {
        window.location.assign(body.url)
        return
      }
      toast({
        title: body.error === "already-subscribed" ? t("billingActions.toast.subscribed.title") : t("billingActions.toast.failed.title"),
        description:
          body.error === "already-subscribed"
            ? t("billingActions.toast.subscribed.text")
            : t("billingActions.toast.failed.text"),
        variant: "destructive",
      })
    } catch {
      toast({
        title: t("billingActions.toast.failed.title"),
        description: t("billingActions.toast.connection.text"),
        variant: "destructive",
      })
    }
    setPending(false)
  }

  return { pending, go }
}

export function UpgradeButton({ label }: { label: string }) {
  const { pending, go } = useStripeRedirect()
  return (
    <Button variant="pen" size="lg" disabled={pending} onClick={() => go("/api/billing/checkout")}>
      {label}
      {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <ArrowRight aria-hidden />}
    </Button>
  )
}

export function ManageButton() {
  const t = useTranslations("money")
  const { pending, go } = useStripeRedirect()
  return (
    <Button variant="outline" disabled={pending} onClick={() => go("/api/billing/portal")}>
      {pending && <LoaderCircle className="animate-spin" aria-hidden />}
      {t("billingActions.manage")}
    </Button>
  )
}

/**
 * After checkout, Stripe tells our server about the payment a moment later.
 * Re-read the page until the plan shows up, for about half a minute.
 */
export function AwaitPlan() {
  const router = useRouter()
  const t = useTranslations("money")

  useEffect(() => {
    let tries = 0
    const timer = window.setInterval(() => {
      tries += 1
      router.refresh()
      if (tries >= 15) window.clearInterval(timer)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [router])

  return (
    <p role="status" className="flex items-center gap-2.5 rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
      <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
      {t("billingActions.received")}
    </p>
  )
}
