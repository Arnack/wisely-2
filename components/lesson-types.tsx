"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, Copy, LoaderCircle, Pencil, Plus, Sparkles, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { EmptyState } from "@/components/empty-state"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldWords, isTutorField } from "@/lib/expert-field"
import { MIN_PAID_SESSION_CENTS, formatCents } from "@/lib/payouts"
import { DURATIONS, bookingPath, durationLabel, slugify, type Service } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface LessonTypesProps {
  expertId: string
  handle: string
  field: string
  /** On the Pro plan: a trial for new clients can be offered. */
  pro: boolean
  /** Payouts are set up, so a price "by card" is really charged here. */
  takesPayment: boolean
  initial: Service[]
}

interface Draft {
  id: string | null
  name: string
  description: string
  duration: number
  dollars: string
  payOnline: boolean
  trial: boolean
}

const MAX_PRICE_CENTS = 100000

function draftOf(service: Service | null, takesPayment: boolean): Draft {
  return service
    ? {
        id: service.id,
        name: service.name,
        description: service.description,
        duration: service.duration_minutes,
        dollars: String(service.price_cents / 100),
        payOnline: service.pay_online,
        trial: service.newcomers_only,
      }
    : { id: null, name: "", description: "", duration: 50, dollars: "0", payOnline: takesPayment, trial: false }
}

/** "$20 by card", "$15, paid directly", or "Free". */
export function servicePrice(service: Pick<Service, "price_cents" | "pay_online">, takesPayment: boolean): string {
  if (service.price_cents === 0) return "Free"
  return service.pay_online && takesPayment
    ? `${formatCents(service.price_cents)} by card`
    : `${formatCents(service.price_cents)}, paid directly`
}

