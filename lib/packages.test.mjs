// Run with: node --test lib/packages.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { canOfferPackages, offPercent, offerProblem, packageLessonCents, packagePriceCents, paymentRisk, readOffers } from "./packages.ts"

test("price: a lesson in a package is rounded to the cent the way the database rounds it", () => {
  // ((price * (10000 - off) + 5000) / 10000), integer division
  assert.equal(packageLessonCents(2000, 1000), 1800)
  assert.equal(packageLessonCents(3000, 500), 2850)
  assert.equal(packageLessonCents(1999, 1500), 1699) // 1699.15
  assert.equal(packageLessonCents(1999, 1250), 1749) // 1749.125
  assert.equal(packageLessonCents(1005, 5000), 503) // 502.5 rounds up
  assert.equal(packageLessonCents(2000, 0), 2000)
  assert.equal(packagePriceCents(2000, { lessons: 5, off_bps: 1000 }), 9000)
})

test("offers: what the database refuses is refused here too", () => {
  assert.equal(offerProblem(2000, { lessons: 5, off_bps: 1000 }), null)
  assert.equal(offerProblem(2000, { lessons: 1, off_bps: 0 }), "lessons")
  assert.equal(offerProblem(2000, { lessons: 21, off_bps: 0 }), "lessons")
  assert.equal(offerProblem(2000, { lessons: 5.5, off_bps: 0 }), "lessons")
  assert.equal(offerProblem(2000, { lessons: 5, off_bps: 3001 }), "discount")
  assert.equal(offerProblem(2000, { lessons: 5, off_bps: -1 }), "discount")
  assert.equal(offerProblem(2000, { lessons: 5, off_bps: 0 }, [{ lessons: 5, off_bps: 100 }]), "repeated")
  // under $3 a lesson, or over $2,000 a package
  assert.equal(offerProblem(400, { lessons: 5, off_bps: 3000 }), "too-cheap")
  assert.equal(offerProblem(15000, { lessons: 20, off_bps: 0 }), "too-dear")
  assert.equal(offerProblem(10000, { lessons: 20, off_bps: 0 }), null)
})

test("offers: only lesson types paid by card, not free, not a trial", () => {
  assert.equal(canOfferPackages({ pay_online: true, price_cents: 2000, newcomers_only: false }), true)
  assert.equal(canOfferPackages({ pay_online: false, price_cents: 2000, newcomers_only: false }), false)
  assert.equal(canOfferPackages({ pay_online: true, price_cents: 0, newcomers_only: false }), false)
  assert.equal(canOfferPackages({ pay_online: true, price_cents: 2000, newcomers_only: true }), false)
})

test("offers: read from storage, malformed ones left out, sorted", () => {
  assert.deepEqual(readOffers(null), [])
  assert.deepEqual(readOffers({ lessons: 5 }), [])
  assert.deepEqual(
    readOffers([{ lessons: 10, off_bps: 1500 }, { lessons: 5, off_bps: 1000 }, { lessons: "3", off_bps: 0 }, { lessons: 5, off_bps: 0 }, null]),
    [
      { lessons: 5, off_bps: 1000 },
      { lessons: 10, off_bps: 1500 },
    ],
  )
  assert.equal(offPercent(1000), "10")
  assert.equal(offPercent(1250), "12.5")
})

test("payouts: a package's own refunds do not stop the expert's pay; anything more does", () => {
  // a single lesson: any refund stops it, as before
  assert.equal(paymentRisk({ disputed: false, amount_refunded: 0 }, {}), null)
  assert.equal(paymentRisk({ disputed: false, amount_refunded: 1 }, { package: false, refunded_cents: 0 }), "charge.refunded")
  // a package: up to what this site refunded is expected
  assert.equal(paymentRisk({ disputed: false, amount_refunded: 5400 }, { package: true, refunded_cents: 5400 }), null)
  assert.equal(paymentRisk({ disputed: false, amount_refunded: 5401 }, { package: true, refunded_cents: 5400 }), "package.refund.unexpected")
  assert.equal(paymentRisk({ disputed: false, amount_refunded: 62 }, { package: true, refunded_cents: 0 }), "package.refund.unexpected")
  // a dispute stops both
  assert.equal(paymentRisk({ disputed: true, amount_refunded: 0 }, { package: true, refunded_cents: 0 }), "charge.dispute.created")
  assert.equal(paymentRisk({ disputed: true, amount_refunded: 0 }, {}), "charge.dispute.created")
})
