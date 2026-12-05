"use client"

import { useTranslations } from "next-intl"
import { Ban, Check, CircleCheck, CircleX, Clock, CreditCard, type LucideIcon } from "lucide-react"
import { Badge, type BadgeProps } from "@/components/ui/badge"

type StatusName = "pending" | "unpaid" | "lapsed" | "approved" | "declined" | "completed" | "cancelled"
type StatusStyle = { label: StatusName; variant: BadgeProps["variant"]; icon: LucideIcon }

// Every status the database can hold, plus the legacy "rejected" spelling.
// Colour is never the only signal: each one has an icon and a word.
const STATUS: Record<string, StatusStyle> = {
  pending: { label: "pending", variant: "warning", icon: Clock },
  // Not a database status: a pending request whose card hold was never completed.
  unpaid: { label: "unpaid", variant: "muted", icon: CreditCard },
  // Not a database status: a request whose time came before the expert answered.
  lapsed: { label: "lapsed", variant: "muted", icon: Clock },
  approved: { label: "approved", variant: "success", icon: CircleCheck },
  declined: { label: "declined", variant: "destructive", icon: CircleX },
  rejected: { label: "declined", variant: "destructive", icon: CircleX },
  completed: { label: "completed", variant: "secondary", icon: Check },
  cancelled: { label: "cancelled", variant: "muted", icon: Ban },
}

/** A booking's status as a badge. A component of the browser, so that it speaks the language of the page around it. */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const t = useTranslations("nav.status")
  const style = STATUS[status]
  if (!style) {
    return (
      <Badge variant="outline" className={className}>
        {status}
      </Badge>
    )
  }
  const Icon = style.icon
  return (
    <Badge variant={style.variant} className={className}>
      <Icon aria-hidden />
      {t(style.label)}
    </Badge>
  )
}