/** The kinds of lesson an expert offers: add, change, switch off, remove. Each has a link of its own. */
export function LessonTypes({ expertId, handle, field, pro, takesPayment, initial }: LessonTypesProps) {
  const [services, setServices] = useState(initial)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<Service | null>(null)
  const [pending, setPending] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const supabase = createClient()
  const router = useRouter()
  const { toast } = useToast()
  const words = fieldWords(field)

  const cents = draft ? Math.round((Number(draft.dollars) || 0) * 100) : 0
  const priceInvalid =
    draft !== null &&
    (!/^\d+(\.\d{1,2})?$/.test(draft.dollars.trim()) ||
      cents > MAX_PRICE_CENTS ||
      (draft.payOnline && cents !== 0 && cents < MIN_PAID_SESSION_CENTS))
  const nameInvalid = draft !== null && draft.name.trim().length === 0

  const failed = (title: string) =>
    toast({ title, description: "Nothing changed. Try again in a moment.", variant: "destructive" })

  const copy = async (service: Service) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${bookingPath(handle, service.slug)}`)
      setCopied(service.id)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      toast({ title: "Couldn't copy the link", variant: "destructive" })
    }
  }

  const save = async () => {
    if (!draft || nameInvalid || priceInvalid) return
    setPending(true)
    try {
      const values = {
        name: draft.name.trim().slice(0, 60),
        description: draft.description.trim().slice(0, 300),
        duration_minutes: draft.duration,
        price_cents: cents,
        pay_online: draft.payOnline,
        newcomers_only: draft.trial,
      }

      if (draft.id) {
        const { data, error } = await supabase.from("services").update(values).eq("id", draft.id).select("*").single()
        if (error) throw error
        setServices((list) => list.map((s) => (s.id === draft.id ? (data as Service) : s)))
      } else {
        // The link's last part comes from the name; a number is added if it is taken.
        const base = slugify(values.name) || "lesson"
        let slug = base
        for (let n = 2; services.some((s) => s.slug === slug); n += 1) slug = `${base.slice(0, 36)}-${n}`
        const { data, error } = await supabase
          .from("services")
          .insert({ ...values, expert_id: expertId, slug, position: services.length })
          .select("*")
          .single()
        if (error) throw error
        setServices((list) => [...list, data as Service])
      }
      setDraft(null)
      router.refresh()
    } catch (error) {
      console.error("Could not save a lesson type", error)
      failed(`Couldn't save this ${words.meeting}`)
    } finally {
      setPending(false)
    }
  }

  const toggle = async (service: Service, active: boolean) => {
    setServices((list) => list.map((s) => (s.id === service.id ? { ...s, is_active: active } : s)))
    const { error } = await supabase.from("services").update({ is_active: active }).eq("id", service.id)
    if (error) {
      setServices((list) => list.map((s) => (s.id === service.id ? { ...s, is_active: !active } : s)))
      failed("Couldn't change that")
    } else {
      router.refresh()
    }
  }

  const remove = async () => {
    if (!removing) return
    setPending(true)
    const { error } = await supabase.from("services").delete().eq("id", removing.id)
    setPending(false)
    if (error) {
      failed("Couldn't remove it")
      return
    }
    setServices((list) => list.filter((s) => s.id !== removing.id))
    setRemoving(null)
    router.refresh()
  }

  return (
    <section aria-labelledby="lesson-types-heading">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id="lesson-types-heading" className="type-h3">
          What you offer
        </h2>
        <Button variant="pen" size="sm" onClick={() => setDraft(draftOf(null, takesPayment))}>
          <Plus aria-hidden />
          New {words.meeting}
        </Button>
      </div>

      {services.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={Sparkles}
            title={`No ${words.meeting}s yet`}
            description={`Add the first one: a name, how long it runs and what it costs. ${capitalise(words.client)}s pick one before they pick a time.`}
          >
            <Button variant="pen" onClick={() => setDraft(draftOf(null, takesPayment))}>
              <Plus aria-hidden />
              Add a {words.meeting}
            </Button>
          </EmptyState>
        </div>
      ) : (
        <ul className="row-list">
          {services.map((service) => {
            const hiddenTrial = service.newcomers_only && !pro
            return (
              <li key={service.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className={cn("flex flex-wrap items-center gap-2 font-medium", !service.is_active && "text-muted-foreground")}>
                    <span className="truncate">{service.name}</span>
                    {service.newcomers_only && <Badge variant="brand">For new {words.client}s</Badge>}
                    {!service.is_active && <Badge variant="muted">Off</Badge>}
                    {hiddenTrial && service.is_active && <Badge variant="warning">Needs Pro</Badge>}
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
                    {durationLabel(service.duration_minutes)} · {servicePrice(service, takesPayment)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => copy(service)} disabled={!service.is_active || hiddenTrial}>
                    {copied === service.id ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {copied === service.id ? "Copied" : "Copy link"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDraft(draftOf(service, takesPayment))}
                    aria-label={`Change ${service.name}`}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Switch
                    checked={service.is_active}
                    onCheckedChange={(checked) => toggle(service, checked)}
                    aria-label={`Offer ${service.name}`}
                    className="ml-2"
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* Add or change one */}
      <Dialog open={draft !== null} onOpenChange={(open) => !open && !pending && setDraft(null)}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          {draft && (
            <>
              <DialogHeader>
                <DialogTitle>{draft.id ? `Change this ${words.meeting}` : `New ${words.meeting}`}</DialogTitle>
                <DialogDescription>
                  {capitalise(words.client)}s see the name, the length and the price before they pick a time.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="service-name">Name</Label>
                  <Input
                    id="service-name"
                    value={draft.name}
                    maxLength={60}
                    placeholder={isTutorField(field) ? "Conversation practice" : "Strategy session"}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="service-duration">Length</Label>
                    <Select value={String(draft.duration)} onValueChange={(value) => setDraft({ ...draft, duration: Number(value) })}>
                      <SelectTrigger id="service-duration">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[...new Set([...DURATIONS, draft.duration])]
                          .sort((a, b) => a - b)
                          .map((minutes) => (
                            <SelectItem key={minutes} value={String(minutes)}>
                              {durationLabel(minutes)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="service-price">Price (USD)</Label>
                    <div className="relative">
                      <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                        $
                      </span>
                      <Input
                        id="service-price"
                        inputMode="decimal"
                        value={draft.dollars}
                        onChange={(e) => setDraft({ ...draft, dollars: e.target.value })}
                        aria-invalid={priceInvalid}
                        aria-describedby="service-price-help"
                        className="pl-7 tabular-nums"
                      />
                    </div>
                  </div>
                </div>
                <p
                  id="service-price-help"
                  className={cn("-mt-2 text-[0.8125rem] leading-5", priceInvalid ? "text-destructive" : "text-muted-foreground")}
                >
                  {priceInvalid
                    ? draft.payOnline
                      ? `By card: free (0) or at least ${formatCents(MIN_PAID_SESSION_CENTS)}, and no more than ${formatCents(MAX_PRICE_CENTS)}.`
                      : `A price from 0 to ${formatCents(MAX_PRICE_CENTS)}.`
                    : cents === 0
                      ? "Free: nobody is asked for a card."
                      : "The price of the whole booking."}
                </p>

                {cents > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">How it is paid</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        {
                          value: true,
                          label: "By card, when booking",
                          hint: takesPayment
                            ? `Through ${BRAND.name}. Your share goes to your bank.`
                            : "Starts once your payouts are set up.",
                        },
                        { value: false, label: "Directly to me", hint: `You and your ${words.client} settle it yourselves. No fee.` },
                      ].map((option) => {
                        const active = draft.payOnline === option.value
                        return (
                          <label
                            key={String(option.value)}
                            className={cn(
                              "flex cursor-pointer flex-col rounded-lg border p-3 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                              active ? "border-brand bg-brand-soft text-brand-soft-foreground" : "hover:border-input",
                            )}
                          >
                            <input
                              type="radio"
                              name="pay"
                              checked={active}
                              onChange={() => setDraft({ ...draft, payOnline: option.value })}
                              className="sr-only"
                            />
                            <span className="text-sm font-medium">{option.label}</span>
                            <span className={cn("mt-0.5 text-[0.8125rem] leading-5", !active && "text-muted-foreground")}>{option.hint}</span>
                          </label>
                        )
                      })}
                    </div>
                    {draft.payOnline && !takesPayment && (
                      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                        Until then the price is shown and settled directly.{" "}
                        <Link href="/expert/payouts" className="font-medium text-brand underline-offset-4 hover:underline">
                          Set up payouts
                        </Link>
                      </p>
                    )}
                  </fieldset>
                )}

                <div className="space-y-2">
                  <Label htmlFor="service-description">
                    What it is <span className="font-normal text-muted-foreground">(optional)</span>
                  </Label>
                  <Textarea
                    id="service-description"
                    rows={2}
                    maxLength={300}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </div>

                <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                  <div>
                    <Label htmlFor="service-trial" className="flex items-center gap-2">
                      A trial, for new {words.client}s only
                      {!pro && <Badge variant="brand">Pro</Badge>}
                    </Label>
                    <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                      {pro ? (
                        `Offered to someone once: for their first booking with you.`
                      ) : (
                        <>
                          Part of the Pro plan.{" "}
                          <Link href="/billing" className="font-medium text-brand underline-offset-4 hover:underline">
                            See Pro
                          </Link>
                        </>
                      )}
                    </p>
                  </div>
                  <Switch
                    id="service-trial"
                    checked={draft.trial}
                    disabled={!pro && !draft.trial}
                    onCheckedChange={(checked) => setDraft({ ...draft, trial: checked })}
                  />
                </div>
              </div>

              <DialogFooter className="gap-2 sm:justify-between">
                {draft.id ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => {
                      const service = services.find((s) => s.id === draft.id) ?? null
                      setDraft(null)
                      setRemoving(service)
                    }}
                  >
                    <Trash2 aria-hidden />
                    Remove
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="pen" onClick={save} disabled={pending || nameInvalid || priceInvalid}>
                  {pending && <LoaderCircle className="animate-spin" aria-hidden />}
                  {pending ? "Saving…" : "Save"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && !pending && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove “{removing?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Its link stops working. Bookings already made stay in your schedule. To pause it for a while, switch it off
              instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void remove()
              }}
              disabled={pending}
            >
              {pending ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
