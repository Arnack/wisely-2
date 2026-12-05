"use client"

import type React from "react"
import { useId, useState } from "react"
import { useTranslations } from "next-intl"
import { feeAt, formatPercent } from "@/lib/payouts"
import { BRAND } from "@/lib/brand"

/** The numbers the calculator works with, read from the database by the page. */
export interface PublicFees {
  base_bps: number
  floor_bps: number
  service_fee_cents: number
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

/**
 * A price slider, and what reaches the person paid from it. The fee is a range:
 * it starts at the base and falls to the floor, so both ends are shown.
 */
export function FeeCalculator({ fees, children }: { fees: PublicFees; children?: React.ReactNode }) {
  const t = useTranslations("landing.calculator")
  const [dollars, setDollars] = useState(20)
  const id = useId()
  const cents = dollars * 100
  const most = feeAt(cents, fees.base_bps)
  const least = feeAt(cents, fees.floor_bps)

  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium">
          {t("label")}
        </label>
        <p className="type-figure text-lg">{money(cents)}</p>
      </div>
      <input
        id={id}
        type="range"
        min={5}
        max={150}
        step={1}
        value={dollars}
        onChange={(e) => setDollars(Number(e.target.value))}
        className="mt-1 block h-11 w-full cursor-pointer accent-brand"
      />
      <dl className="mt-2 space-y-2.5">
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt className="text-muted-foreground">
            {t("fee", { brand: BRAND.name, floor: formatPercent(fees.floor_bps), base: formatPercent(fees.base_bps) })}
          </dt>
          <dd className="type-figure">{t("range", { from: money(least), to: money(most) })}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t pt-3">
          <dt className="font-medium">{t("receive")}</dt>
          <dd className="type-figure-lg">{t("range", { from: money(cents - most), to: money(cents - least) })}</dd>
        </div>
      </dl>
      {children && <p className="mt-3.5 text-[0.8125rem] leading-5 text-muted-foreground">{children}</p>}
    </div>
  )
}
