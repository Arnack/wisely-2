import type React from "react"
import { cn } from "@/lib/utils"

interface PageHeaderProps {
  kicker?: string
  title: React.ReactNode
  description?: React.ReactNode
  /** Actions, right-aligned from `sm` up. */
  children?: React.ReactNode
  className?: string
}

export function PageHeader({ kicker, title, description, children, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0 space-y-1.5">
        {kicker && <p className="type-kicker">{kicker}</p>}
        <h1 className="type-h1 text-balance">{title}</h1>
        {description && <div className="max-w-prose text-muted-foreground">{description}</div>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}
