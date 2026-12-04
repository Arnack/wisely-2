"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { callPlaceName, safeCallUrl, type CallPlace } from "@/lib/scheduling"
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
  const words = fieldWords(field)

  const cleanLink = safeCallUrl(link)
  const linkInvalid = place === "link" && cleanLink === null

  const save = async () => {
    if (linkInvalid) {
      toast({ title: "Check the link", description: "It has to start with https://", variant: "destructive" })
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

      toast({ title: "Saved", description: `New bookings are held ${place === "link" ? `on ${callPlaceName(cleanLink)}` : `in the ${BRAND.name} room`}.` })
      router.refresh()
    } catch (error) {
      console.error("Could not save the meeting place", error)
      toast({ title: "Couldn't save", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
    } finally {
      setPending(false)
    }
  }

  const options: { value: CallPlace; label: string; hint: string }[] = [
    { value: "room", label: `${BRAND.name} room`, hint: "A live video room built into the site. Nothing to install, no account needed to join." },
    { value: "link", label: "My own link", hint: "Zoom, Google Meet, Teams or anything else you already use." },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle>Where you meet, and how to reach you</CardTitle>
        <CardDescription>
          {capitalise(words.client)}s see this once their booking is confirmed, never before.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{capitalise(words.meeting)}s are held</legend>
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
            <Label htmlFor="call-link">Your link</Label>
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
              {linkInvalid
                ? "Paste a link that starts with https://"
                : "The same link is used for every booking. You can give a single booking a different one from your schedule."}
            </p>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="contact-note">
              How to reach you <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="contact-note"
              rows={3}
              maxLength={300}
              placeholder="Telegram @name, WhatsApp +…, or the email you answer fastest"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pay-note">
              How to pay you directly <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="pay-note"
              rows={3}
              maxLength={500}
              placeholder="For lessons paid directly: bank transfer, PayPal, when to pay"
              value={pay}
              onChange={(e) => setPay(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button variant="outline" onClick={save} disabled={pending}>
            {pending && <LoaderCircle className="animate-spin" aria-hidden />}
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
