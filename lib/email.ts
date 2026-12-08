import { createTranslator } from "next-intl"
import { call, type BookingServer, type BookingView } from "@/lib/booking-db"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldArgs, fieldWords } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
import { DEFAULT_LOCALE, dateLocale, isLocale, type AppLocale } from "@/lib/i18n"
import { lessonCounted } from "@/lib/packages-server"
import { FREE_CANCEL_HOURS, formatCents } from "@/lib/payouts"
import { callPlaceName } from "@/lib/scheduling"
import { publicOrigin } from "@/lib/site"

/**
 * Server only: the emails about a booking. A guest has no account to look in,
 * so the email carries the link to their booking.
 *
 * Sent through Resend when RESEND_API_KEY is set. Without it nothing is sent
 * and booking still works: the page a person lands on shows the same link.
 * Sending never fails a booking; a failure is logged and left.
 *
 * The client's emails are in the language noted for the booking (the language
 * of the page it was made from, or last opened in); the expert's are in
 * English, like the rest of what an expert sees for now.
 */

type Catalogue = Record<string, unknown>

async function catalogue(locale: string, namespace: "email" | "common"): Promise<Catalogue> {
  try {
    return (await import(`../messages/${locale}/${namespace}.json`)).default as Catalogue
  } catch {
    return {}
  }
}

/** English underneath, the language on top: a message not translated yet is sent in English, not as its key. */
function over(base: Catalogue, top: Catalogue): Catalogue {
  const out: Catalogue = { ...base }
  for (const [key, value] of Object.entries(top)) {
    const under = out[key]
    out[key] = value && typeof value === "object" && under && typeof under === "object" ? over(under as Catalogue, value as Catalogue) : value
  }
  return out
}

/** The words of the client's emails in one language. It needs no request: emails also go out from scheduled work. */
async function clientWords(locale: AppLocale) {
  const [english, englishCommon] = await Promise.all([catalogue(DEFAULT_LOCALE, "email"), catalogue(DEFAULT_LOCALE, "common")])
  const [own, ownCommon] =
    locale === DEFAULT_LOCALE ? [{}, {}] : await Promise.all([catalogue(locale, "email"), catalogue(locale, "common")])
  // Message keys are checked against the English files where pages are built. Here the files are
  // read as they come, so the two translators are typed by hand: a key, and what it is given.
  type Words = (key: string, values?: Record<string, string | number>) => string
  const make = createTranslator as unknown as (config: { locale: string; messages: Catalogue; namespace: string }) => Words
  const messages = { email: over(english, own), common: over(englishCommon, ownCommon) }
  return {
    t: make({ locale, messages, namespace: "email" }),
    common: make({ locale, messages, namespace: "common" }),
  }
}

/** The language noted for a booking's client. English when none is, or when it is one the site has since dropped. */
async function clientLocale(server: BookingServer, bookingId: string): Promise<AppLocale> {
  try {
    const noted = await call<string | null>(server, "booking_locale_get", { p_id: bookingId })
    return isLocale(noted) ? noted : DEFAULT_LOCALE
  } catch {
    return DEFAULT_LOCALE
  }
}

/**
 * Notes the language a booking's client reads: by the booking's id when it is
 * made, by its link when its own page is opened. Never a reason for anything to fail.
 */
export async function rememberClientLocale(server: BookingServer, booking: { id: string } | { token: string }, locale: string): Promise<void> {
  if (!isLocale(locale)) return
  try {
    await call(server, "booking_locale_set", {
      p_id: "id" in booking ? booking.id : null,
      p_token: "token" in booking ? booking.token : null,
      p_locale: locale,
    })
  } catch (error) {
    console.error("[email] could not note the language", error)
  }
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY)
}

function sender(): string {
  // The mail provider is set up on the "mail." subdomain (that is where its DNS
  // records are), so that is where mail is sent from. Replies go to the other
  // person through Reply-To, never to this address.
  return process.env.EMAIL_FROM || `${BRAND.name} <bookings@mail.${new URL(BRAND.url).hostname.replace(/^www\./, "")}>`
}

