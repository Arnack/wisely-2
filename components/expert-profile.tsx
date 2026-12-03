"use client"

import { useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LoaderCircle, Plus, X } from "lucide-react"
import { initials } from "@/lib/format"
import { MIN_PAID_SESSION_CENTS, formatCents } from "@/lib/payouts"
import { cn } from "@/lib/utils"
import {
  EXPERT_FIELDS,
  LANGUAGES,
  LEVELS,
  LEVEL_LABELS,
  capitalise,
  fieldWords,
  isExpertField,
  levelShort,
  parseVideoUrl,
  readSpeaks,
  videoWatchUrl,
  type ExpertField,
  type Level,
  type Spoken,
} from "@/lib/expert-field"

interface ExpertProfileData {
  id: string
  user_id: string
  title: string
  description: string | null
  expertise_areas: string[]
  hourly_rate: number | null
  subscription_type: "free" | "premium"
  is_available: boolean
  rating: number
  total_reviews: number
  created_at: string
  updated_at: string
  field: string
  teaches: string[] | null
  speaks: unknown
  video_host: string | null
  video_id: string | null
  trial_price_cents: number | null
  users: {
    id: string
    email: string
    full_name: string
    avatar_url: string | null
    created_at: string
  }
}

interface ExpertProfileProps {
  expertProfile: ExpertProfileData
}

