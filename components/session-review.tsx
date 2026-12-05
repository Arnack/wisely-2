"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { LoaderCircle, Pencil, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

export interface Review {
  rating: number
  comment: string | null
}

// The word for each number of stars, as its message is named; none for no stars.
const WORDS = ["", "poor", "fair", "good", "veryGood", "excellent"] as const
const COMMENT_MAX = 2000

/** Five stars, the first `value` filled. Decorative: say the number in text next to it. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("size-4", n <= value ? "fill-star text-star" : "text-muted-foreground/40")} />
      ))}
    </span>
  )
}

/**
 * The client's review of a session that has taken place: leave one, or read
 * and change the one already left. The database checks that it is their
 * session and that it happened.
 */
export function SessionReview({
  appointmentId,
  expertName,
  initial,
  meeting = "session",
}: {
  appointmentId: string
  /** The expert's first name, or words for them ("the tutor"). */
  expertName: string
  initial: Review | null
  /** "lesson" or "session" */
  meeting?: string
}) {
  const t = useTranslations("card.review")
  const common = useTranslations("common")
  const [saved, setSaved] = useState<Review | null>(initial)
  const [editing, setEditing] = useState(false)
  const [rating, setRating] = useState(initial?.rating ?? 0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState(initial?.comment ?? "")
  const [pending, setPending] = useState(false)
  const { toast } = useToast()
  const router = useRouter()

  const word = (stars: number) => {
    const name = WORDS[stars]
    return name ? t(`word.${name}`) : ""
  }

  if (saved && !editing) {
    return (
      <div className="space-y-1.5 border-t pt-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Stars value={saved.rating} />
          <span className="font-medium">{t("rated", { meeting, rating: saved.rating })}</span>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t("change")}
          </Button>
        </div>
        {saved.comment && <p className="max-w-prose leading-6 text-muted-foreground">{saved.comment}</p>}
      </div>
    )
  }

  const send = async () => {
    if (rating < 1) return
    setPending(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase.rpc("review_submit", {
        p_appointment_id: appointmentId,
        p_rating: rating,
        p_comment: comment.trim() || null,
      })
      if (error) {
        toast({
          title: t("failed.title"),
          description:
            error.code === "55000"
              ? t("failed.tooEarly", { meeting })
              : t("failed.notSaved"),
          variant: "destructive",
        })
        return
      }
      const stored = (data ?? {}) as Partial<Review>
      setSaved({ rating: stored.rating ?? rating, comment: stored.comment ?? null })
      setEditing(false)
      toast({ title: t("saved.title"), description: t("saved.text", { name: expertName }) })
      router.refresh()
    } catch {
      toast({
        title: t("failed.title"),
        description: t("failed.connection"),
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  const shown = hover || rating
  const groupId = `review-${appointmentId}`

  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p id={groupId} className="text-sm font-medium">
          {t("question", { meeting, name: expertName })}
        </p>
        <div role="radiogroup" aria-labelledby={groupId} className="flex items-center" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={t("star", { rating: n, word: word(n) })}
              className="rounded-md p-1 outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring"
              onMouseEnter={() => setHover(n)}
              onFocus={() => setHover(n)}
              onBlur={() => setHover(0)}
              onClick={() => setRating(n)}
            >
              <Star className={cn("size-6", n <= shown ? "fill-star text-star" : "text-muted-foreground/40")} aria-hidden />
            </button>
          ))}
        </div>
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {word(shown)}
        </span>
      </div>

      {rating > 0 && (
        <div className="space-y-2">
          <Label htmlFor={`${groupId}-comment`}>{t("comment.label")}</Label>
          <Textarea
            id={`${groupId}-comment`}
            value={comment}
            maxLength={COMMENT_MAX}
            rows={3}
            placeholder={t("comment.placeholder")}
            onChange={(event) => setComment(event.target.value)}
          />
          <p className="text-[0.8125rem] leading-5 text-muted-foreground">{t("comment.shown", { name: expertName })}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={send} disabled={pending}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden />}
              {saved ? t("save") : t("send")}
            </Button>
            {saved && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setRating(saved.rating)
                  setComment(saved.comment ?? "")
                  setEditing(false)
                }}
              >
                {common("actions.cancel")}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