export interface Message {
  to: string
  subject: string
  /** Paragraphs and rows, written once and rendered as both text and HTML. */
  heading: string
  lines: string[]
  rows: [label: string, value: string][]
  button?: { label: string; url: string }
  /** "Or open this link:", in the email's language. */
  openLink?: string
  footnote?: string
  replyTo?: string | null
  /** The same key is sent at most once in a day, so a webhook and a page arriving together do not write twice. */
  key: string
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/** Text that may hold links or line breaks typed by a person: escaped, with breaks kept. */
function multiline(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br>")
}

function render(message: Message): { html: string; text: string } {
  const text = [
    message.heading,
    "",
    ...message.lines,
    ...(message.rows.length ? ["", ...message.rows.map(([label, value]) => `${label}: ${value}`)] : []),
    ...(message.button ? ["", `${message.button.label}: ${message.button.url}`] : []),
    ...(message.footnote ? ["", message.footnote] : []),
    "",
    `${BRAND.name} · ${BRAND.url}`,
  ].join("\n")

  const rows = message.rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 16px 6px 0;color:#6b6b6b;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td>` +
        `<td style="padding:6px 0;vertical-align:top">${multiline(value)}</td></tr>`,
    )
    .join("")

  const html =
    `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1c1c;max-width:520px;margin:0 auto;padding:24px">` +
    `<p style="margin:0 0 20px;font-size:13px;color:#6b6b6b">${escapeHtml(BRAND.name)}</p>` +
    `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${escapeHtml(message.heading)}</h1>` +
    message.lines.map((line) => `<p style="margin:0 0 12px">${multiline(line)}</p>`).join("") +
    (rows ? `<table style="border-collapse:collapse;margin:8px 0 16px;font-size:15px">${rows}</table>` : "") +
    (message.button
      ? `<p style="margin:20px 0"><a href="${escapeHtml(message.button.url)}" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#1c1c1c;color:#ffffff;text-decoration:none;font-weight:600">${escapeHtml(message.button.label)}</a></p>` +
        `<p style="margin:0 0 12px;font-size:13px;color:#6b6b6b">${escapeHtml(message.openLink ?? "Or open this link:")} <a href="${escapeHtml(message.button.url)}" style="color:#6b6b6b">${escapeHtml(message.button.url)}</a></p>`
      : "") +
    (message.footnote ? `<p style="margin:16px 0 0;font-size:13px;color:#6b6b6b">${multiline(message.footnote)}</p>` : "") +
    `</div>`

  return { html, text }
}

async function send(message: Message): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey || !message.to) return
  const { html, text } = render(message)
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": message.key,
      },
      body: JSON.stringify({
        from: sender(),
        to: [message.to],
        subject: message.subject,
        html,
        text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      }),
    })
    if (!response.ok) {
      console.error("[email] not sent", message.key, response.status, (await response.text()).slice(0, 300))
    }
  } catch (error) {
    console.error("[email] not sent", message.key, error)
  }
}

/** What happened to a booking that its people should hear about. */
export type BookingEvent =
  /** The expert put the session in the schedule themselves. Only the client is told. */
  | "added"
  /** The expert sent their notes from the session. Only the client is told, with a link: the notes stay on the page. */
  | "notes"
  /** The expert gave exercises to do after the session. Only the client is told, with a link to them. */
  | "homework"
  /** A confirmed session is a day away, or less than an hour away. Both people are told, once each. */
  | "reminder-day"
  | "reminder-hour"
  /** A request is waiting for the expert's answer. */
  | "requested"
  /** Confirmed at once, with no approval asked. */
  | "confirmed"
  /** The expert confirmed a request. */
  | "approved"
  | "declined"
  | "cancelled"
  /** Moved to another time. The other person is told: the client when the expert moved it, the expert when the client did. */
  | "moved"

