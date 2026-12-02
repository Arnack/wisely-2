import { Ban, Check, CircleCheck, CircleX, Clock, CreditCard, type LucideIcon } from "lucide-react"
import { Badge, type BadgeProps } from "@/components/ui/badge"

type StatusStyle = { label: string; variant: BadgeProps["variant"]; icon: LucideIcon }

// Every status the database can hold, plus the legacy "rejected" spelling.
// Colour is never the only signal: each one has an icon and a word.
const STATUS: Record<string, StatusStyle> = {
  pending: { label: "Awaiting reply", variant: "warning", icon: Clock },
  // Not a database status: a pending request whose card hold was never completed.
  unpaid: { label: "Payment not finished", variant: "muted", icon: CreditCard },
  // Not a database status: a request whose time came before the expert answered.
  lapsed: { label: "Not answered in time", variant: "muted", icon: Clock },
  approved: { label: "Confirmed", variant: "success", icon: CircleCheck },
  declined: { label: "Declined", variant: "destructive", icon: CircleX },
  rejected: { label: "Declined", variant: "destructive", icon: CircleX },
  completed: { label: "Completed", variant: "secondary", icon: Check },
  cancelled: { label: "Cancelled", variant: "muted", icon: Ban },
}

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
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
      {style.label}
    </Badge>
  )
}
