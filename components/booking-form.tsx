"use client"

import type React from "react"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarX, Globe, LoaderCircle, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { formatMoney } from "@/lib/format"
import { MIN_PAID_SESSION_CENTS, SERVICE_FEE_CENTS, formatCents } from "@/lib/payouts"
import { cn } from "@/lib/utils"
import { BRAND } from "@/lib/brand"
import { fieldWords } from "@/lib/expert-field"

interface Slot {
  id: string
  start_time: string
  end_time: string
}

interface BookingFormProps {
  expertId: string
  expertName: string
  availableSlots: Slot[]
  hourlyRate: number
  /** The expert takes payment: the request opens Stripe, which holds the price on the client's card. */
  paid: boolean
  /** What the expert does; it picks the words (lesson or session, tutor or expert). */
  field?: string | null
  /**
   * What this person's first booking with the expert costs, in cents, when it is
   * a trial (0 = free); null when it is not. The database decides; this only shows it.
   */
  trialCents?: number | null
}

// What our server says went wrong, in words for the person booking.
const FAILURES: Record<string, { title: string; description: string }> = {
  "slot-taken": { title: "That time has just been taken", description: "Pick another time. Nothing was booked." },
  "slot-invalid": { title: "That time has gone", description: "Pick another time. Nothing was booked." },
  "payment-unavailable": {
    title: "Couldn't open the payment page",
    description: "Nothing was booked and your card was not touched. Try again in a moment.",
  },
}

