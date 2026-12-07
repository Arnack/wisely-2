"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { LoaderCircle, Package, RotateCcw } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { LocalTime } from "@/components/local-time"
import { fieldArgs } from "@/lib/expert-field"
import { offPercent, type PackageSummary } from "@/lib/packages"
import { formatCents } from "@/lib/payouts"
import { cn } from "@/lib/utils"

/**
 * One package at a glance: lessons left, when it runs out, and the refund of
 * what is left. For the student (by its link, or their account) and for the
 * expert (their client's package, without its link).
 */
export function PackageCard({
  pack,
  side,
  open = true,
  className,
}: {
  pack: PackageSummary
  side: "client" | "expert"
  /** Link to the package's own page (the student's, when its link is known). */
  open?: boolean
  className?: string
}) {
  const t = useTranslations("guest.pack")
  const locale = useLocale()
  const router = useRouter()
  const { toast } = useToast()
  const [refunding, setRefunding] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const { meeting, client } = fieldArgs(pack.expertField)

  const active = pack.status === "active"
  const ranOut = active && pack.expiresAt !== null && new Date(pack.expiresAt).getTime() < Date.now()
  const refundCents = pack.left * pack.lessonCents
  const canRefund = active && pack.left > 0 && !pack.frozen && !pack.refunding

  const refund = async () => {
    setRefunding(true)
    try {
      const response = await fetch("/api/packages/refund", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Whoever holds the link may refund by it; an account or the expert by the package's id.
        body: JSON.stringify(pack.token ? { token: pack.token } : { packageId: pack.id }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        const detail = typeof result?.detail === "string" ? result.detail : ""
        toast({
          title: t("refund.failedTitle"),
          description: locale === "en" && detail ? detail : t("refund.failedText"),
          variant: "destructive",
        })
        return
      }
      setConfirmOpen(false)
      toast({
        title: t("refund.doneTitle"),
        description:
          side === "client"
            ? t("refund.doneText", { amount: formatCents(result.cents) })
            : t("refund.doneTextExpert", { amount: formatCents(result.cents), client }),
      })
      router.refresh()
    } catch {
      toast({ title: t("refund.failedTitle"), description: t("refund.connection"), variant: "destructive" })
    } finally {
      setRefunding(false)
    }
  }

  return (
    <div className={cn("rounded-xl border bg-card p-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground">
            <Package className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="font-medium leading-6">
              {side === "client" ? t("titleWith", { title: pack.title, name: pack.expertName }) : pack.title}
            </p>
            <p className="text-sm text-muted-foreground">
              {pack.offBps > 0
                ? t("sizeOff", { meeting, lessons: pack.lessons, minutes: pack.minutes, off: offPercent(pack.offBps) })
                : t("size", { meeting, lessons: pack.lessons, minutes: pack.minutes })}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="type-figure text-[1.375rem] leading-7">{active ? pack.left : "—"}</p>
          <p className="text-xs text-muted-foreground">{t("left", { meeting, left: pack.left })}</p>
        </div>
      </div>

      <p className="mt-3 text-sm text-muted-foreground">
        {pack.status === "awaiting"
          ? t("state.awaiting", { meeting })
          : pack.frozen
            ? t("state.frozen")
            : pack.refunding
              ? t("state.refunding")
              : ranOut && pack.left > 0
                ? t("state.ranOut")
                : pack.expiresAt && pack.left > 0
                  ? t.rich(side === "client" ? "state.bookBy" : "state.until", {
                      meeting,
                      used: pack.used,
                      date: () => <LocalTime iso={pack.expiresAt as string} variant="date" />,
                    })
                  : null}
        {pack.refundedLessons > 0 && (
          <span className="block">{t("refunded", { meeting, lessons: pack.refundedLessons, amount: formatCents(pack.refundedCents) })}</span>
        )}
      </p>

      {(open && pack.token) || canRefund ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
          {open && pack.token && (
            <Button variant="pen" asChild>
              <Link href={`/p/${pack.token}`}>{t("openPage", { meeting })}</Link>
            </Button>
          )}
          {canRefund && (
            <AlertDialog open={confirmOpen} onOpenChange={(next) => !refunding && setConfirmOpen(next)}>
              <AlertDialogTrigger asChild>
                <Button variant="ghost">
                  <RotateCcw aria-hidden />
                  {t("refund.button", { meeting })}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("refund.title", { meeting, left: pack.left })}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {side === "client"
                      ? t("refund.text", { meeting, amount: formatCents(refundCents), fee: formatCents(pack.serviceFeeCents) })
                      : t("refund.textExpert", { meeting, client, amount: formatCents(refundCents) })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={refunding}>{t("refund.keep")}</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(event) => {
                      event.preventDefault()
                      void refund()
                    }}
                    disabled={refunding}
                  >
                    {refunding && <LoaderCircle className="animate-spin" aria-hidden />}
                    {t("refund.confirm", { amount: formatCents(refundCents) })}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      ) : null}
    </div>
  )
}
