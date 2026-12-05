"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { BRAND } from "@/lib/brand"
import { fieldArgs } from "@/lib/expert-field"
import { callPlaceText } from "@/lib/i18n-format"
import { safeCallUrl, type CallPlace } from "@/lib/scheduling"
import { cn } from "@/lib/utils"

interface MeetingPlaceProps {
  expertId: string
  field: string
  initialPlace: CallPlace
  initialLink: string
  initialContact: string
  initialPay: string
}

/**
 * Where lessons are held (the room on this site, or a link of the expert's
 * own), and what a client is told once they are booked: how to reach the
 * expert, and how to pay them when a lesson is settled directly.
 */
export function MeetingPlace({ expertId, field, initialPlace, initialLink, initialContact, initialPay }: MeetingPlaceProps) {
  const [place, setPlace] = useState<CallPlace>(initialPlace)
  const [link, setLink] = useState(initialLink)
  const [contact, setContact] = useState(initialContact)
  const [pay, setPay] = useState(initialPay)
  const [pending, setPending] = useState(false)
  const supabase = createClient()
  const router = useRouter()
  const { toast } = useToast()
  const t = useTranslations("offer.place")
  const common = useTranslations("common")
  const { meeting, client } = fieldArgs(field)

  const cleanLink = safeCallUrl(link)
  const linkInvalid = place === "link" && cleanLink === null

  const save = async () => {
    if (linkInvalid) {
      toast({ title: t("checkLink.title"), description: t("checkLink.text"), variant: "destructive" })
      return
    }
    setPending(true)
    try {
      const values = {
        // A link that is kept while the room is in use stays ready for switching back.
        call_link: cleanLink,
        contact_note: contact.trim().slice(0, 300),
        pay_note: pay.trim().slice(0, 500),
      }
      const { data: updated, error: updateError } = await supabase
        .from("expert_private")
        .update(values)
        .eq("expert_id", expertId)
        .select("expert_id")
      if (updateError) throw updateError
      if (!updated || updated.length === 0) {
        const { error: insertError } = await supabase.from("expert_private").insert({ expert_id: expertId, ...values })
        if (insertError) throw insertError
      }

      const { error: placeError } = await supabase.from("expert_profiles").update({ call_place: place }).eq("id", expertId)
      if (placeError) throw placeError

      toast({
        title: common("actions.saved"),
        description: place === "link" ? t("saved.link", { place: callPlaceText(common, cleanLink) }) : t("saved.room", { brand: BRAND.name }),
      })
      router.refresh()
    } catch (error) {
      console.error("Could not save the meeting place", error)
      toast({ title: t("failed.title"), description: t("failed.text"), variant: "destructive" })
    } finally {
      setPending(false)
    }
  }

  const options: { value: CallPlace; label: string; hint: string }[] = [
    { value: "room", label: t("options.room.label", { brand: BRAND.name }), hint: t("options.room.hint") },
    { value: "link", label: t("options.link.label"), hint: t("options.link.hint") },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("text", { client })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("held", { meeting })}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {options.map((option) => {
              const active = place === option.value
              return (
                <label
                  key={option.value}
                  className={cn(
                    "flex cursor-pointer flex-col rounded-lg border p-4 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                    active ? "border-brand bg-brand-soft text-brand-soft-foreground" : "hover:border-input",
                  )}
                >
                  <input
                    type="radio"
                    name="call-place"
                    checked={active}
                    onChange={() => setPlace(option.value)}
                    className="sr-only"
                  />
                  <span className="font-medium">{option.label}</span>
                  <span className={cn("mt-1 text-[0.8125rem] leading-5", !active && "text-muted-foreground")}>{option.hint}</span>
                </label>
              )
            })}
          </div>
        </fieldset>

        {place === "link" && (
          <div className="space-y-2">
            <Label htmlFor="call-link">{t("link.label")}</Label>
            <Input
              id="call-link"
              type="url"
              inputMode="url"
              placeholder="https://zoom.us/j/…"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              aria-invalid={linkInvalid}
              aria-describedby="call-link-help"
            />
            <p
              id="call-link-help"
              className={cn("text-[0.8125rem] leading-5", linkInvalid ? "text-destructive" : "text-muted-foreground")}
            >
              {linkInvalid ? t("link.invalid") : t("link.help")}
            </p>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="contact-note">
              {t.rich("contact.label", {
                optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span>,
              })}
            </Label>
            <Textarea
              id="contact-note"
              rows={3}
              maxLength={300}
              placeholder={t("contact.placeholder")}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-note">
              {t.rich("pay.label", {
                optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span>,
              })}
            </Label>
            <Textarea
              id="pay-note"
              rows={3}
              maxLength={500}
              placeholder={t("pay.placeholder")}
              value={pay}
              onChange={(e) => setPay(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button variant="outline" onClick={save} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden />}
            {pending ? common("actions.saving") : common("actions.save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
