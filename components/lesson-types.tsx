"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Copy, LoaderCircle, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react"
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
import { fieldArgs } from "@/lib/expert-field"
import { durationText } from "@/lib/i18n-format"
import {
  MAX_LESSONS,
  MAX_OFFERS,
  MAX_OFF_BPS,
  MIN_LESSONS,
  PACKAGE_MAX_CENTS,
  canOfferPackages,
  offerProblem,
  packageLessonCents,
  readOffers,
  type PackageOffer,
} from "@/lib/packages"
import { MIN_PAID_SESSION_CENTS, formatCents } from "@/lib/payouts"
import { DURATIONS, bookingPath, slugify, type Service } from "@/lib/scheduling"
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
  /** Package sizes as typed: lessons, and a whole-percent discount. */
  packages: { lessons: string; off: string }[]
}

/** A typed package size as the database keeps it; NaN where the text is not a whole number. */
function offerOf(row: Draft["packages"][number]): PackageOffer {
  const whole = (text: string) => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN)
  return { lessons: whole(row.lessons), off_bps: whole(row.off) * 100 }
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
        packages: readOffers(service.packages).map((offer) => ({
          lessons: String(offer.lessons),
          off: String(Math.round(offer.off_bps / 100)),
        })),
      }
    : { id: null, name: "", description: "", duration: 50, dollars: "0", payOnline: takesPayment, trial: false, packages: [] }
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
  const t = useTranslations("offer.types")
  const common = useTranslations("common")
  const { meeting, client } = fieldArgs(field)

  /** "$20 by card", "$15, paid directly", or "Free". */
  const servicePrice = (service: Pick<Service, "price_cents" | "pay_online">) => {
    if (service.price_cents === 0) return common("price.free")
    const price = formatCents(service.price_cents)
    return service.pay_online && takesPayment ? t("row.byCard", { price }) : t("row.paidDirectly", { price })
  }

  const cents = draft ? Math.round((Number(draft.dollars) || 0) * 100) : 0
  const priceInvalid =
    draft !== null &&
    (!/^\d+(\.\d{1,2})?$/.test(draft.dollars.trim()) ||
      cents > MAX_PRICE_CENTS ||
      (draft.payOnline && cents !== 0 && cents < MIN_PAID_SESSION_CENTS))
  const nameInvalid = draft !== null && draft.name.trim().length === 0
  // Packages: only for a lesson paid by card, not free, not a trial.
  const packagesOpen = draft !== null && canOfferPackages({ pay_online: draft.payOnline, price_cents: cents, newcomers_only: draft.trial })
  const offers = draft ? draft.packages.map(offerOf) : []
  const problems = offers.map((offer, index) => offerProblem(cents, offer, offers.slice(0, index)))
  const packagesInvalid = packagesOpen && !priceInvalid && problems.some((problem) => problem !== null)
  const problemText = (problem: NonNullable<(typeof problems)[number]>) =>
    problem === "lessons"
      ? t("dialog.packages.problem.lessons", { meeting, min: MIN_LESSONS, max: MAX_LESSONS })
      : problem === "discount"
        ? t("dialog.packages.problem.discount", { max: MAX_OFF_BPS / 100 })
        : problem === "repeated"
          ? t("dialog.packages.problem.repeated")
          : problem === "too-cheap"
            ? t("dialog.packages.problem.tooCheap", { meeting, min: formatCents(MIN_PAID_SESSION_CENTS) })
            : t("dialog.packages.problem.tooDear", { max: formatCents(PACKAGE_MAX_CENTS) })

  const failed = (title: string) =>
    toast({ title, description: t("failed.text"), variant: "destructive" })

  const copy = async (service: Service) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${bookingPath(handle, service.slug)}`)
      setCopied(service.id)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      toast({ title: t("failed.copy"), variant: "destructive" })
    }
  }

  const save = async () => {
    if (!draft || nameInvalid || priceInvalid || packagesInvalid) return
    setPending(true)
    try {
      const values = {
        name: draft.name.trim().slice(0, 60),
        description: draft.description.trim().slice(0, 300),
        duration_minutes: draft.duration,
        price_cents: cents,
        pay_online: draft.payOnline,
        newcomers_only: draft.trial,
        packages: packagesOpen ? offers : [],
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
      failed(t("failed.save", { meeting }))
    } finally {
      setPending(false)
    }
  }

  const toggle = async (service: Service, active: boolean) => {
    setServices((list) => list.map((s) => (s.id === service.id ? { ...s, is_active: active } : s)))
    const { error } = await supabase.from("services").update({ is_active: active }).eq("id", service.id)
    if (error) {
      setServices((list) => list.map((s) => (s.id === service.id ? { ...s, is_active: !active } : s)))
      failed(t("failed.toggle"))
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
      failed(t("failed.remove"))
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
          {t("title")}
        </h2>
        <Button variant="pen" size="sm" onClick={() => setDraft(draftOf(null, takesPayment))}>
          <Plus aria-hidden />
          {t("new", { meeting })}
        </Button>
      </div>

      {services.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={Sparkles}
            title={t("empty.title", { meeting })}
            description={t("empty.text", { client })}
          >
            <Button variant="pen" onClick={() => setDraft(draftOf(null, takesPayment))}>
              <Plus aria-hidden />
              {t("empty.add", { meeting })}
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
                    {service.newcomers_only && <Badge variant="brand">{t("row.forNew", { client })}</Badge>}
                    {!service.is_active && <Badge variant="muted">{t("row.off")}</Badge>}
                    {hiddenTrial && service.is_active && <Badge variant="warning">{t("row.needsPro")}</Badge>}
                  </p>
                  <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
                    {durationText(common, service.duration_minutes)} · {servicePrice(service)}
                    {canOfferPackages(service) && readOffers(service.packages).length > 0 && (
                      <>
                        {" · "}
                        {t("row.packages", { sizes: readOffers(service.packages).map((offer) => offer.lessons).join(", ") })}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => copy(service)} disabled={!service.is_active || hiddenTrial}>
                    {copied === service.id ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {copied === service.id ? common("actions.copied") : common("actions.copyLink")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setDraft(draftOf(service, takesPayment))}
                    aria-label={t("row.change", { name: service.name })}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Switch
                    checked={service.is_active}
                    onCheckedChange={(checked) => toggle(service, checked)}
                    aria-label={t("row.offer", { name: service.name })}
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
                <DialogTitle>{draft.id ? t("dialog.titleChange", { meeting }) : t("dialog.titleNew", { meeting })}</DialogTitle>
                <DialogDescription>{t("dialog.text", { client })}</DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="service-name">{t("dialog.name")}</Label>
                  <Input
                    id="service-name"
                    value={draft.name}
                    maxLength={60}
                    placeholder={t("dialog.nameExample", { field })}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="service-duration">{t("dialog.length")}</Label>
                    <Select value={String(draft.duration)} onValueChange={(value) => setDraft({ ...draft, duration: Number(value) })}>
                      <SelectTrigger id="service-duration">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[...new Set([...DURATIONS, draft.duration])]
                          .sort((a, b) => a - b)
                          .map((minutes) => (
                            <SelectItem key={minutes} value={String(minutes)}>
                              {durationText(common, minutes)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="service-price">{t("dialog.price")}</Label>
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
                      ? t("dialog.priceByCardLimits", { min: formatCents(MIN_PAID_SESSION_CENTS), max: formatCents(MAX_PRICE_CENTS) })
                      : t("dialog.priceLimits", { max: formatCents(MAX_PRICE_CENTS) })
                    : cents === 0
                      ? t("dialog.priceFree")
                      : t("dialog.priceWhole")}
                </p>

                {cents > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">{t("dialog.pay.legend")}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        {
                          value: true,
                          label: t("dialog.pay.card"),
                          hint: takesPayment ? t("dialog.pay.cardHint", { brand: BRAND.name }) : t("dialog.pay.cardHintLater"),
                        },
                        { value: false, label: t("dialog.pay.direct"), hint: t("dialog.pay.directHint", { client }) },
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
                        {t.rich("dialog.pay.untilPayouts", {
                          link: (chunks) => (
                            <Link href="/expert/payouts" className="font-medium text-brand underline-offset-4 hover:underline">
                              {chunks}
                            </Link>
                          ),
                        })}
                      </p>
                    )}
                  </fieldset>
                )}

                {packagesOpen && !priceInvalid && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">{t("dialog.packages.legend")}</legend>
                    <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("dialog.packages.text", { meeting, client })}</p>
                    {draft.packages.map((row, index) => {
                      const offer = offers[index]
                      const problem = problems[index]
                      const each = problem === null ? packageLessonCents(cents, offer.off_bps) : 0
                      const set = (change: Partial<Draft["packages"][number]>) =>
                        setDraft({ ...draft, packages: draft.packages.map((r, i) => (i === index ? { ...r, ...change } : r)) })
                      return (
                        <div key={index} className="rounded-lg border p-2.5">
                          <div className="flex items-center gap-2">
                            <Input
                              aria-label={t("dialog.packages.lessons", { meeting })}
                              inputMode="numeric"
                              value={row.lessons}
                              onChange={(e) => set({ lessons: e.target.value })}
                              aria-invalid={problem === "lessons" || problem === "repeated"}
                              className="h-9 w-14 px-2 text-center tabular-nums"
                            />
                            <span className="text-sm text-muted-foreground">{t("dialog.packages.lessonsUnit", { meeting })}</span>
                            <Input
                              aria-label={t("dialog.packages.off")}
                              inputMode="numeric"
                              value={row.off}
                              onChange={(e) => set({ off: e.target.value })}
                              aria-invalid={problem === "discount"}
                              className="ml-auto h-9 w-12 px-2 text-center tabular-nums"
                            />
                            <span className="text-sm text-muted-foreground">{t("dialog.packages.offUnit")}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-9"
                              onClick={() => setDraft({ ...draft, packages: draft.packages.filter((_, i) => i !== index) })}
                              aria-label={t("dialog.packages.remove")}
                            >
                              <X aria-hidden />
                            </Button>
                          </div>
                          <p className={cn("mt-1.5 text-[0.8125rem] leading-5", problem ? "text-destructive" : "text-muted-foreground")}>
                            {problem
                              ? problemText(problem)
                              : t("dialog.packages.sum", { each: formatCents(each), total: formatCents(each * offer.lessons) })}
                          </p>
                        </div>
                      )
                    })}
                    {draft.packages.length < MAX_OFFERS && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            packages: [...draft.packages, { lessons: String([5, 10, 20].find((n) => !offers.some((o) => o.lessons === n)) ?? 4), off: "0" }],
                          })
                        }
                      >
                        <Plus aria-hidden />
                        {t("dialog.packages.add")}
                      </Button>
                    )}
                  </fieldset>
                )}

                <div className="space-y-2">
                  <Label htmlFor="service-description">
                    {t.rich("dialog.description", {
                      optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span>,
                    })}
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
                      {t("dialog.trial.label", { client })}
                      {!pro && <Badge variant="brand">Pro</Badge>}
                    </Label>
                    <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                      {pro
                        ? t("dialog.trial.text")
                        : t.rich("dialog.trial.needsPro", {
                            link: (chunks) => (
                              <Link href="/billing" className="font-medium text-brand underline-offset-4 hover:underline">
                                {chunks}
                              </Link>
                            ),
                          })}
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
                    {common("actions.remove")}
                  </Button>
                ) : (
                  <span />
                )}
                <Button variant="pen" onClick={save} disabled={pending || nameInvalid || priceInvalid || packagesInvalid}>
                  {pending && <LoaderCircle className="animate-spin" aria-hidden />}
                  {pending ? common("actions.saving") : common("actions.save")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && !pending && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("remove.title", { name: removing?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("remove.text")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("remove.keep")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void remove()
              }}
              disabled={pending}
            >
              {pending ? t("remove.removing") : common("actions.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