/** A removable chip. */
function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Badge variant="secondary" className="gap-1 py-1 pl-2.5 pr-1 text-[0.8125rem]">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${label}`}
        className="rounded-[4px] p-0.5 text-muted-foreground transition-colors hover:bg-destructive-soft hover:text-destructive-soft-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X aria-hidden />
      </button>
    </Badge>
  )
}

/** A free-text field with suggestions, and an Add button. Enter adds too. */
function AddField({
  id,
  label,
  suggestions,
  placeholder,
  onAdd,
}: {
  id: string
  label: string
  suggestions: string[]
  placeholder: string
  onAdd: (value: string) => void
}) {
  const [value, setValue] = useState("")
  const add = () => {
    const clean = value.trim().replace(/\s+/g, " ")
    if (!clean) return
    onAdd(clean.slice(0, 40))
    setValue("")
  }
  return (
    <div className="flex gap-2">
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <Input
        id={id}
        list={`${id}-suggestions`}
        value={value}
        placeholder={placeholder}
        maxLength={40}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            add()
          }
        }}
      />
      <datalist id={`${id}-suggestions`}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <Button type="button" variant="outline" onClick={add} disabled={!value.trim()} className="shrink-0">
        <Plus aria-hidden />
        Add
      </Button>
    </div>
  )
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function ExpertProfile({ expertProfile }: ExpertProfileProps) {
  const [isLoading, setIsLoading] = useState(false)

  const [formData, setFormData] = useState({
    full_name: expertProfile.users.full_name,
    title: expertProfile.title,
    description: expertProfile.description || "",
    hourly_rate: expertProfile.hourly_rate || 0,
    expertise_areas: expertProfile.expertise_areas,
    is_available: expertProfile.is_available,
    field: (isExpertField(expertProfile.field) ? expertProfile.field : "languages") as ExpertField,
    teaches: expertProfile.teaches ?? [],
    speaks: readSpeaks(expertProfile.speaks),
  })
  const [videoInput, setVideoInput] = useState(videoWatchUrl(expertProfile.video_host, expertProfile.video_id))
  const [newSpoken, setNewSpoken] = useState<{ language: string; level: Level | "" }>({ language: "", level: "" })
  // A trial: off, or a price in dollars (0 = free).
  const [trialOn, setTrialOn] = useState(expertProfile.trial_price_cents !== null)
  const [trialDollars, setTrialDollars] = useState(
    expertProfile.trial_price_cents !== null ? String(expertProfile.trial_price_cents / 100) : "0",
  )

  const supabase = createClient()
  const { toast } = useToast()
  const words = fieldWords(formData.field)
  const tutor = formData.field === "languages"
  const video = videoInput.trim() ? parseVideoUrl(videoInput) : null
  const videoInvalid = videoInput.trim() !== "" && video === null
  const trialCents = Math.round((Number(trialDollars) || 0) * 100)
  // Free, or at least the least a paid booking may cost.
  const trialInvalid =
    trialOn &&
    (!/^\d+(\.\d{1,2})?$/.test(trialDollars.trim()) ||
      (trialCents !== 0 && (trialCents < MIN_PAID_SESSION_CENTS || trialCents > 100000)))

  const handleSave = async () => {
    if (trialInvalid) {
      toast({
        title: "Check the trial price",
        description: `Make it free (0) or at least ${formatCents(MIN_PAID_SESSION_CENTS)}.`,
        variant: "destructive",
      })
      return
    }
    if (videoInvalid) {
      toast({
        title: "Check the video link",
        description: "Paste a link to a YouTube or Vimeo video, or leave it empty.",
        variant: "destructive",
      })
      return
    }
    setIsLoading(true)
    try {
      const { error: userError } = await supabase
        .from("users")
        .update({
          full_name: formData.full_name,
          updated_at: new Date().toISOString(),
        })
        .eq("id", expertProfile.user_id)

      if (userError) throw userError

      const { error: profileError } = await supabase
        .from("expert_profiles")
        .update({
          title: formData.title,
          description: formData.description,
          hourly_rate: formData.hourly_rate,
          expertise_areas: formData.expertise_areas,
          is_available: formData.is_available,
          field: formData.field,
          teaches: formData.teaches,
          speaks: formData.speaks,
          video_host: video?.host ?? null,
          video_id: video?.id ?? null,
          trial_price_cents: trialOn ? trialCents : null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", expertProfile.user_id)

      if (profileError) throw profileError

      toast({
        title: "Profile saved",
        description: `${capitalise(words.client)}s see the new version straight away.`,
      })

      window.location.reload()
    } catch (error) {
      console.error("Error updating profile:", error)
      toast({
        title: "Couldn't save your profile",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  const addTag = (tag: string) =>
    setFormData((prev) =>
      prev.expertise_areas.some((t) => same(t, tag)) ? prev : { ...prev, expertise_areas: [...prev.expertise_areas, tag] },
    )
  const removeTag = (tag: string) =>
    setFormData((prev) => ({ ...prev, expertise_areas: prev.expertise_areas.filter((t) => t !== tag) }))

  const addTaught = (language: string) =>
    setFormData((prev) =>
      prev.teaches.some((t) => same(t, language)) || prev.teaches.length >= 8
        ? prev
        : { ...prev, teaches: [...prev.teaches, language] },
    )
  const removeTaught = (language: string) =>
    setFormData((prev) => ({ ...prev, teaches: prev.teaches.filter((t) => t !== language) }))

  const addSpoken = () => {
    const language = newSpoken.language.trim().replace(/\s+/g, " ").slice(0, 40)
    if (!language || !newSpoken.level) return
    const entry: Spoken = { language, level: newSpoken.level }
    setFormData((prev) =>
      prev.speaks.length >= 8
        ? prev
        : // A language added again replaces its level.
          { ...prev, speaks: [...prev.speaks.filter((s) => !same(s.language, language)), entry] },
    )
    setNewSpoken({ language: "", level: "" })
  }
  const removeSpoken = (language: string) =>
    setFormData((prev) => ({ ...prev, speaks: prev.speaks.filter((s) => s.language !== language) }))

  return (
    <div className="space-y-6">
      {/* What they do: it decides the words the site uses with their students or clients */}
      <Card>
        <CardHeader>
          <CardTitle>What you offer</CardTitle>
          <CardDescription>
            This sets how your page speaks: lessons and students for tutors, sessions and clients for everyone else.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset>
            <legend className="sr-only">What you offer</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {EXPERT_FIELDS.map((option) => {
                const active = formData.field === option.value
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
                      name="field"
                      value={option.value}
                      checked={active}
                      onChange={() => setFormData((prev) => ({ ...prev, field: option.value }))}
                      className="sr-only"
                    />
                    <span className="font-medium">{option.label}</span>
                    <span className={cn("mt-1 text-[0.8125rem] leading-5", !active && "text-muted-foreground")}>
                      {option.hint}
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        </CardContent>
      </Card>

      {/* What students or clients read */}
      <Card>
        <CardHeader>
          <CardTitle>About you</CardTitle>
          <CardDescription>Your name, title, bio and rate, as shown on your public page.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center gap-4">
            <Avatar className="size-16 text-lg">
              <AvatarImage src={expertProfile.users.avatar_url || ""} alt="" />
              <AvatarFallback>{initials(formData.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="type-h3 truncate">{formData.full_name}</p>
              <p className="truncate text-sm text-muted-foreground">{expertProfile.users.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="full_name">Full name</Label>
              <Input
                id="full_name"
                autoComplete="name"
                value={formData.full_name}
                onChange={(e) => setFormData((prev) => ({ ...prev, full_name: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="title">Headline</Label>
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
                placeholder={words.titleExample}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">About you</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder={
                tutor
                  ? "How you teach, who you teach best, and what a first lesson with you looks like."
                  : "What you have done, and what you can help someone with."
              }
              rows={5}
            />
          </div>

          <div className="space-y-2 md:max-w-xs">
            <Label htmlFor="hourly_rate">Hourly rate (USD)</Label>
            <div className="relative">
              <span
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
              >
                $
              </span>
              <Input
                id="hourly_rate"
                type="number"
                inputMode="numeric"
                min="0"
                step="5"
                value={formData.hourly_rate}
                onChange={(e) => setFormData((prev) => ({ ...prev, hourly_rate: parseInt(e.target.value) || 0 }))}
                className="pl-7 tabular-nums"
              />
            </div>
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">
              A {words.meeting}&apos;s price follows its length: 30 minutes costs half.
            </p>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="is_available">Take new bookings</Label>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                {formData.is_available
                  ? `You appear in search and ${words.client}s can request a time.`
                  : "You are hidden from search and nobody can book you."}
              </p>
            </div>
            <Switch
              id="is_available"
              checked={formData.is_available}
              onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, is_available: checked }))}
            />
          </div>
        </CardContent>
      </Card>

      {/* Languages: for tutors */}
      {tutor && (
        <Card>
          <CardHeader>
            <CardTitle>Languages</CardTitle>
            <CardDescription>Students search by the language they want to learn.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <p className="text-sm font-medium">You teach</p>
              {formData.teaches.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {formData.teaches.map((language) => (
                    <li key={language}>
                      <Chip label={language} onRemove={() => removeTaught(language)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Add at least one, so students can find you.</p>
              )}
              <AddField
                id="teaches"
                label="Add a language you teach"
                placeholder="For example, English"
                suggestions={LANGUAGES.filter((l) => !formData.teaches.some((t) => same(t, l)))}
                onAdd={addTaught}
              />
            </div>

            <div className="space-y-3 border-t pt-6">
              <p className="text-sm font-medium">You speak</p>
              {formData.speaks.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {formData.speaks.map((s) => (
                    <li key={s.language}>
                      <Chip label={`${s.language} · ${levelShort(s.level)}`} onRemove={() => removeSpoken(s.language)} />
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Label htmlFor="speaks-language" className="sr-only">
                  Language
                </Label>
                <Input
                  id="speaks-language"
                  list="speaks-suggestions"
                  placeholder="Language"
                  maxLength={40}
                  value={newSpoken.language}
                  onChange={(e) => setNewSpoken((prev) => ({ ...prev, language: e.target.value }))}
                  className="sm:flex-1"
                />
                <datalist id="speaks-suggestions">
                  {LANGUAGES.map((l) => (
                    <option key={l} value={l} />
                  ))}
                </datalist>
                <Select
                  value={newSpoken.level}
                  onValueChange={(level) => setNewSpoken((prev) => ({ ...prev, level: level as Level }))}
                >
                  <SelectTrigger aria-label="Level" className="sm:w-56">
                    <SelectValue placeholder="Level" />
                  </SelectTrigger>
                  <SelectContent>
                    {LEVELS.map((level) => (
                      <SelectItem key={level} value={level}>
                        {LEVEL_LABELS[level]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  onClick={addSpoken}
                  disabled={!newSpoken.language.trim() || !newSpoken.level}
                  className="shrink-0"
                >
                  <Plus aria-hidden />
                  Add
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Trial */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <CardTitle>Trial {words.meeting}</CardTitle>
              <CardDescription>
                A new {words.client}&apos;s first booking with you, at a price of your own. Later bookings are at your
                hourly rate.
              </CardDescription>
            </div>
            <Switch id="trial" checked={trialOn} onCheckedChange={setTrialOn} aria-label={`Offer a trial ${words.meeting}`} />
          </div>
        </CardHeader>
        {trialOn && (
          <CardContent className="space-y-2">
            <Label htmlFor="trial_price">Trial price (USD)</Label>
            <div className="relative md:max-w-xs">
              <span
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
              >
                $
              </span>
              <Input
                id="trial_price"
                inputMode="decimal"
                value={trialDollars}
                onChange={(e) => setTrialDollars(e.target.value)}
                aria-invalid={trialInvalid}
                aria-describedby="trial-help"
                className="pl-7 tabular-nums"
              />
            </div>
            <p
              id="trial-help"
              className={cn("text-[0.8125rem] leading-5", trialInvalid ? "text-destructive" : "text-muted-foreground")}
            >
              {trialInvalid
                ? `Make it free (0) or at least ${formatCents(MIN_PAID_SESSION_CENTS)}.`
                : trialCents === 0
                  ? `Free: no card is asked for, and nothing is paid for that ${words.meeting}.`
                  : `The whole first booking costs ${formatCents(trialCents)}, whatever its length, and your usual fee applies.`}
            </p>
          </CardContent>
        )}
      </Card>

      {/* Tags */}
      <Card>
        <CardHeader>
          <CardTitle>{tutor ? "What you help with" : "Expertise"}</CardTitle>
          <CardDescription>
            {tutor
              ? "Exams, goals and kinds of lessons. Students filter by these."
              : "Clients filter by these when they search."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {formData.expertise_areas.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {formData.expertise_areas.map((tag) => (
                <li key={tag}>
                  <Chip label={tag} onRemove={() => removeTag(tag)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing added yet.</p>
          )}
          <AddField
            id="tags"
            label="Add a tag"
            placeholder={`For example, ${words.tags[0]}`}
            suggestions={words.tags.filter((t) => !formData.expertise_areas.some((a) => same(a, t)))}
            onAdd={addTag}
          />
        </CardContent>
      </Card>

      {/* Video */}
      <Card>
        <CardHeader>
          <CardTitle>Introduction video</CardTitle>
          <CardDescription>
            Optional. A minute or two on YouTube or Vimeo, shown at the top of your page.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="video">Link to the video</Label>
          <Input
            id="video"
            type="url"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…"
            value={videoInput}
            onChange={(e) => setVideoInput(e.target.value)}
            aria-invalid={videoInvalid}
            aria-describedby="video-help"
          />
          <p
            id="video-help"
            className={cn("text-[0.8125rem] leading-5", videoInvalid ? "text-destructive" : "text-muted-foreground")}
          >
            {videoInvalid
              ? "That is not a YouTube or Vimeo video link."
              : "The video must be public or unlisted for it to play on your page."}
          </p>
        </CardContent>
      </Card>

      {/* Account facts */}
      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="type-overline">Plan</dt>
              <dd className="mt-1.5">
                <Badge variant={expertProfile.subscription_type === "premium" ? "brand" : "secondary"}>
                  {expertProfile.subscription_type === "premium" ? "Pro" : "Free"}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="type-overline">Member since</dt>
              <dd className="mt-1.5 font-medium">
                {new Date(expertProfile.users.created_at).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* Save: changes above are not kept until this is pressed */}
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-between gap-4 rounded-xl border bg-card p-3 pl-4 shadow-up md:bottom-4">
        <p className="text-sm text-muted-foreground">Changes are saved only when you press Save.</p>
        <Button variant="pen" onClick={handleSave} disabled={isLoading} className="shrink-0">
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </div>
  )
}