function whenDate(view: BookingView, locale: string = DEFAULT_LOCALE): { date: string; zone: string } {
  const zone = view.expert.timezone || "UTC"
  let text: string
  try {
    text = new Intl.DateTimeFormat(dateLocale(locale), {
      timeZone: zone,
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(view.scheduled_at))
  } catch {
    text = new Date(view.scheduled_at).toUTCString()
  }
  return { date: text, zone: zone.replace(/_/g, " ") }
}

function when(view: BookingView): string {
  const { date, zone } = whenDate(view)
  return `${date} (${zone} time), ${view.duration_minutes} min`
}

/** Tell both people about a change to a booking. Safe to call twice for the same change. */
export async function notifyBooking(
  server: BookingServer,
  bookingId: string,
  event: BookingEvent,
  /** For a session the expert added: how many there are in the weekly series it starts, when more than one. */
  extra?: { series: number },
): Promise<void> {
  if (!emailConfigured()) return
  let view: BookingView | null
  try {
    view = await call<BookingView | null>(server, "booking_context", { p_id: bookingId })
  } catch (error) {
    console.error("[email] could not read booking", bookingId, error)
    return
  }
  if (!view) return

  // A lesson of a package that was cancelled: whether it was used, or went back to the package.
  const counted = view.package && event === "cancelled" ? await lessonCounted(server, view) : null
  const messages = await bookingEmails(view, event, await clientLocale(server, bookingId), publicOrigin(), extra, counted)
  await Promise.all(messages.map(send))
}

/**
 * The emails one change to a booking calls for: to the client in their
 * language, to the expert in English. Apart from `send`, so that what would
 * be sent can be looked at without sending it.
 */
export async function bookingEmails(
  view: BookingView,
  event: BookingEvent,
  locale: AppLocale,
  origin: string,
  extra?: { series: number },
  /** For a cancelled lesson of a package: whether it was used (cancelled late), or went back to the package. */
  counted: boolean | null = null,
): Promise<Message[]> {
  const { t, common } = await clientWords(locale)
  const field = fieldArgs(view.expert.field)
  const meeting = field.meeting

  // A lesson of a package. Once the package is charged, no money moves for its lessons; the first
  // one carries the package's payment (and its checkout). The package's link is the client's only.
  const pack = view.package && view.package.status !== "released" ? view.package : null
  const fromPackage = pack !== null && view.payment_status === "captured"
  const firstOfPackage = pack !== null && view.checkout_session !== null
  const packageLink = pack?.token ? `${origin}/p/${pack.token}` : null

  // For the client, in their language. A name is put in as it is; where there is none, "your tutor" stands in.
  const tutor = view.expert.name || common("pro.your", { pro: field.pro })
  const tutorFirst = firstName(view.expert.name) || common("pro.your", { pro: field.pro })
  /** At the start of a sentence. */
  const TutorFirst = firstName(view.expert.name) || common("pro.yourCapital", { pro: field.pro })
  const Tutor = view.expert.name || common("pro.yourCapital", { pro: field.pro })
  const what = view.service?.name ?? t("meeting", { meeting })
  const clientLink = view.token ? `${origin}/b/${view.token}` : `${origin}/appointments`
  const whenIs = whenDate(view, locale)
  const base: [string, string][] = [
    [t("rows.what"), t("whatWith", { what, name: tutor })],
    [t("rows.when"), t("when", { date: whenIs.date, zone: whenIs.zone, minutes: view.duration_minutes })],
    ...(packageLink ? ([[t("rows.package"), packageLink]] as [string, string][]) : []),
  ]
  const price = pack
    ? t("price.package", { lessons: pack.lessons, price: formatCents(pack.price_cents), fee: formatCents(pack.service_fee_cents) })
    : view.price_cents > 0
      ? t("price.card", { price: formatCents(view.price_cents), fee: formatCents(view.service_fee_cents) })
      : view.direct_price_cents
        ? t("price.direct", { price: formatCents(view.direct_price_cents), name: tutorFirst })
        : t("price.free")
  /** Where the lesson is held and how to reach and pay the expert: for a confirmed booking only. */
  const confirmedRows: [string, string][] = [
    ...base,
    [t("rows.price"), price],
    [
      t("rows.where"),
      view.external_call_url
        ? t("where.link", { place: callPlaceName(view.external_call_url), url: view.external_call_url })
        : t("where.room", { brand: BRAND.name }),
    ],
    ...(view.expert.contact_note ? ([[t("rows.reach", { name: tutorFirst }), view.expert.contact_note]] as [string, string][]) : []),
    ...(view.direct_price_cents && view.expert.pay_note ? ([[t("rows.howToPay"), view.expert.pay_note]] as [string, string][]) : []),
  ]
  const cancelNote = pack
    ? t("cancelNote.package", { hours: FREE_CANCEL_HOURS, meeting })
    : view.price_cents > 0
      ? t("cancelNote.paid", { hours: FREE_CANCEL_HOURS })
      : t("cancelNote.free")
  const open = { label: t("buttons.open"), url: clientLink }

  // For the expert, in English.
  const words = fieldWords(view.expert.field)
  const whatPlain = view.service?.name ?? capitalise(words.meeting)
  const aboutClient: [string, string][] = [
    [capitalise(words.client), view.client.name],
    ...(view.client.email ? ([["Email", view.client.email]] as [string, string][]) : []),
    ...(view.client.contact ? ([["Contact", view.client.contact]] as [string, string][]) : []),
    ["What", whatPlain],
    ["When", when(view)],
    ...(view.note ? ([["Their note", view.note]] as [string, string][]) : []),
  ]
  const schedule = { label: "Open your schedule", url: origin }

  // Each move is its own news: the count keeps a second one from being taken for the first.
  const key = (who: string) => `booking-${view.id}-${event}${event === "moved" && view.moved ? `-${view.moved.count}` : ""}-${who}`
  const messages: Message[] = []
  const toClient = (message: Omit<Message, "to" | "replyTo" | "key" | "openLink">) => {
    if (view.client.email) {
      messages.push({ ...message, openLink: t("openLink"), to: view.client.email, replyTo: view.expert.email || null, key: key("client") })
    }
  }
  const toExpert = (message: Omit<Message, "to" | "replyTo" | "key">) => {
    if (view.expert.email) {
      messages.push({ ...message, to: view.expert.email, replyTo: view.client.email, key: key("expert") })
    }
  }

  if (event === "requested") {
    toClient({
      subject: t("requested.subject", { name: tutor }),
      heading: t("requested.heading", { name: tutorFirst }),
      lines: [
        fromPackage
          ? t("requested.package", { name: TutorFirst })
          : pack
            ? t("requested.packageHeld", { name: TutorFirst })
            : view.price_cents > 0
              ? t("requested.held", { name: TutorFirst })
              : t("requested.plain", { name: TutorFirst }),
      ],
      rows: [...base, [t("rows.price"), price]],
      button: open,
    })
    toExpert({
      subject: `New request from ${view.client.name}`,
      heading: `${view.client.name} asked for a ${words.meeting}`,
      lines: ["Confirm or decline it from your schedule. The time is held for them until you answer."],
      rows: aboutClient,
      button: schedule,
    })
  } else if (event === "confirmed") {
    toClient({
      subject: t("confirmed.subject", { name: tutor }),
      heading: t("confirmed.heading", { name: tutorFirst }),
      lines: [t("confirmed.line"), ...(packageLink && firstOfPackage ? [t("confirmed.packageLink", { meeting })] : [])],
      rows: confirmedRows,
      button: open,
      footnote: cancelNote,
    })
    toExpert({
      subject: `New booking: ${view.client.name}`,
      heading: `${view.client.name} booked a ${words.meeting}`,
      lines: ["It is confirmed and in your schedule."],
      rows: aboutClient,
      button: schedule,
    })
  } else if (event === "reminder-day" || event === "reminder-hour") {
    const soon = event === "reminder-hour"
    toClient({
      subject: soon ? t("reminder.subjectSoon", { meeting, name: tutor }) : t("reminder.subjectDay", { meeting, name: tutor }),
      heading: soon ? t("reminder.headingSoon", { meeting }) : t("reminder.headingDay", { meeting }),
      lines: [soon ? t("reminder.lineSoon") : t("reminder.lineDay")],
      rows: confirmedRows,
      button: open,
    })
    toExpert({
      subject: soon ? `Starting soon: ${view.client.name}` : `Coming up: ${view.client.name}`,
      heading: soon ? `${view.client.name} within the hour` : `${view.client.name} is coming up`,
      lines: [soon ? "Your schedule has the room, or the link you set." : "Nothing to do. This is a reminder."],
      rows: aboutClient,
      button: schedule,
    })
  } else if (event === "notes") {
    toClient({
      subject: t("notes.subject", { meeting, name: tutor }),
      heading: t("notes.heading", { name: TutorFirst }),
      lines: [t("notes.line")],
      rows: base,
      button: { label: t("buttons.notes"), url: clientLink },
    })
  } else if (event === "homework") {
    toClient({
      subject: t("homework.subject", { name: tutor }),
      heading: t("homework.heading", { name: TutorFirst }),
      lines: [t("homework.line")],
      rows: base,
      button: { label: t("buttons.exercises"), url: view.token ? `${clientLink}/homework` : clientLink },
    })
  } else if (event === "added") {
    toClient({
      subject: t("added.subject", { name: Tutor }),
      heading: t("added.heading", { name: TutorFirst }),
      lines: [t("added.line"), ...(extra && extra.series > 1 ? [t("added.series", { count: extra.series })] : [])],
      rows: confirmedRows,
      button: open,
      footnote: cancelNote,
    })
  } else if (event === "approved") {
    toClient({
      subject: t("approved.subject", { meeting, name: Tutor }),
      heading: t("approved.heading", { meeting, name: TutorFirst }),
      lines: [
        firstOfPackage
          ? t("approved.packageCharged")
          : fromPackage
            ? t("approved.package")
            : view.price_cents > 0
              ? t("approved.charged")
              : t("approved.seeYou"),
        t("approved.line"),
      ],
      rows: confirmedRows,
      button: open,
      footnote: cancelNote,
    })
  } else if (event === "declined") {
    toClient({
      subject: t("declined.subject", { meeting, name: Tutor }),
      heading: t("declined.heading", { meeting, name: TutorFirst }),
      lines: [
        fromPackage ? t("declined.package", { meeting }) : view.payment_status === "released" ? t("declined.released") : t("declined.nothing"),
        t("declined.line"),
      ],
      rows: base,
      button: { label: t("buttons.another"), url: `${origin}/${view.expert.handle}` },
    })
  } else if (event === "moved" && view.moved) {
    if (view.moved.by === "expert") {
      const was = whenDate({ ...view, scheduled_at: view.moved.from }, locale)
      toClient({
        subject: t("moved.subject", { meeting, name: Tutor }),
        heading: t("moved.heading", { meeting, name: TutorFirst }),
        lines: [t("moved.line", { date: was.date, zone: was.zone }), t("moved.cancelFree", { meeting })],
        rows: view.status === "approved" ? confirmedRows : [...base, [t("rows.price"), price]],
        button: open,
      })
    } else {
      const was = whenDate({ ...view, scheduled_at: view.moved.from })
      toExpert({
        subject: `${view.client.name} moved their ${words.meeting}`,
        heading: `${view.client.name} moved their ${words.meeting}`,
        lines: [
          `It was ${was.date} (${was.zone} time).`,
          view.status === "approved" ? "It stays confirmed at the new time." : "It is still a request: confirm or decline it from your schedule.",
        ],
        rows: aboutClient,
        button: schedule,
      })
    }
  } else if (event === "cancelled") {
    const refunded = fromPackage
      ? counted === true
        ? t("cancelled.packageUsed", { hours: FREE_CANCEL_HOURS, meeting })
        : counted === false
          ? t("cancelled.packageBack", { meeting })
          : ""
      : view.payment_status === "refunded" && view.refunded_cents
        ? t("cancelled.refunded", { amount: formatCents(view.refunded_cents) })
        : view.payment_status === "released"
          ? t("cancelled.released")
          : view.payment_status === "captured"
            ? t("cancelled.late", { hours: FREE_CANCEL_HOURS })
            : ""
    if (view.cancelled_by === "client") {
      toExpert({
        subject: `${view.client.name} cancelled`,
        heading: `${view.client.name} cancelled their ${words.meeting}`,
        lines: [
          view.payment_status === "captured" && (!fromPackage || counted === true)
            ? `It was cancelled late, so you are still paid for it.`
            : fromPackage
              ? `The ${words.meeting} went back to their package. The time is open again on your booking page.`
              : "The time is open again on your booking page.",
        ],
        rows: aboutClient,
        button: schedule,
      })
      toClient({
        subject: t("cancelled.byYouSubject", { meeting, name: tutor }),
        heading: t("cancelled.byYouHeading", { meeting }),
        lines: [refunded, t("cancelled.bookAgain", { name: tutorFirst })].filter(Boolean),
        rows: base,
        button: { label: t("buttons.again"), url: `${origin}/${view.expert.handle}` },
      })
    } else {
      const byExpert = view.cancelled_by === "expert"
      toClient({
        subject: byExpert ? t("cancelled.byExpertSubject", { meeting, name: Tutor }) : t("cancelled.ranOutSubject", { name: tutor }),
        heading: byExpert ? t("cancelled.byExpertHeading", { meeting, name: TutorFirst }) : t("cancelled.ranOutHeading", { name: tutorFirst }),
        lines: [refunded, t("cancelled.another")].filter(Boolean),
        rows: base,
        button: { label: t("buttons.another"), url: `${origin}/${view.expert.handle}` },
      })
    }
  }

  return messages
}

/** What `message_nudge_claim` hands over when an email about a new message is due. Never the message itself. */
export interface MessageNudge {
  to: "expert" | "client"
  client_id: string
  client_name: string
  client_email: string | null
  expert_name: string
  expert_email: string | null
  expert_field: string | null
  appointment_id: string | null
  token: string | null
}

/**
 * Tells the other side that a message is waiting for them: at most one email
 * per side of a conversation in half an hour, and none for a message already
 * read (the database keeps count). The email says who wrote and where to read
 * it; what was written stays on the site.
 *
 * Without a mail service nothing is asked of the database, so the half hour
 * is not used up by emails that never went out.
 */
export async function notifyMessage(server: BookingServer, messageId: string): Promise<void> {
  if (!emailConfigured()) return
  let due: MessageNudge | null
  try {
    due = await call<MessageNudge | null>(server, "message_nudge_claim", { p_message_id: messageId })
  } catch (error) {
    console.error("[email] could not see whether a message is worth an email", error)
    return
  }
  if (!due) return
  const locale = due.to === "client" && due.appointment_id ? await clientLocale(server, due.appointment_id) : DEFAULT_LOCALE
  const message = await messageEmail(due, messageId, locale, publicOrigin())
  if (message) await send(message)
}

/** The email about a new message: to the client in their language, to the expert in English. Null: nowhere to send it. */
export async function messageEmail(due: MessageNudge, messageId: string, locale: AppLocale, origin: string): Promise<Message | null> {
  const key = `message-${messageId}-${due.to}`
  if (due.to === "client") {
    if (!due.client_email) return null
    const { t, common } = await clientWords(locale)
    const field = fieldArgs(due.expert_field)
    return {
      to: due.client_email,
      subject: t("message.subject", { name: due.expert_name || common("pro.your", { pro: field.pro }) }),
      heading: t("message.heading", { name: firstName(due.expert_name) || common("pro.yourCapital", { pro: field.pro }) }),
      lines: [t("message.line")],
      rows: [],
      // A guest reads it on the booking's own page; someone with an account, among their bookings.
      button: { label: t("message.button"), url: due.token ? `${origin}/b/${due.token}` : `${origin}/appointments` },
      openLink: t("openLink"),
      replyTo: null,
      key,
    }
  }
  if (!due.expert_email) return null
  const words = fieldWords(due.expert_field)
  return {
    to: due.expert_email,
    subject: `New message from ${due.client_name || `your ${words.client}`}`,
    heading: `${firstName(due.client_name) || `Your ${words.client}`} wrote to you`,
    lines: ["Open their record to read the message and answer it."],
    rows: [],
    button: { label: "Open the conversation", url: `${origin}/expert/clients/${due.client_id}` },
    replyTo: null,
    key,
  }
}

/** One email as it would be sent: for looking at, in tests and previews. */
export function renderEmail(message: Message): { subject: string; html: string; text: string } {
  return { subject: message.subject, ...render(message) }
}
