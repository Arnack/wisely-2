"use client"

import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { AvatarEditor } from "@/components/avatar-editor"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Check, Copy, ExternalLink, LoaderCircle, Plus, X } from "lucide-react"
import { initials } from "@/lib/format"
import { BRAND } from "@/lib/brand"
import { dateLocale } from "@/lib/i18n"
import { languageName, levelShortText } from "@/lib/i18n-format"
import { looksLikeHandle } from "@/lib/scheduling"
import { cn } from "@/lib/utils"
import {
  EXPERT_FIELDS,
  LANGUAGES,
  LEVELS,
  fieldArgs,
  isExpertField,
  parseVideoUrl,
  readSpeaks,
  videoWatchUrl,
  type ExpertField,
  type Level,
  type Spoken,
  isTutorField,
  offeredField,
} from "@/lib/expert-field"

interface ExpertProfileData {
  id: string
  user_id: string
  title: string
  description: string | null
  expertise_areas: string[]
  subscription_type: "free" | "premium"
  is_available: boolean
  /** The path of the booking page: speakpick.com/<handle>. */
  handle: string
  /** Shown in the public directory. */
  listed: boolean
  /** Reviews and rating kept off the public pages. Counts only while on Pro. */
  reviews_hidden?: boolean | null
  rating: number
  total_reviews: number
  created_at: string
  updated_at: string
  field: string
  teaches: string[] | null
  speaks: unknown
  video_host: string | null
  video_id: string | null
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

/**
 * The tags the editor offers for each field, as the keys of their messages
 * (`editor.tags.suggested` in profile.json). The one picked is saved as the
 * text the person sees.
 */
const SUGGESTED_TAGS = {
  languages: [
    "editor.tags.suggested.languages.conversationPractice",
    "editor.tags.suggested.languages.businessEnglish",
    "editor.tags.suggested.languages.ielts",
    "editor.tags.suggested.languages.toefl",
    "editor.tags.suggested.languages.cambridgeExams",
    "editor.tags.suggested.languages.grammar",
    "editor.tags.suggested.languages.pronunciation",
    "editor.tags.suggested.languages.forBeginners",
    "editor.tags.suggested.languages.forChildren",
    "editor.tags.suggested.languages.jobInterviews",
    "editor.tags.suggested.languages.writing",
    "editor.tags.suggested.languages.travel",
  ],
  tutoring: [
    "editor.tags.suggested.tutoring.examPreparation",
    "editor.tags.suggested.tutoring.homeworkHelp",
    "editor.tags.suggested.tutoring.forChildren",
    "editor.tags.suggested.tutoring.forAdults",
    "editor.tags.suggested.tutoring.forBeginners",
    "editor.tags.suggested.tutoring.schoolProgramme",
    "editor.tags.suggested.tutoring.universityLevel",
    "editor.tags.suggested.tutoring.maths",
    "editor.tags.suggested.tutoring.physics",
    "editor.tags.suggested.tutoring.chemistry",
    "editor.tags.suggested.tutoring.programming",
    "editor.tags.suggested.tutoring.music",
  ],
  coaching: [
    "editor.tags.suggested.coaching.careerChange",
    "editor.tags.suggested.coaching.interviewPreparation",
    "editor.tags.suggested.coaching.leadership",
    "editor.tags.suggested.coaching.publicSpeaking",
    "editor.tags.suggested.coaching.productivity",
    "editor.tags.suggested.coaching.mentoring",
    "editor.tags.suggested.coaching.cvReview",
    "editor.tags.suggested.coaching.portfolioReview",
    "editor.tags.suggested.coaching.wellbeing",
    "editor.tags.suggested.coaching.sport",
  ],
  consulting: [
    "editor.tags.suggested.consulting.codeReview",
    "editor.tags.suggested.consulting.systemDesign",
    "editor.tags.suggested.consulting.architecture",
    "editor.tags.suggested.consulting.cloud",
    "editor.tags.suggested.consulting.data",
    "editor.tags.suggested.consulting.security",
    "editor.tags.suggested.consulting.startups",
    "editor.tags.suggested.consulting.business",
    "editor.tags.suggested.consulting.marketing",
    "editor.tags.suggested.consulting.finance",
    "editor.tags.suggested.consulting.legal",
    "editor.tags.suggested.consulting.design",
  ],
  it: [
    "editor.tags.suggested.it.codeReview",
    "editor.tags.suggested.it.systemDesign",
    "editor.tags.suggested.it.architecture",
    "editor.tags.suggested.it.interviewPreparation",
    "editor.tags.suggested.it.careerAdvice",
    "editor.tags.suggested.it.frontend",
    "editor.tags.suggested.it.backend",
    "editor.tags.suggested.it.devOps",
    "editor.tags.suggested.it.cloud",
    "editor.tags.suggested.it.data",
    "editor.tags.suggested.it.machineLearning",
    "editor.tags.suggested.it.security",
    "editor.tags.suggested.it.mobile",
    "editor.tags.suggested.it.startups",
  ],
  other: [
    "editor.tags.suggested.other.business",
    "editor.tags.suggested.other.design",
    "editor.tags.suggested.other.marketing",
    "editor.tags.suggested.other.finance",
    "editor.tags.suggested.other.legal",
    "editor.tags.suggested.other.careerCoaching",
    "editor.tags.suggested.other.productManagement",
    "editor.tags.suggested.other.writing",
  ],
} as const
type TagKey = (typeof SUGGESTED_TAGS)[ExpertField][number]

/** The field as the shared messages name it (`field.<value>` in common.json): the older "it" reads as consulting. */
const fieldKey = (field: ExpertField) => (field === "it" ? "consulting" : field)

/** A removable chip. */
function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useTranslations("profile")
  return (
    <Badge variant="secondary" className="gap-1 py-1 pl-2.5 pr-1 text-[0.8125rem]">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("editor.chip.remove", { label })}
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
  const common = useTranslations("common")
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
        {common("actions.add")}
      </Button>
    </div>
  )
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function ExpertProfile({ expertProfile }: ExpertProfileProps) {
  const t = useTranslations("profile")
  const common = useTranslations("common")
  const locale = useLocale()
  const [isLoading, setIsLoading] = useState(false)

  const [formData, setFormData] = useState({
    full_name: expertProfile.users.full_name,
    title: expertProfile.title,
    description: expertProfile.description || "",
    expertise_areas: expertProfile.expertise_areas,
    is_available: expertProfile.is_available,
    handle: expertProfile.handle,
    listed: expertProfile.listed,
    reviews_hidden: expertProfile.reviews_hidden === true,
    field: (isExpertField(expertProfile.field) ? offeredField(expertProfile.field) : "languages") as ExpertField,
    teaches: expertProfile.teaches ?? [],
    speaks: readSpeaks(expertProfile.speaks),
  })
  const [videoInput, setVideoInput] = useState(videoWatchUrl(expertProfile.video_host, expertProfile.video_id))
  const [newSpoken, setNewSpoken] = useState<{ language: string; level: Level | "" }>({ language: "", level: "" })
  const [copied, setCopied] = useState(false)

  const supabase = createClient()
  const { toast } = useToast()
  const { pro, client } = fieldArgs(formData.field)
  const onPro = expertProfile.subscription_type === "premium"
  const tutor = isTutorField(formData.field)
  const tagKeys: readonly TagKey[] = SUGGESTED_TAGS[formData.field]
  const suggestedTags = tagKeys.map((key) => t(key))
  const video = videoInput.trim() ? parseVideoUrl(videoInput) : null
  const videoInvalid = videoInput.trim() !== "" && video === null
  const host = new URL(BRAND.url).hostname.replace(/^www\./, "")
  const handle = formData.handle.trim().toLowerCase()
  const handleInvalid = !looksLikeHandle(handle)
  const handleChanged = handle !== expertProfile.handle

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/${expertProfile.handle}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast({ title: common("actions.copyFailed"), description: common("actions.copyByHand"), variant: "destructive" })
    }
  }

  const handleSave = async () => {
    if (handleInvalid) {
      toast({
        title: t("editor.toast.checkLink"),
        description: t("editor.link.help.invalid"),
        variant: "destructive",
      })
      return
    }
    if (videoInvalid) {
      toast({
        title: t("editor.toast.checkVideo.title"),
        description: t("editor.toast.checkVideo.text"),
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
          expertise_areas: formData.expertise_areas,
          is_available: formData.is_available,
          handle,
          listed: formData.listed,
          reviews_hidden: formData.reviews_hidden,
          field: formData.field,
          teaches: formData.teaches,
          speaks: formData.speaks,
          video_host: video?.host ?? null,
          video_id: video?.id ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", expertProfile.user_id)

      // 23505: someone has that link. 23514: the site keeps that word for itself.
      if (profileError && handleChanged && (profileError.code === "23505" || profileError.code === "23514")) {
        toast({
          title: profileError.code === "23505" ? t("editor.toast.linkTaken") : t("editor.toast.linkKept"),
          description: t("editor.toast.linkNotSaved"),
          variant: "destructive",
        })
        return
      }
      if (profileError) throw profileError

      toast({
        title: t("editor.toast.saved.title"),
        description: t("editor.toast.saved.text", { client }),
      })

      window.location.reload()
    } catch (error) {
      console.error("Error updating profile:", error)
      toast({
        title: t("editor.toast.failed.title"),
        description: t("editor.toast.failed.text"),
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
      {/* The link, and who can find it */}
      <Card>
        <CardHeader>
          <CardTitle>{t("editor.link.title")}</CardTitle>
          <CardDescription>
            {t("editor.link.text", { client })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="handle">{t("editor.link.label")}</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div
                className={cn(
                  "flex min-w-0 flex-1 items-center rounded-md border border-input bg-background text-sm focus-within:ring-2 focus-within:ring-ring",
                  handleInvalid && "border-destructive",
                )}
              >
                <span aria-hidden className="shrink-0 pl-3 text-muted-foreground">
                  {host}/
                </span>
                <input
                  id="handle"
                  value={formData.handle}
                  onChange={(e) => setFormData((prev) => ({ ...prev, handle: e.target.value.toLowerCase().replace(/\s+/g, "-") }))}
                  maxLength={30}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={handleInvalid}
                  aria-describedby="handle-help"
                  className="h-10 min-w-0 flex-1 bg-transparent pr-3 outline-none"
                />
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={copyLink} className="shrink-0">
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {copied ? common("actions.copied") : common("actions.copyLink")}
                </Button>
                <Button asChild variant="ghost" className="shrink-0">
                  <a href={`/${expertProfile.handle}`} target="_blank" rel="noreferrer">
                    <ExternalLink aria-hidden />
                    {common("actions.open")}
                  </a>
                </Button>
              </div>
            </div>
            <p
              id="handle-help"
              className={cn("text-[0.8125rem] leading-5", handleInvalid ? "text-destructive" : "text-muted-foreground")}
            >
              {handleInvalid
                ? t("editor.link.help.invalid")
                : handleChanged
                  ? t("editor.link.help.changed")
                  : t("editor.link.help.rule")}
            </p>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="is_available">{t("editor.bookings.label")}</Label>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                {formData.is_available
                  ? t("editor.bookings.on", { client })
                  : t("editor.bookings.off")}
              </p>
            </div>
            <Switch
              id="is_available"
              checked={formData.is_available}
              onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, is_available: checked }))}
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="listed">{t("editor.directory.label")}</Label>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                {formData.listed
                  ? t("editor.directory.on", { pro, brand: BRAND.name })
                  : t("editor.directory.off")}
              </p>
            </div>
            <Switch
              id="listed"
              checked={formData.listed}
              onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, listed: checked }))}
            />
          </div>

          {/* Part of Pro: without it the switch stays on, and says where Pro is. */}
          <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="reviews_shown" className="flex flex-wrap items-center gap-2">
                {t("editor.reviews.label")}
                <Badge variant="brand">Pro</Badge>
              </Label>
              <p className="mt-1 text-[0.8125rem] leading-5 text-muted-foreground">
                {!onPro
                  ? t.rich("editor.reviews.needsPro", {
                      link: (chunks) => (
                        <Link href="/billing" className="font-medium text-foreground underline underline-offset-4">
                          {chunks}
                        </Link>
                      ),
                    })
                  : formData.reviews_hidden
                    ? t("editor.reviews.off", { client })
                    : t("editor.reviews.on", { client })}
              </p>
            </div>
            <Switch
              id="reviews_shown"
              checked={!(onPro && formData.reviews_hidden)}
              disabled={!onPro}
              onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, reviews_hidden: !checked }))}
            />
          </div>
        </CardContent>
      </Card>

      {/* What they do: it decides the words the site uses with their students or clients */}
      <Card>
        <CardHeader>
          <CardTitle>{t("editor.offer.title")}</CardTitle>
          <CardDescription>
            {t("editor.offer.text")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset>
            <legend className="sr-only">{t("editor.offer.title")}</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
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
                    <span className="font-medium">{common(`field.${fieldKey(option.value)}.label`)}</span>
                    <span className={cn("mt-1 text-[0.8125rem] leading-5", !active && "text-muted-foreground")}>
                      {common(`field.${fieldKey(option.value)}.hint`)}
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
          <CardTitle>{t("editor.about.title")}</CardTitle>
          <CardDescription>{t("editor.about.text")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <AvatarEditor
            userId={expertProfile.user_id}
            name={formData.full_name}
            email={expertProfile.users.email}
            initialUrl={expertProfile.users.avatar_url}
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="full_name">{t("editor.about.name")}</Label>
              <Input
                id="full_name"
                autoComplete="name"
                value={formData.full_name}
                onChange={(e) => setFormData((prev) => ({ ...prev, full_name: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="title">{t("editor.about.headline.label")}</Label>
              <Input
                id="title"
                value={formData.title}
                onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
                placeholder={t("editor.about.headline.example", { field: formData.field })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">{t("editor.about.bio.label")}</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder={t("editor.about.bio.placeholder", { pro })}
              rows={5}
            />
          </div>

        </CardContent>
      </Card>

      {/* Languages: for tutors */}
      {tutor && (
        <Card>
          <CardHeader>
            <CardTitle>{t("editor.languages.title", { field: formData.field })}</CardTitle>
            <CardDescription>
              {t("editor.languages.text", { field: formData.field })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <p className="text-sm font-medium">{t("editor.languages.teaches.title")}</p>
              {formData.teaches.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {formData.teaches.map((language) => (
                    <li key={language}>
                      <Chip label={languageName(language, locale)} onRemove={() => removeTaught(language)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("editor.languages.teaches.empty")}</p>
              )}
              <AddField
                id="teaches"
                label={t("editor.languages.teaches.add")}
                placeholder={t("editor.languages.teaches.example")}
                suggestions={LANGUAGES.filter((l) => !formData.teaches.some((t) => same(t, l)))}
                onAdd={addTaught}
              />
            </div>

            <div className="space-y-3 border-t pt-6">
              <p className="text-sm font-medium">{t("editor.languages.speaks.title")}</p>
              {formData.speaks.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {formData.speaks.map((s) => (
                    <li key={s.language}>
                      <Chip
                        label={t("editor.languages.speaks.chip", { language: languageName(s.language, locale), level: levelShortText(common, s.level) })}
                        onRemove={() => removeSpoken(s.language)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Label htmlFor="speaks-language" className="sr-only">
                  {t("editor.languages.speaks.language")}
                </Label>
                <Input
                  id="speaks-language"
                  list="speaks-suggestions"
                  placeholder={t("editor.languages.speaks.language")}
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
                  <SelectTrigger aria-label={t("editor.languages.speaks.level")} className="sm:w-56">
                    <SelectValue placeholder={t("editor.languages.speaks.level")} />
                  </SelectTrigger>
                  <SelectContent>
                    {LEVELS.map((level) => (
                      <SelectItem key={level} value={level}>
                        {common(`level.${level}`)}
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
                  {common("actions.add")}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tags */}
      <Card>
        <CardHeader>
          <CardTitle>{t("editor.tags.title", { pro })}</CardTitle>
          <CardDescription>
            {t("editor.tags.text", { pro })}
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
            <p className="text-sm text-muted-foreground">{t("editor.tags.empty")}</p>
          )}
          <AddField
            id="tags"
            label={t("editor.tags.add")}
            placeholder={t("editor.tags.example", { field: formData.field })}
            suggestions={suggestedTags.filter((tag) => !formData.expertise_areas.some((a) => same(a, tag)))}
            onAdd={addTag}
          />
        </CardContent>
      </Card>

      {/* Video */}
      <Card>
        <CardHeader>
          <CardTitle>{t("editor.video.title")}</CardTitle>
          <CardDescription>
            {t("editor.video.text")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="video">{t("editor.video.label")}</Label>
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
              ? t("editor.video.help.invalid")
              : t("editor.video.help.rule")}
          </p>
        </CardContent>
      </Card>

      {/* Account facts */}
      <Card>
        <CardHeader>
          <CardTitle>{t("editor.account.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="type-overline">{t("editor.account.plan")}</dt>
              <dd className="mt-1.5">
                <Badge variant={expertProfile.subscription_type === "premium" ? "brand" : "secondary"}>
                  {expertProfile.subscription_type === "premium" ? "Pro" : t("editor.account.free")}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="type-overline">{t("editor.account.since")}</dt>
              <dd className="mt-1.5 font-medium">
                {new Date(expertProfile.users.created_at).toLocaleDateString(dateLocale(locale), {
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
        <p className="text-sm text-muted-foreground">{t("editor.save.hint")}</p>
        <Button variant="pen" onClick={handleSave} disabled={isLoading} className="shrink-0">
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? common("actions.saving") : common("actions.save")}
        </Button>
      </div>
    </div>
  )
}
