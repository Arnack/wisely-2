"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"

/** Asks our server for a Stripe page (checkout or the customer portal) and goes there. */
function useStripeRedirect() {
  const [pending, setPending] = useState(false)
  const { toast } = useToast()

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
        title: body.error === "already-subscribed" ? "You already have Pro" : "Couldn't open billing",
        description:
          body.error === "already-subscribed"
            ? "Reload this page to see your plan."
            : "Nothing was charged. Try again in a moment.",
        variant: "destructive",
      })
    } catch {
      toast({
        title: "Couldn't open billing",
        description: "Check your connection and try again. Nothing was charged.",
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
  const { pending, go } = useStripeRedirect()
  return (
    <Button variant="outline" disabled={pending} onClick={() => go("/api/billing/portal")}>
      {pending && <LoaderCircle className="animate-spin" aria-hidden />}
      Manage subscription
    </Button>
  )
}

/**
 * After checkout, Stripe tells our server about the payment a moment later.
 * Re-read the page until the plan shows up, for about half a minute.
 */
export function AwaitPlan() {
  const router = useRouter()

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
      Payment received. Your plan will update here in a moment.
    </p>
  )
}
