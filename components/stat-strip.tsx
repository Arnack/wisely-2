import type React from "react"
import { cn } from "@/lib/utils"

export interface Stat {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
}

/** A row of figures in one container with hairline dividers. */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border",
        stats.length >= 4 ? "lg:grid-cols-4" : stats.length === 3 ? "sm:grid-cols-3" : "",
        className,
      )}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="bg-card p-4 sm:p-5">
          <dt className="type-overline">{stat.label}</dt>
          <dd className="type-figure-lg mt-2">{stat.value}</dd>
          {stat.hint && <dd className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">{stat.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
