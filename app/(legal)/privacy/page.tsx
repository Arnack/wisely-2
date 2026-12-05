import Link from "next/link"
import { ContactLink, LegalPage, LegalSection } from "@/components/legal"
import { draftsConfigured } from "@/lib/ai-drafts"
import { BRAND } from "@/lib/brand"
import { emailConfigured } from "@/lib/email"

export const metadata = { title: "Privacy policy" }

export default function PrivacyPage() {
  // The mail service is named, and emails promised, only where emails are really sent.
  const emails = emailConfigured()
  // The same for the service that drafts exercises.
  const drafts = draftsConfigured()
  return (
    <LegalPage
      title="Privacy policy"
      updated="5 December 2026"
      intro={`${BRAND.name} lets people book one-to-one lessons and sessions with tutors and other experts, with or without an account. This page says what the service holds about you, who can see it and how to have it removed.`}
    >
      <LegalSection title="What we store">
        <ul>
          <li>
            <strong>Your account,</strong> if you have one. Your email address, your name, and whether you have a
            booking page of your own. If you sign in with Google or Apple, they send us your email address, and your name and
            profile picture when they have them. A password, if you use one, is kept only in hashed form.
          </li>
          <li>
            <strong>Booking page</strong> (experts only). Your link, headline, description, what you offer and at
            what price, your hours and time zone, and, kept private until a booking is confirmed, your call link and
            what you wrote about how to reach and pay you.
          </li>
          <li>
            <strong>Bookings.</strong> For each booking: its time, length and status, what was booked, and the note
            the client wrote. For a booking paid by card: the amounts, and Stripe&apos;s references to the payment. We
            never see or store card numbers.
          </li>
          <li>
            <strong>If you book without an account.</strong> The name and email address you give, and a phone number
            or messenger name if you add one. They are kept with the expert you booked, as their record of you.
          </li>
          <li>
            <strong>An expert&apos;s notes.</strong> An expert can keep private notes about the people who book
            them. Only that expert sees them.
          </li>
          <li>
            <strong>Exercises.</strong> The exercises an expert writes. Shown in a call, an exercise goes straight
            from one browser to the other, and the answers given to it there are not kept. Given as homework, each
            try is kept with the booking: the answers and which were right. The expert who gave it and the person
            who did it see them.
          </li>
          <li>
            <strong>Call records.</strong> When you join a call while signed in we note the room, your name, your
            email address and the time.
          </li>
          <li>
            <strong>On your device.</strong> A cookie that keeps you signed in, your choice of light or dark
            theme, and, if you pick a language with the switch, a cookie that remembers it. There are no advertising
            or analytics trackers.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Calls">
        <p>
          A call runs directly between the two browsers. Sound, video, screen sharing and chat messages are not
          recorded and do not pass through our servers.
        </p>
        <p>
          To put the two browsers in touch, they exchange connection details through our realtime provider. These
          are not stored.
        </p>
        <p>
          Because the call is direct, the other person&apos;s browser learns your IP address. So does the server that
          helps the browsers find each other, which Cloudflare runs.
        </p>
      </LegalSection>

      <LegalSection title="Who can see what">
        <ul>
          <li>
            An expert&apos;s booking page is public: their name, picture, description, what they offer and their open
            times. An expert chooses whether to be listed in the directory. Anyone signed in can also see an
            expert&apos;s email address.
          </li>
          <li>
            When you book, that expert sees your name, email address, the contact you added and what you wrote, and
            keeps them as their record of you.{emails ? " Emails about a booking let each of you reply to the other." : ""}
          </li>
          <li>
            Anyone who has the link to a booking can see that booking. The link is given only to whoever made the
            booking{emails ? ", on the page and in an email to the address they gave" : ""}.
          </li>
          <li>Other clients cannot see your account or your bookings.</li>
          <li>We do not sell your data and we do not use it for advertising.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Companies that handle data for us">
        <ul>
          <li>Supabase: the database, sign-in and realtime messaging.</li>
          <li>Vercel: hosting for this website.</li>
          <li>Cloudflare: the server that helps set up calls.</li>
          <li>Stripe: card payments, and payouts to experts.</li>
          {emails && <li>Resend: the emails about bookings.</li>}
          {drafts && (
            <li>
              DeepSeek: writes a first draft of an exercise when an expert asks for one. It is sent the topic, the
              level and any text the expert pastes in, and nothing about the expert or the people they teach.
            </li>
          )}
          <li>Google and Apple: only if you choose to sign in with them.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Keeping and deleting">
        <p>
          We keep your data for as long as your account exists. To delete your account, or to ask for a copy of your
          data, write to <ContactLink />. Deleting an account removes its profile, its bookings and its call records. If
          you booked without an account, write to us from the address you booked with and we remove your details.
        </p>
      </LegalSection>

      <LegalSection title="Changes and contact">
        <p>When this policy changes we update this page and the date at the top.</p>
        <p>
          Questions go to <ContactLink />. The rules for using the service are in the{" "}
          <Link href="/terms" className="font-medium text-brand underline-offset-4 hover:underline">
            terms of use
          </Link>
          .
        </p>
      </LegalSection>
    </LegalPage>
  )
}
