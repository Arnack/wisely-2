import Link from "next/link"
import { ContactLink, LegalPage, LegalSection } from "@/components/legal"
import { BRAND } from "@/lib/brand"

export const metadata = { title: "Privacy policy" }

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="1 December 2026"
      intro={`${BRAND.name} lets people book one-to-one video consultations with experts. This page says what the service holds about you, who can see it and how to have it removed.`}
    >
      <LegalSection title="What we store">
        <ul>
          <li>
            <strong>Your account.</strong> Your email address, your name, and whether you joined to book consultations
            or to offer them. If you sign in with Google or Apple, they send us your email address, and your name and
            profile picture when they have them. A password, if you use one, is kept only in hashed form.
          </li>
          <li>
            <strong>Expert profile</strong> (experts only). Your title, description, areas of expertise, hourly rate
            and whether you are taking bookings.
          </li>
          <li>
            <strong>Availability and bookings.</strong> The time slots an expert opens. For each booking: its time,
            length and status, and the title and notes the client wrote.
          </li>
          <li>
            <strong>Call records.</strong> When you join a call we note the room, your name, your email address and
            the time.
          </li>
          <li>
            <strong>On your device.</strong> A cookie that keeps you signed in, and your choice of light or dark
            theme. There are no advertising or analytics trackers.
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
            Expert profiles are a directory. Anyone signed in can see an expert&apos;s name, profile picture, profile
            details and email address.
          </li>
          <li>
            When you book, that expert sees your name, profile picture, email address and what you wrote in the
            booking.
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
          <li>Google and Apple: only if you choose to sign in with them.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Keeping and deleting">
        <p>
          We keep your data for as long as your account exists. To delete your account, or to ask for a copy of your
          data, write to <ContactLink />. Deleting an account removes its profile, its bookings and its call records.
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
