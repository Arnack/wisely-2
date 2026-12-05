"use client"

import type React from "react"
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"

type Tab = "bookings" | "offer"

/**
 * The two halves of an expert's schedule page: what is booked, and what can be
 * booked. Both are on the page from the start, so going from one to the other
 * is instant and nothing typed or opened in either is lost.
 *
 * The second half has an address of its own, `/#offer`, which is where the old
 * page of lesson types and every link to it now lead.
 */
export function ScheduleTabs({ bookings, offer, offerCount }: { bookings: React.ReactNode; offer: React.ReactNode; offerCount: number }) {
  const t = useTranslations("nav.schedule")
  const [tab, setTab] = useState<Tab>("bookings")

  // The address decides which half shows: on arrival, and when a link on the page points at the other one.
  useEffect(() => {
    const read = () => setTab(window.location.hash === "#offer" ? "offer" : "bookings")
    read()
    window.addEventListener("hashchange", read)
    window.addEventListener("popstate", read)
    return () => {
      window.removeEventListener("hashchange", read)
      window.removeEventListener("popstate", read)
    }
  }, [])

  const choose = (next: Tab) => {
    setTab(next)
    // Kept in the address, so a reload or a copied link opens the same half.
    window.history.replaceState(null, "", next === "offer" ? "#offer" : window.location.pathname + window.location.search)
  }

  const tabs: { value: Tab; label: string }[] = [
    { value: "bookings", label: t("bookings") },
    { value: "offer", label: offerCount > 0 ? t("offerCount", { count: offerCount }) : t("offer") },
  ]

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label={t("label")} className="flex gap-1 border-b">
        {tabs.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`schedule-tab-${item.value}`}
            aria-selected={tab === item.value}
            aria-controls={item.value === "offer" ? "offer" : "bookings"}
            onClick={() => choose(item.value)}
            className={cn(
              "-mb-px h-10 rounded-t-md border-b-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === item.value ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="bookings" aria-labelledby="schedule-tab-bookings" hidden={tab !== "bookings"} className="space-y-8 md:space-y-10">
        {bookings}
      </div>
      <div role="tabpanel" id="offer" aria-labelledby="schedule-tab-offer" hidden={tab !== "offer"} className="space-y-8 md:space-y-10">
        {offer}
      </div>
    </div>
  )
}
