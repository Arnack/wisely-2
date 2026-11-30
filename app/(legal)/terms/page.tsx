import Link from "next/link"
import { ContactLink, LegalPage, LegalSection } from "@/components/legal"
import { BRAND } from "@/lib/brand"

export const metadata = { title: "Terms of use" }

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated="1 December 2026"
      intro={`These are the rules for using ${BRAND.name}. By creating an account you agree to them.`}
    >
      <LegalSection title="The service">
        <p>
          {BRAND.name} is a place to find an expert, book a time with them and hold the consultation as a video call
          in your browser. It is an early product: it may change, and it may at times be unavailable.
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <ul>
          <li>Use your real name and an email address that is yours.</li>
          <li>Keep your sign-in details to yourself. What happens in your account is your responsibility.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Bookings">
        <ul>
          <li>A client asks for one of the time slots an expert has opened.</li>
          <li>A booking is confirmed only when the expert approves it. An expert may decline.</li>
          <li>A confirmed booking has a call link. The call opens 15 minutes before the start time.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Experts">
        <p>
          Experts are independent people, not employees of {BRAND.name}. Their profile, their rate and their advice
          are their own. {BRAND.name} does not check their qualifications.
        </p>
      </LegalSection>

      <LegalSection title="Prices">
        <p>
          A profile shows the expert&apos;s hourly rate. {BRAND.name} does not take or process payments at the
          moment.
        </p>
      </LegalSection>

      <LegalSection title="Conduct">
        <p>
          Do not use {BRAND.name} to break the law, to harass or deceive anyone, to pretend to be someone else, or to
          interfere with the service. We may suspend or remove an account that does.
        </p>
      </LegalSection>

      <LegalSection title="Your data">
        <p>
          Calls are not recorded. What we store, and who can see it, is set out in the{" "}
          <Link href="/privacy" className="font-medium text-brand underline-offset-4 hover:underline">
            privacy policy
          </Link>
          .
        </p>
      </LegalSection>

      <LegalSection title="Leaving, changes and contact">
        <p>
          You can stop using {BRAND.name} at any time. To have your account deleted, write to <ContactLink />.
        </p>
        <p>When these terms change we update this page and the date at the top.</p>
      </LegalSection>
    </LegalPage>
  )
}
