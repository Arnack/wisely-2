import Link from "next/link"
import { ContactLink, LegalPage, LegalSection } from "@/components/legal"
import { BRAND } from "@/lib/brand"

export const metadata = { title: "Terms of use" }

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated="4 December 2026"
      intro={`These are the rules for using ${BRAND.name}. By creating an account, or by booking without one, you agree to them.`}
    >
      <LegalSection title="The service">
        <p>
          {BRAND.name} gives tutors and other experts a booking page: a link through which people pick a time and book
          a lesson or a session with them. The meeting is held as a video call in the browser, or wherever the expert
          says. It is an early product: it may change, and it may at times be unavailable.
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
          <li>A client picks one of the times an expert&apos;s booking page offers. No account is needed: a name and an email address are enough.</li>
          <li>
            Each expert chooses whether a booking is confirmed at once, or is a request they approve or decline.
          </li>
          <li>
            Whoever books gets a link to the booking. Anyone who has that link can see, join and cancel it, so keep
            it to yourself.
          </li>
          <li>
            A confirmed booking is held in a call room on this site, which opens 15 minutes before the start, or at a
            link the expert gives (a video service of their own).
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Experts">
        <p>
          Experts are independent people, not employees of {BRAND.name}. Their page, their prices and their advice
          are their own. {BRAND.name} does not check their qualifications.
        </p>
      </LegalSection>

      <LegalSection title="Prices">
        <ul>
          <li>The price of each lesson or session is shown before you book, in US dollars.</li>
          <li>
            <strong>Paid by card.</strong> The payment is taken by Stripe. A service fee is added and shown before
            you pay. Your card is charged when the booking is confirmed; while a request waits for the expert it is
            only held.
          </li>
          <li>
            <strong>Cancelling.</strong> Cancel at least 24 hours before the start and the price is refunded; the
            service fee is not. Later than that there is no refund. If the expert cancels or declines, you get
            everything back.
          </li>
          <li>
            <strong>Paid directly.</strong> Where a page says a price is paid directly to the expert, {BRAND.name}{" "}
            takes no part in that payment, and any refund is between you and them.
          </li>
        </ul>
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
