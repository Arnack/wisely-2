"use client"

import { useId, useState } from "react"
import { feeAt, formatPercent } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"

/** The numbers the calculator works with, read from the database by the page. */
export interface PublicFees {
  base_bps: number
  floor_bps: number
  service_fee_cents: number
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** A lesson price slider, and what the tutor keeps from it. */
export function FeeCalculator({ fees }: { fees: PublicFees }) {
  const [dollars, setDollars] = useState(20)
  const id = useId()
  const cents = dollars * 100

  return (
    <div className="panel-action p-5 sm:p-7">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium">
          Lesson price
        </label>
        <p className="type-figure text-xl">{money(cents)}</p>
      </div>
      <input
        id={id}
        type="range"
        min={5}
        max={100}
        step={1}
        value={dollars}
        onChange={(e) => setDollars(Number(e.target.value))}
        className="mt-1 block h-11 w-full cursor-pointer accent-brand"
      />
      <dl className="mt-3 space-y-2.5">
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt className="text-muted-foreground">{BRAND.name}&apos;s fee, {formatPercent(fees.base_bps)}</dt>
          <dd className="type-figure">{money(feeAt(cents, fees.base_bps))}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t pt-3">
          <dt className="font-medium">You receive</dt>
          <dd className="type-figure text-3xl">{money(cents - feeAt(cents, fees.base_bps))}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt className="text-muted-foreground">Once your fee is {formatPercent(fees.floor_bps)}</dt>
          <dd className="type-figure">{money(cents - feeAt(cents, fees.floor_bps))}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt className="text-muted-foreground">The student pays</dt>
          <dd className="type-figure">{money(cents + fees.service_fee_cents)}</dd>
        </div>
      </dl>
      <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
        The student pays the price plus a {money(fees.service_fee_cents)} service fee that covers card costs. Figures
        are in US dollars, before Stripe converts your share to your bank&apos;s currency.
      </p>
    </div>
  )
}