/** Local calendar day of a slot, as a sortable key. */
function dayKey(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

const slotMinutes = (slot: Slot) =>
  Math.max(0, Math.round((new Date(slot.end_time).getTime() - new Date(slot.start_time).getTime()) / 60_000))

export function BookingForm({
  expertId,
  expertName,
  availableSlots,
  hourlyRate,
  paid: paidByRate,
  field,
  trialCents = null,
}: BookingFormProps) {
  const words = fieldWords(field)
  const trial = trialCents !== null
  // A trial is charged its own price; a free one takes no card.
  const paid = trialCents !== null ? trialCents > 0 : paidByRate
  const [selectedDay, setSelectedDay] = useState("")
  const [selectedSlot, setSelectedSlot] = useState("")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  // Days and times depend on the viewer's time zone, so group them in the browser only.
  const [mounted, setMounted] = useState(false)
  const leaving = useRef(false)
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()

  useEffect(() => setMounted(true), [])

  const days = useMemo(() => {
    if (!mounted) return []
    const grouped = new Map<string, Slot[]>()
    for (const slot of availableSlots) {
      const key = dayKey(slot.start_time)
      grouped.set(key, [...(grouped.get(key) ?? []), slot])
    }
    return Array.from(grouped, ([key, slots]) => ({ key, date: new Date(slots[0].start_time), slots }))
  }, [availableSlots, mounted])

  // Open on the first day that has times.
  useEffect(() => {
    if (!selectedDay && days.length > 0) setSelectedDay(days[0].key)
  }, [days, selectedDay])

  const activeDay = days.find((day) => day.key === selectedDay)
  const slot = availableSlots.find((s) => s.id === selectedSlot)
  const minutes = slot ? slotMinutes(slot) : 0
  const price = slot ? (trialCents !== null ? trialCents / 100 : (hourlyRate * minutes) / 60) : 0
  // What the card is charged: the price, rounded to the cent as the server does, plus the service fee.
  const totalCents = Math.round(price * 100) + SERVICE_FEE_CENTS
  // A paid session has a minimum price; the server refuses one under it, so say so before they try.
  const tooCheap = paid && !trial && slot !== undefined && Math.round(price * 100) < MIN_PAID_SESSION_CENTS
  const timeZone = mounted ? Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, " ") : ""

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedSlot || !title.trim()) return

    setIsLoading(true)

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser()

      if (!user) {
        toast({
          title: "Sign in to book",
          description: "You need an account to request a booking.",
          variant: "destructive",
        })
        router.push("/login")
        return
      }

      const slot = availableSlots.find((s) => s.id === selectedSlot)
      if (!slot) {
        toast({
          title: "That time has gone",
          description: "Pick another time. Nothing was booked.",
          variant: "destructive",
        })
        return
      }

      // Our server makes the booking. The database checks the slot is still free
      // and works out the price; see app/api/bookings and supabase/migrations.
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expertId,
          slotId: selectedSlot,
          title: title.trim(),
          description: description.trim() || null,
        }),
      })
      const body = await response.json().catch(() => ({}))

      if (!response.ok) {
        const failure = FAILURES[body.error] ?? {
          title: "Couldn't send your request",
          description: "Nothing was booked. Try again in a moment.",
        }
        // For a time that can't be booked the server says why (it has passed, it costs under the minimum).
        const why =
          body.error === "slot-invalid" && typeof body.detail === "string" && body.detail
            ? { title: "That time can't be booked", description: `${body.detail}. Nothing was booked.` }
            : failure
        toast({ ...why, variant: "destructive" })
        if (body.error === "slot-taken" || body.error === "slot-invalid") {
          setSelectedSlot("")
          router.refresh()
        }
        return
      }

      // A paid session: Stripe holds the price on the card, then brings them back.
      if (typeof body.checkoutUrl === "string") {
        leaving.current = true
        window.location.assign(body.checkoutUrl)
        return
      }

      toast({
        title: "Request sent",
        description: `${expertName} will confirm or decline it. You'll see the answer here.`,
      })

      router.push("/appointments")
    } catch (error) {
      toast({
        title: "Couldn't send your request",
        description: "Something went wrong on our side. Nothing was booked.",
        variant: "destructive",
      })
    } finally {
      // Leaving for Stripe takes a moment; keep the button busy until the page goes.
      if (!leaving.current) setIsLoading(false)
    }
  }

  if (availableSlots.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-lg bg-muted px-4 py-8 text-center">
        <CalendarX className="mb-3 size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">No open times in the next 30 days</p>
        <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
          Check back soon, or look at another {words.pro}.
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* 1. Day */}
      <fieldset className="min-w-0">
        <legend className="type-overline mb-2">Day</legend>
        {!mounted ? (
          <div className="flex gap-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[4.25rem] w-14 shrink-0" />
            ))}
          </div>
        ) : (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {days.map((day) => {
              const active = day.key === selectedDay
              return (
                <button
                  key={day.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedDay(day.key)
                    setSelectedSlot("")
                  }}
                  className={cn(
                    "flex h-[4.25rem] w-14 shrink-0 flex-col items-center justify-center rounded-md border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                    active
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-transparent bg-brand-soft text-brand-soft-foreground hover:border-brand",
                  )}
                >
                  <span className="text-[0.6875rem] font-medium uppercase leading-4 tracking-[0.04em]">
                    {day.date.toLocaleDateString([], { weekday: "short" })}
                  </span>
                  <span className="text-lg font-semibold leading-6 tabular-nums">{day.date.getDate()}</span>
                  <span className="text-[0.6875rem] leading-4">
                    {day.date.toLocaleDateString([], { month: "short" })}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </fieldset>

      {/* 2. Time */}
      <fieldset className="min-w-0">
        <legend className="type-overline mb-2">
          {activeDay
            ? activeDay.date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })
            : "Time"}
        </legend>
        {!mounted ? (
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {activeDay?.slots.map((s) => {
              const active = s.id === selectedSlot
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedSlot(s.id)}
                  className={cn(
                    "h-11 rounded-md border text-sm font-medium tabular-nums shadow-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                    active
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-input bg-card hover:border-brand hover:bg-brand-soft hover:text-brand-soft-foreground",
                  )}
                >
                  {time(s.start_time)}
                </button>
              )
            })}
          </div>
        )}
        {timeZone && (
          <p className="mt-2 flex items-center gap-1.5 text-[0.8125rem] leading-5 text-muted-foreground">
            <Globe className="size-3.5 shrink-0" aria-hidden />
            Times are in your zone: {timeZone}
          </p>
        )}
      </fieldset>

      {/* 3. What it is about */}
      <div className="space-y-2">
        <Label htmlFor="title">What would you like to cover?</Label>
        <Input
          id="title"
          placeholder={words.topicExample}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">
          Anything they should know first <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
        />
      </div>

      {/* 4. Confirm */}
      <div className="space-y-3 border-t pt-5">
        {slot ? (
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">When</dt>
              <dd className="type-figure text-right">
                {new Date(slot.start_time).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })},{" "}
                {time(slot.start_time)}–{time(slot.end_time)}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">
                {/* Without payments here the figure is the expert's rate, not something this form charges. */}
                {trial ? (
                  <>
                    Trial {words.meeting} <span className="tabular-nums">({minutes} min)</span>
                  </>
                ) : (
                  <>
                    {paid ? "Price" : `${expertName}'s rate`}{" "}
                    <span className="tabular-nums">({minutes} min at {formatMoney(hourlyRate)} / hour)</span>
                  </>
                )}
              </dt>
              <dd className="type-figure">${price.toFixed(2)}</dd>
            </div>
            {paid && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Service fee</dt>
                  <dd className="type-figure">${(SERVICE_FEE_CENTS / 100).toFixed(2)}</dd>
                </div>
                <div className="flex justify-between gap-4 border-t pt-1.5 font-medium">
                  <dt>Total</dt>
                  <dd className="type-figure">${(totalCents / 100).toFixed(2)}</dd>
                </div>
              </>
            )}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {trialCents !== null ? (
              <>
                Your first {words.meeting} with {expertName} is a trial:{" "}
                <span className="type-figure text-foreground">
                  {trialCents === 0 ? "free" : formatCents(trialCents)}
                </span>
                . Pick a time.
              </>
            ) : (
              <>
                <span className="type-figure text-foreground">{formatMoney(hourlyRate)}</span> / hour. Pick a time to see
                the price.
              </>
            )}
          </p>
        )}

        <Button
          type="submit"
          variant="pen"
          size="lg"
          className="w-full"
          disabled={!selectedSlot || !title.trim() || isLoading || tooCheap}
        >
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? (paid ? "Opening payment…" : "Sending request…") : paid ? "Continue to payment" : "Request booking"}
        </Button>

        {tooCheap && (
          <p role="alert" className="text-[0.8125rem] leading-5 text-destructive">
            This time costs less than {formatCents(MIN_PAID_SESSION_CENTS)}, the least a paid {words.meeting} can
            cost. Pick a longer one.
          </p>
        )}

        {!paid && (hourlyRate > 0 || trial) && (
          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            No payment is taken on {BRAND.name} for this request.
          </p>
        )}

        {paid && !tooCheap && (
          <p className="flex items-start gap-2 text-[0.8125rem] leading-5 text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Your card is held, not charged, until {expertName} confirms. If they decline, or don&apos;t answer in 5
              days, the hold is released. Free cancellation up to 24 hours before the start, service fee included.
            </span>
          </p>
        )}
      </div>
    </form>
  )
}
