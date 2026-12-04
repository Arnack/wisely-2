/** The Pro plans. Safe to import anywhere: no secrets, no server code. */

export type Plan = "expert_pro" | "client_pro"

export const PRO_PRICE_USD = 9

export const PLANS: Record<
  Plan,
  {
    name: string
    /** The Stripe Price is found by this key, so no price id lives in the code or the env. */
    lookupKey: string
    /** Only what Pro really does today. Add a line when a perk ships, not before. */
    perks: string[]
  }
> = {
  expert_pro: {
    name: "Expert Pro",
    lookupKey: "wisely_expert_pro_monthly",
    perks: [
      "A trial lesson or session for new clients, free or at a price of its own",
      "A Pro badge on your page",
      "Listed before free profiles in the directory",
    ],
  },
  // No longer offered: bookings are confirmed at once or in the order they come, so
  // there is nothing left for it to do. Kept so that a subscription made earlier still reads.
  client_pro: {
    name: "Client Pro",
    lookupKey: "wisely_client_pro_monthly",
    perks: [],
  },
}

export function planForRole(role: string | null | undefined): Plan {
  return role === "expert" ? "expert_pro" : "client_pro"
}

/** Stripe statuses that keep a plan on. past_due is the window in which Stripe retries the card. */
export const ENTITLED_STATUSES = ["active", "trialing", "past_due"]

export function isEntitled(status: string): boolean {
  return ENTITLED_STATUSES.includes(status)
}
