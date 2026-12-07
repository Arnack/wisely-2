import Link from "next/link"
import { getLocale, getTranslations } from "next-intl/server"
import { Star } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { BookingFlow } from "@/components/booking-flow"
import { Stars } from "@/components/session-review"
import type { BookingPageData } from "@/lib/booking-page-server"
import { emailConfigured } from "@/lib/email"
import { fieldArgs, isTutorField, readSpeaks, videoEmbedUrl } from "@/lib/expert-field"
import { firstName, initials } from "@/lib/format"
import { dateLocale } from "@/lib/i18n"
import { languageName } from "@/lib/i18n-format"

/**
 * An expert's booking page: who they are, and the one panel that books them.
 * On a phone the panel comes straight after the name, before the long read.
 */
export async function BookingPage({ data, serviceId }: { data: BookingPageData; serviceId: string | null }) {
  const [t, common, locale] = await Promise.all([getTranslations("booking.page"), getTranslations("common"), getLocale()])
  // Emails about bookings go out only where a mail service is set up; the page must not promise one otherwise.
  const emails = emailConfigured()
  const { expert, services, reviews, takesPayment, viewer, ownPackages } = data
  const field = fieldArgs(expert.field)
  const tutor = isTutorField(expert.field)
  const teaches = tutor ? expert.teaches : []
  const speaks = tutor ? readSpeaks(expert.speaks) : []
  const video = videoEmbedUrl(expert.video_host, expert.video_id)
  const name = expert.name || common("pro.yourCapital", field)
  const first = firstName(expert.name) || common("pro.the", field)

  return (
    <div className="space-y-6 md:space-y-8">
      {viewer?.owner && (
        <p role="status" className="rounded-lg bg-brand-soft p-3.5 text-sm text-brand-soft-foreground">
          {t.rich("ownerNote", {
            client: field.client,
            link: (chunks) => (
              <Link href="/expert/profile" className="font-medium underline underline-offset-4">
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}

      <header className="flex items-start gap-4 sm:gap-5">
        <Avatar className="size-16 text-lg sm:size-20 sm:text-xl">
          <AvatarImage src={expert.avatar_url || ""} alt="" />
          <AvatarFallback>{initials(expert.name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 space-y-2">
          <div>
            <h1 className="type-h1 text-balance">{name}</h1>
            {expert.title && <p className="text-muted-foreground">{expert.title}</p>}
            {teaches.length > 0 && (
              <p className="mt-1 text-sm">
                <span className="text-muted-foreground">{t("teaches")} </span>
                <span className="font-medium">{teaches.map((language) => languageName(language, locale)).join(", ")}</span>
              </p>
            )}
          </div>
          {(expert.total_reviews > 0 || expert.pro) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
              {expert.total_reviews > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Star className="size-4 fill-star text-star" aria-hidden />
                  <span className="font-medium">{expert.rating.toFixed(1)}</span>
                  <span className="text-muted-foreground">({t("reviewCount", { count: expert.total_reviews })})</span>
                </span>
              )}
              {expert.pro && <Badge variant="brand">Pro</Badge>}
            </div>
          )}
        </div>
      </header>

      {/* Booking: the one panel that asks for action */}
      <section id="book" aria-label={t("bookLabel", { name: first })} className="panel-action scroll-mt-20 overflow-hidden">
        <BookingFlow
          expert={{
            id: expert.id,
            name: first,
            fullName: expert.name,
            field: expert.field,
            confirmMode: expert.confirm_mode,
            isAvailable: expert.is_available,
            horizonDays: expert.horizon_days,
            callPlace: expert.call_place,
          }}
          services={services}
          initialServiceId={serviceId}
          takesPayment={takesPayment}
          viewer={viewer ? { name: viewer.name, email: viewer.email, owner: viewer.owner } : null}
          emails={emails}
          ownPackages={ownPackages}
        />
      </section>

      {/* Who they are, and what others said */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start lg:gap-16">
        <article className="space-y-8">
          {video && (
            <section aria-label={t("videoLabel")}>
              <div className="aspect-video overflow-hidden rounded-xl border bg-muted">
                <iframe
                  src={video}
                  title={t("videoTitle", { name })}
                  className="size-full"
                  loading="lazy"
                  allow="encrypted-media; picture-in-picture; fullscreen"
                  referrerPolicy="strict-origin-when-cross-origin"
                  sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                />
              </div>
            </section>
          )}

          {expert.description && (
            <section aria-labelledby="about">
              <h2 id="about" className="type-h3">
                {t("about")}
              </h2>
              <p className="mt-2 max-w-prose whitespace-pre-line text-[1.0625rem] leading-7">{expert.description}</p>
            </section>
          )}

          {speaks.length > 0 && (
            <section aria-labelledby="speaks">
              <h2 id="speaks" className="type-h3">
                {t("speaks")}
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {speaks.map((s) => (
                  <li key={s.language}>
                    <Badge variant="secondary" className="gap-1.5 px-2.5 py-1 text-[0.8125rem]">
                      {languageName(s.language, locale)}
                      {/* A level is written the same everywhere (C1); only "native" is a word. */}
                      <span className="font-normal text-muted-foreground">{s.level === "native" ? t("native") : s.level.toUpperCase()}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {expert.expertise_areas.length > 0 && (
            <section aria-labelledby="expertise">
              <h2 id="expertise" className="type-h3">
                {tutor ? t("helpsWith") : t("expertise")}
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {expert.expertise_areas.map((area) => (
                  <li key={area}>
                    <Badge variant="secondary" className="px-2.5 py-1 text-[0.8125rem]">
                      {area}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </article>

        {reviews.length > 0 && (
          <section aria-labelledby="reviews">
            <h2 id="reviews" className="type-h3">
              {t("reviews")}
            </h2>
            <ul className="row-list mt-3">
              {reviews.map((review, index) => (
                <li key={index} className="space-y-1.5 p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <Stars value={review.rating} />
                    <span className="sr-only">{t("ratingOf", { rating: review.rating })}</span>
                    <span className="text-muted-foreground">
                      {new Date(review.created_at).toLocaleDateString(dateLocale(locale, "en-US"), {
                        month: "long",
                        year: "numeric",
                        timeZone: "UTC",
                      })}
                    </span>
                    {review.paid && <Badge variant="muted">{t("paidMeeting", { meeting: field.meeting })}</Badge>}
                  </div>
                  {review.comment && <p className="max-w-prose whitespace-pre-line leading-6">{review.comment}</p>}
                </li>
              ))}
            </ul>
            {expert.total_reviews > reviews.length && (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("latestOf", { shown: reviews.length, count: expert.total_reviews })}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
