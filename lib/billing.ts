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

/** The names the landing page finds a group of Pro lines by in its messages (`landing.pricing.pro.groups.*`). */
export type ProGroupKey = "sessions" | "room" | "reminders" | "page"

/**
 * The names the landing page finds a Pro line by in its messages (`landing.pricing.pro.lines.*`).
 * A line whose text depends on a switch has one name for each wording.
 */
export type ProLineKey =
  | "trial"
  | "groups"
  | "bundles"
  | "whiteboard"
  | "whiteboardOpen"
  | "materials"
  | "exercises"
  | "homework"
  | "notes"
  | "notesOpen"
  | "reminders"
  | "badge"
  | "listedFirst"

/**
 * Pro as the landing page and the plan page set it out: what it does today, and
 * what is planned for it. A planned line carries `soon` and is always shown with
 * that word; it moves to the perks above on the day it ships.
 * `key` is how a translated page finds the same text in its messages; the English here is what the plan page shows.
 */
export const PRO_FEATURES: readonly {
  key: ProGroupKey
  group: string
  lines: readonly { key: ProLineKey; name: string; text: string; soon?: boolean }[]
}[] = [
  {
    key: "sessions",
    group: "More kinds of sessions",
    lines: [
      { key: "trial", name: "Trial session", text: "for new clients, free or at its own price" },
      { key: "groups", name: "Group sessions:", text: "several people in one time", soon: true },
      { key: "bundles", name: "Bundles", text: "of 5 or 10 sessions, paid up front", soon: true },
    ],
  },
  {
    key: "room",
    group: "A room made for teaching",
    lines: [
      {
        key: WHITEBOARD_NEEDS_PRO ? "whiteboard" : "whiteboardOpen",
        name: "Whiteboard",
        text: WHITEBOARD_NEEDS_PRO ? "you both draw and type on during the call" : "you both draw and type on during the call. Open to everyone while it is new",
      },
      { key: "materials", name: "Materials on screen:", text: "PDFs and slides you mark up together", soon: true },
      { key: "exercises", name: "Exercises", text: "you write yourself or draft with AI: gap-fills, word dragging, matching and sorting, answered live in the call and marked at once" },
      { key: "homework", name: "Homework from your exercises:", text: "three tries, marked on the spot, and you see how each went" },
      {
        key: SESSION_NOTES_NEED_PRO ? "notes" : "notesOpen",
        name: "Notes and homework",
        text: SESSION_NOTES_NEED_PRO
          ? "you write up after a session, for your client to read on their booking page"
          : "you write up after a session, for your client to read on their booking page. Open to everyone while it is new",
      },
    ],
  },
  {
    key: "reminders",
    group: "Fewer missed sessions",
    lines: [{ key: "reminders", name: "Email reminders", text: "to you and your client, a day and an hour before", soon: true }],
  },
  {
    key: "page",
    group: "On your page",
    lines: [
      { key: "badge", name: "Pro badge", text: "next to your name" },
      { key: "listedFirst", name: "Listed first", text: "in the directory, ahead of free pages" },
    ],
  },
]

/** The names the landing page finds a line of the free plan by in its messages (`landing.pricing.free.lines.*`). */
export type FreeFeatureKey = "page" | "types" | "hours" | "added" | "clients" | "emails" | "room" | "ownLink" | "direct"

/** The free plan, line by line: `key` for a translated page to look the text up by, `text` as the plan page shows it. */
export function freeFeatureLines(options: { emails: boolean }): { key: FreeFeatureKey; text: string }[] {
  return [
    { key: "page", text: "Your booking page and link" },
    { key: "types", text: "Any number of session types and prices" },
    { key: "hours", text: "Weekly hours, days off and one-off hours" },
    { key: "added", text: "Sessions you add yourself, once or every week" },
    { key: "clients", text: "Client records with your notes" },
    ...(options.emails ? [{ key: "emails" as const, text: "Booking emails with the link, to you and your client" }] : []),
    { key: "room", text: "A room with video, screen sharing and chat" },
    { key: "ownLink", text: "Or your own Zoom, Meet or Teams link" },
    { key: "direct", text: "Payments made to you directly, with no fee" },
  ]
}

/** Everything the free plan covers, as the landing page and the plan page list it. Only what works today. */
export function freeFeatures(options: { emails: boolean }): string[] {
  return freeFeatureLines(options).map((line) => line.text)
}

export function planForRole(role: string | null | undefined): Plan {
  return role === "expert" ? "expert_pro" : "client_pro"
}

/** Stripe statuses that keep a plan on. past_due is the window in which Stripe retries the card. */
export const ENTITLED_STATUSES = ["active", "trialing", "past_due"]

export function isEntitled(status: string): boolean {
  return ENTITLED_STATUSES.includes(status)
}
