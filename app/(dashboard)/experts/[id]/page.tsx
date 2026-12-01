import Link from "next/link"
import { notFound } from "next/navigation"
import { ChevronLeft, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { BookingForm } from "@/components/booking-form"
import { Stars } from "@/components/session-review"
import { expertTakesPayment } from "@/lib/bookings-server"
import { formatMoney, firstName, initials, plural } from "@/lib/format"

/** A review as the profile shows it: no name, only what was said and when. */
interface PublicReview {
  rating: number
  comment: string | null
  created_at: string
  /** The session was paid for. */
  paid: boolean
}

interface ExpertProfilePageProps {
  params: Promise<{
    id: string
  }>
}

export default async function ExpertProfilePage({ params }: ExpertProfilePageProps) {
  const { id } = await params
  const supabase = await createClient()

  // Get expert profile with user data
  const { data: expert } = await supabase
    .from("expert_profiles")
    .select(`
      *,
      users!inner(
        full_name,
        avatar_url,
        email
      )
    `)
    .eq("id", id)
    .single()

  if (!expert) {
    notFound()
  }

  // Get available slots for the next 30 days
  const thirtyDaysFromNow = new Date()
  thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30)

  const { data: availableSlots } = await supabase
    .from("availability_slots")
    .select("*")
    .eq("expert_id", id)
    .eq("is_booked", false)
    .gte("start_time", new Date().toISOString())
    .lte("start_time", thirtyDaysFromNow.toISOString())
    .order("start_time", { ascending: true })

  // The latest reviews, without the reviewers' names.
  const { data: reviewRows } = await supabase.rpc("reviews_for_expert", { p_expert_id: id, p_limit: 10 })
  const reviews = (reviewRows ?? []) as PublicReview[]

  const areas: string[] = expert.expertise_areas || []
  // Paid when the expert has a rate and can be paid out; otherwise requests stay free.
  const paid = (expert.hourly_rate || 0) > 0 && (await expertTakesPayment(expert.id))

  return (
    <div className="space-y-6">
      <Link
        href="/experts"
        className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        All experts
      </Link>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-12">
        {/* Who they are */}
        <article className="space-y-8">
          <header className="flex items-start gap-4 sm:gap-5">
            <Avatar className="size-16 text-lg sm:size-20 sm:text-xl">
              <AvatarImage src={expert.users.avatar_url || ""} alt="" />
              <AvatarFallback>{initials(expert.users.full_name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 space-y-2">
              <div>
                <h1 className="type-h1 text-balance">{expert.users.full_name}</h1>
                <p className="text-muted-foreground">{expert.title}</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Star className="size-4 fill-star text-star" aria-hidden />
                  <span className="font-medium">{Number(expert.rating ?? 0).toFixed(1)}</span>
                  <span className="text-muted-foreground">({plural(expert.total_reviews || 0, "review")})</span>
                </span>
                <span>
                  <span className="type-figure">{formatMoney(expert.hourly_rate)}</span>
                  <span className="text-muted-foreground"> / hour</span>
                </span>
                {expert.subscription_type === "premium" && <Badge variant="brand">Pro</Badge>}
              </div>
            </div>
          </header>

          {expert.description && (
            <section aria-labelledby="about">
              <h2 id="about" className="type-h3">
                About
              </h2>
              <p className="mt-2 max-w-prose whitespace-pre-line text-[1.0625rem] leading-7">{expert.description}</p>
            </section>
          )}

          {areas.length > 0 && (
            <section aria-labelledby="expertise">
              <h2 id="expertise" className="type-h3">
                Expertise
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {areas.map((area) => (
                  <li key={area}>
                    <Badge variant="secondary" className="px-2.5 py-1 text-[0.8125rem]">
                      {area}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {reviews.length > 0 && (
            <section aria-labelledby="reviews">
              <h2 id="reviews" className="type-h3">
                Reviews
              </h2>
              <ul className="row-list mt-3">
                {reviews.map((review, index) => (
                  <li key={index} className="space-y-1.5 p-4">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <Stars value={review.rating} />
                      <span className="sr-only">{review.rating} out of 5</span>
                      <span className="text-muted-foreground">
                        {new Date(review.created_at).toLocaleDateString("en", {
                          month: "long",
                          year: "numeric",
                          timeZone: "UTC",
                        })}
                      </span>
                      {review.paid && <Badge variant="muted">Paid session</Badge>}
                    </p>
                    {review.comment && <p className="max-w-prose whitespace-pre-line leading-6">{review.comment}</p>}
                  </li>
                ))}
              </ul>
              {(expert.total_reviews || 0) > reviews.length && (
                <p className="mt-2 text-sm text-muted-foreground">
                  The latest {reviews.length} of {plural(expert.total_reviews, "review")}.
                </p>
              )}
            </section>
          )}
        </article>

        {/* Booking: the one panel that asks for action */}
        <aside className="panel-action p-5 sm:p-6 lg:sticky lg:top-24">
          <h2 className="type-h2">Book {firstName(expert.users.full_name)}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Pick a day, then a time. The expert confirms each request.</p>
          <div className="mt-5">
            <BookingForm
              expertId={expert.id}
              expertName={firstName(expert.users.full_name) || "the expert"}
              availableSlots={availableSlots || []}
              hourlyRate={expert.hourly_rate || 0}
              paid={paid}
            />
          </div>
        </aside>
      </div>
    </div>
  )
}
