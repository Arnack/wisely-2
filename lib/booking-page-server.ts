import { cache } from "react"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { bookingServer, expertTakesPayment } from "@/lib/bookings-server"
import { packagesForUser } from "@/lib/packages-server"
import { looksLikeHandle, type CallPlace, type ConfirmMode, type Service } from "@/lib/scheduling"

/** Server only: what an expert's public booking page shows. */

/** A review as the page shows it: no name, only what was said and when. */
export interface PublicReview {
  rating: number
  comment: string | null
  created_at: string
  /** The session was paid for. */
  paid: boolean
}

export interface BookingPageData {
  expert: {
    id: string
    user_id: string
    handle: string
    name: string
    avatar_url: string | null
    title: string
    description: string | null
    field: string
    expertise_areas: string[]
    teaches: string[]
    speaks: unknown
    video_host: string | null
    video_id: string | null
    rating: number
    total_reviews: number
    timezone: string
    confirm_mode: ConfirmMode
    is_available: boolean
    horizon_days: number
    /** Where sessions are held: the room here, or a link of the expert's own. The link itself stays private. */
    call_place: CallPlace
    /** On the Pro plan. */
    pro: boolean
  }
  /** The lesson types a visitor can book, in the expert's order. */
  services: Service[]
  reviews: PublicReview[]
  /** Card prices are really charged here: the expert can be paid in this Stripe mode. */
  takesPayment: boolean
  /** The person looking, when signed in. */
  viewer: { id: string; name: string; email: string; owner: boolean } | null
  /** The signed-in visitor's packages with this expert that still have lessons to book. Never their links. */
  ownPackages: { id: string; serviceId: string | null; left: number; expiresAt: string | null }[]
}

/**
 * An expert's page by its handle. Not found for anything that cannot be a
 * handle: this route catches every unknown path on the site, so the shape is
 * checked before the database is asked. Read once per request, however many
 * parts of the page ask.
 */
export const loadBookingPage = cache(async (rawHandle: string): Promise<BookingPageData> => {
  const handle = decodeURIComponent(rawHandle).toLowerCase()
  if (!looksLikeHandle(handle)) notFound()

  const supabase = await createClient()
  const { data: expert } = await supabase
    .from("expert_profiles")
    .select("*, users!inner(full_name, avatar_url)")
    .eq("handle", handle)
    .maybeSingle()
  if (!expert) notFound()

  const [{ data: services }, { data: reviewRows }, takesPayment, auth] = await Promise.all([
    supabase.from("services").select("*").eq("expert_id", expert.id).eq("is_active", true).order("position").order("created_at"),
    supabase.rpc("reviews_for_expert", { p_expert_id: expert.id, p_limit: 10 }),
    expertTakesPayment(expert.id),
    supabase.auth.getUser(),
  ])

  const user = auth.data.user
  let viewer: BookingPageData["viewer"] = null
  if (user) {
    const { data: profile } = await supabase.from("users").select("full_name, email").eq("id", user.id).maybeSingle()
    viewer = {
      id: user.id,
      name: profile?.full_name ?? "",
      email: profile?.email ?? user.email ?? "",
      owner: user.id === expert.user_id,
    }
  }

  // A lesson can be booked from a package the visitor already has with this expert.
  let ownPackages: BookingPageData["ownPackages"] = []
  const server = bookingServer()
  if (user && server && !viewer?.owner) {
    const packs = await packagesForUser(server, user.id).catch(() => [])
    ownPackages = packs
      // Booked only while its lesson type is offered as it was bought (the same length), as on the package's page.
      .filter(
        (pack) =>
          pack.expert.id === expert.id &&
          pack.left > 0 &&
          !pack.frozen &&
          !pack.refunding &&
          pack.service?.active === true &&
          pack.service.minutes === pack.minutes,
      )
      .map((pack) => ({ id: pack.id, serviceId: pack.service?.id ?? null, left: pack.left, expiresAt: pack.expires_at }))
  }

  const pro = expert.subscription_type === "premium"
  // On Pro an expert may keep reviews off their page: then the page is given no rating and no count either
  // (the database already gives it no reviews). A lapsed plan shows them again.
  const reviewsHidden = pro && expert.reviews_hidden === true

  return {
    expert: {
      id: expert.id,
      user_id: expert.user_id,
      handle: expert.handle,
      name: expert.users.full_name ?? "",
      avatar_url: expert.users.avatar_url ?? null,
      title: expert.title ?? "",
      description: expert.description ?? null,
      field: expert.field,
      expertise_areas: expert.expertise_areas ?? [],
      teaches: expert.teaches ?? [],
      speaks: expert.speaks,
      video_host: expert.video_host ?? null,
      video_id: expert.video_id ?? null,
      rating: reviewsHidden ? 0 : Number(expert.rating ?? 0),
      total_reviews: reviewsHidden ? 0 : (expert.total_reviews ?? 0),
      timezone: expert.timezone,
      confirm_mode: expert.confirm_mode,
      is_available: expert.is_available,
      horizon_days: expert.horizon_days,
      call_place: expert.call_place === "link" ? "link" : "room",
      pro,
    },
    // A trial is offered while the expert is on Pro, as the database has it.
    services: ((services ?? []) as Service[]).filter((service) => !service.newcomers_only || pro),
    reviews: reviewsHidden ? [] : ((reviewRows ?? []) as PublicReview[]),
    takesPayment,
    viewer,
    ownPackages,
  }
})
