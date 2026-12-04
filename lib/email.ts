import { call, type BookingServer, type BookingView } from "@/lib/booking-db"
import { BRAND } from "@/lib/brand"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { firstName } from "@/lib/format"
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
 */

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY)
}

function sender(): string {
  // The mail provider is set up on the "mail." subdomain (that is where its DNS
  // records are), so that is where mail is sent from. Replies go to the other
  // person through Reply-To, never to this address.
  return process.env.EMAIL_FROM || `${BRAND.name} <bookings@mail.${new URL(BRAND.url).hostname.replace(/^www\./, "")}>`
}

interface Message {
  to: string
  subject: string
  /** Paragraphs and rows, written once and rendered as both text and HTML. */
  heading: string
  lines: string[]
  rows: [label: string, value: string][]
  button?: { label: string; url: string }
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
        `<p style="margin:0 0 12px;font-size:13px;color:#6b6b6b">Or open this link: <a href="${escapeHtml(message.button.url)}" style="color:#6b6b6b">${escapeHtml(message.button.url)}</a></p>`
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

function when(view: BookingView): string {
  const zone = view.expert.timezone || "UTC"
  let text: string
  try {
    text = new Intl.DateTimeFormat("en-GB", {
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
  return `${text} (${zone.replace(/_/g, " ")} time), ${view.duration_minutes} min`
}

function price(view: BookingView, pro: string): string {
  if (view.price_cents > 0) {
    return `${formatCents(view.price_cents)} plus a ${formatCents(view.service_fee_cents)} service fee, by card`
  }
  if (view.direct_price_cents) return `${formatCents(view.direct_price_cents)}, paid directly to ${pro}`
  return "Free"
}

/** Tell both people about a change to a booking. Safe to call twice for the same change. */
export async function notifyBooking(
  server: BookingServer,
  bookingId: string,
  event: BookingEvent,
  /** One more line for the client, for what the email cannot work out itself. */
  extra?: string,
): Promise<void> {
  if (!emailConfigured()) return
  const origin = publicOrigin()
  let view: BookingView | null
  try {
    view = await call<BookingView | null>(server, "booking_context", { p_id: bookingId })
  } catch (error) {
    console.error("[email] could not read booking", bookingId, error)
    return
  }
  if (!view) return

  const words = fieldWords(view.expert.field)
  const what = view.service?.name ?? capitalise(words.meeting)
  const tutor = view.expert.name || `your ${words.pro}`
  const tutorFirst = firstName(view.expert.name) || `your ${words.pro}`
  const clientLink = view.token ? `${origin}/b/${view.token}` : `${origin}/appointments`
  const base: [string, string][] = [
    ["What", `${what} with ${tutor}`],
    ["When", when(view)],
  ]
  const key = (who: string) => `booking-${view.id}-${event}-${who}`
  const messages: Message[] = []

  const toClient = (message: Omit<Message, "to" | "replyTo" | "key">) => {
    if (view.client.email) {
      messages.push({ ...message, to: view.client.email, replyTo: view.expert.email || null, key: key("client") })
    }
  }
  const toExpert = (message: Omit<Message, "to" | "replyTo" | "key">) => {
    if (view.expert.email) {
      messages.push({ ...message, to: view.expert.email, replyTo: view.client.email, key: key("expert") })
    }
  }

  const aboutClient: [string, string][] = [
    [capitalise(words.client), view.client.name],
    ...(view.client.email ? ([["Email", view.client.email]] as [string, string][]) : []),
    ...(view.client.contact ? ([["Contact", view.client.contact]] as [string, string][]) : []),
    ["What", what],
    ["When", when(view)],
    ...(view.note ? ([["Their note", view.note]] as [string, string][]) : []),
  ]

  /** Where the lesson is held and how to reach and pay the expert: for a confirmed booking only. */
  const confirmedRows: [string, string][] = [
    ...base,
    ["Price", price(view, tutorFirst)],
    [
      "Where",
      view.external_call_url
        ? `${callPlaceName(view.external_call_url)}: ${view.external_call_url}`
        : `In the ${BRAND.name} room, opened from your booking page`,
    ],
    ...(view.expert.contact_note ? ([[`Reach ${tutorFirst}`, view.expert.contact_note]] as [string, string][]) : []),
    ...(view.direct_price_cents && view.expert.pay_note ? ([["How to pay", view.expert.pay_note]] as [string, string][]) : []),
  ]
  const cancelNote =
    view.price_cents > 0
      ? `You can cancel up to ${FREE_CANCEL_HOURS} hours before the start and get the price back. The service fee is not refunded.`
      : "If you can't make it, cancel from your booking page so the time opens for someone else."

  if (event === "requested") {
    toClient({
      subject: `Your request is with ${tutor}`,
      heading: `Your request is with ${tutorFirst}`,
      lines: [
        view.price_cents > 0
          ? `${capitalise(tutorFirst)} confirms each request. Your card is held, and charged only if they confirm.`
          : `${capitalise(tutorFirst)} confirms each request. You will get an email as soon as they answer.`,
      ],
      rows: [...base, ["Price", price(view, tutorFirst)]],
      button: { label: "Open your booking", url: clientLink },
    })
    toExpert({
      subject: `New request from ${view.client.name}`,
      heading: `${view.client.name} asked for a ${words.meeting}`,
      lines: ["Confirm or decline it from your schedule. The time is held for them until you answer."],
      rows: aboutClient,
      button: { label: "Open your schedule", url: origin },
    })
  } else if (event === "confirmed") {
    toClient({
      subject: `You're booked with ${tutor}`,
      heading: `You're booked with ${tutorFirst}`,
      lines: ["Keep this email: the button opens your booking, where you join, add it to your calendar or cancel."],
      rows: confirmedRows,
      button: { label: "Open your booking", url: clientLink },
      footnote: cancelNote,
    })
    toExpert({
      subject: `New booking: ${view.client.name}`,
      heading: `${view.client.name} booked a ${words.meeting}`,
      lines: ["It is confirmed and in your schedule."],
      rows: aboutClient,
      button: { label: "Open your schedule", url: origin },
    })
  } else if (event === "reminder-day" || event === "reminder-hour") {
    const soon = event === "reminder-hour"
    toClient({
      subject: soon ? `Starting soon: your ${words.meeting} with ${tutor}` : `Coming up: your ${words.meeting} with ${tutor}`,
      heading: soon ? `Your ${words.meeting} starts within the hour` : `Your ${words.meeting} is coming up`,
      lines: [
        soon
          ? "The button opens your booking, where you join."
          : "The button opens your booking, where you join, add it to your calendar, or cancel if you can't make it.",
      ],
      rows: confirmedRows,
      button: { label: "Open your booking", url: clientLink },
    })
    toExpert({
      subject: soon ? `Starting soon: ${view.client.name}` : `Coming up: ${view.client.name}`,
      heading: soon ? `${view.client.name} within the hour` : `${view.client.name} is coming up`,
      lines: [soon ? "Your schedule has the room, or the link you set." : "Nothing to do. This is a reminder."],
      rows: aboutClient,
      button: { label: "Open your schedule", url: origin },
    })
  } else if (event === "notes") {
    toClient({
      subject: `Notes from your ${words.meeting} with ${tutor}`,
      heading: `${capitalise(tutorFirst)} sent you notes`,
      lines: [`What you covered, and anything to do before next time, are on your booking page.`],
      rows: base,
      button: { label: "Read the notes", url: clientLink },
    })
  } else if (event === "homework") {
    toClient({
      subject: `Exercises from ${tutor}`,
      heading: `${capitalise(tutorFirst)} gave you exercises to do`,
      lines: ["They open from your booking page. You have three tries at each, and see what is right as soon as you check."],
      rows: base,
      button: { label: "Open the exercises", url: view.token ? `${clientLink}/homework` : clientLink },
    })
  } else if (event === "added") {
    toClient({
      subject: `${tutor} booked you in`,
      heading: `${capitalise(tutorFirst)} booked you in`,
      lines: [
        "It is in the schedule already. The button opens your booking, where you join, add it to your calendar or cancel.",
        ...(extra ? [extra] : []),
      ],
      rows: confirmedRows,
      button: { label: "Open your booking", url: clientLink },
      footnote: cancelNote,
    })
  } else if (event === "approved") {
    toClient({
      subject: `${tutor} confirmed your ${words.meeting}`,
      heading: `${capitalise(tutorFirst)} confirmed your ${words.meeting}`,
      lines: [
        view.price_cents > 0 ? "Your card has been charged." : "See you then.",
        "The button opens your booking, where you join, add it to your calendar or cancel.",
      ],
      rows: confirmedRows,
      button: { label: "Open your booking", url: clientLink },
      footnote: cancelNote,
    })
  } else if (event === "declined") {
    toClient({
      subject: `${tutor} can't take this ${words.meeting}`,
      heading: `${capitalise(tutorFirst)} can't take this ${words.meeting}`,
      lines: [
        view.payment_status === "released" ? "The hold on your card has been dropped; nothing was charged." : "Nothing was charged.",
        "You can pick another time on their booking page.",
      ],
      rows: base,
      button: { label: "Pick another time", url: `${origin}/${view.expert.handle}` },
    })
  } else if (event === "cancelled") {
    const refunded =
      view.payment_status === "refunded" && view.refunded_cents
        ? `${formatCents(view.refunded_cents)} is on its way back to your card.`
        : view.payment_status === "released"
          ? "The hold on your card has been dropped; nothing was charged."
          : view.payment_status === "captured"
            ? `It was cancelled less than ${FREE_CANCEL_HOURS} hours before the start, so the payment stays.`
            : ""
    if (view.cancelled_by === "client") {
      toExpert({
        subject: `${view.client.name} cancelled`,
        heading: `${view.client.name} cancelled their ${words.meeting}`,
        lines: [
          view.payment_status === "captured"
            ? `It was cancelled late, so you are still paid for it.`
            : "The time is open again on your booking page.",
        ],
        rows: aboutClient,
        button: { label: "Open your schedule", url: origin },
      })
      toClient({
        subject: `Your ${words.meeting} with ${tutor} is cancelled`,
        heading: `Your ${words.meeting} is cancelled`,
        lines: [refunded, `You can book ${tutorFirst} again any time.`].filter(Boolean),
        rows: base,
        button: { label: "Book again", url: `${origin}/${view.expert.handle}` },
      })
    } else {
      toClient({
        subject:
          view.cancelled_by === "expert" ? `${tutor} cancelled your ${words.meeting}` : `Your request to ${tutor} ran out`,
        heading:
          view.cancelled_by === "expert"
            ? `${capitalise(tutorFirst)} cancelled your ${words.meeting}`
            : `Your request to ${tutorFirst} ran out`,
        lines: [refunded, "You can pick another time on their booking page."].filter(Boolean),
        rows: base,
        button: { label: "Pick another time", url: `${origin}/${view.expert.handle}` },
      })
    }
  }

  await Promise.all(messages.map(send))
}
