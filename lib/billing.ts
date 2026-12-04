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

/**
 * Who may put the whiteboard on the stage of a booked session.
 * false: every expert, while the board is new. true: only an expert on Pro.
 * (A test call always has it, so anyone can try it.) The person they meet never
 * needs a plan: they see the board once the expert opens it.
 */
export const WHITEBOARD_NEEDS_PRO = false

/**
 * Who may write up a session for their client (notes, new words, homework).
 * false: every expert, while it is new. true: only an expert on Pro.
 * Today this is a rule of the pages only: before it is switched on, the
 * database function that saves the notes has to check the plan too.
 */
export const SESSION_NOTES_NEED_PRO = false

/**
 * Pro as the landing page and the plan page set it out: what it does today, and
 * what is planned for it. A planned line carries `soon` and is always shown with
 * that word; it moves to the perks above on the day it ships.
 */
export const PRO_FEATURES: readonly { group: string; lines: readonly { name: string; text: string; soon?: boolean }[] }[] = [
  {
    group: "More kinds of sessions",
    lines: [
      { name: "Trial session", text: "for new clients, free or at its own price" },
      { name: "Group sessions:", text: "several people in one time", soon: true },
      { name: "Bundles", text: "of 5 or 10 sessions, paid up front", soon: true },
    ],
  },
  {
    group: "A room made for teaching",
    lines: [
      {
        name: "Whiteboard",
        text: WHITEBOARD_NEEDS_PRO ? "you both draw and type on during the call" : "you both draw and type on during the call. Open to everyone while it is new",
      },
      { name: "Materials on screen:", text: "PDFs and slides you mark up together", soon: true },
      { name: "Exercises", text: "you write yourself or draft with AI: gap-fills, word dragging, matching and sorting, answered live in the call and marked at once" },
      { name: "Homework from your exercises:", text: "three tries, marked on the spot, and you see how each went" },
      {
        name: "Notes and homework",
        text: SESSION_NOTES_NEED_PRO
          ? "you write up after a session, for your client to read on their booking page"
          : "you write up after a session, for your client to read on their booking page. Open to everyone while it is new",
      },
    ],
  },
  {
    group: "Fewer missed sessions",
    lines: [{ name: "Email reminders", text: "to you and your client, a day and an hour before", soon: true }],
  },
  {
    group: "On your page",
    lines: [
      { name: "Pro badge", text: "next to your name" },
      { name: "Listed first", text: "in the directory, ahead of free pages" },
    ],
  },
]

/** Everything the free plan covers, as the landing page and the plan page list it. Only what works today. */
export function freeFeatures(options: { emails: boolean }): string[] {
  return [
    "Your booking page and link",
    "Any number of session types and prices",
    "Weekly hours, days off and one-off hours",
    "Sessions you add yourself, once or every week",
    "Client records with your notes",
    ...(options.emails ? ["Booking emails with the link, to you and your client"] : []),
    "A room with video, screen sharing and chat",
    "Or your own Zoom, Meet or Teams link",
    "Payments made to you directly, with no fee",
  ]
}

export function planForRole(role: string | null | undefined): Plan {
  return role === "expert" ? "expert_pro" : "client_pro"
}

/** Stripe statuses that keep a plan on. past_due is the window in which Stripe retries the card. */
export const ENTITLED_STATUSES = ["active", "trialing", "past_due"]

export function isEntitled(status: string): boolean {
  return ENTITLED_STATUSES.includes(status)
}
