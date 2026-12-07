// Run with: node --test lib/i18n.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { CHECKOUT_LOCALES, LOCALES, checkoutLocale } from "./i18n.ts"

test("checkout: every language of the site maps to a language Stripe's checkout knows", () => {
  for (const locale of LOCALES) {
    assert.ok(CHECKOUT_LOCALES.includes(checkoutLocale(locale)), `${locale} → ${checkoutLocale(locale)}`)
  }
})

test("checkout: the mappings that are not the same tag", () => {
  assert.equal(checkoutLocale("zh-Hans"), "zh")
  assert.equal(checkoutLocale("pt"), "pt-BR")
  // No Ukrainian at Stripe: the browser decides, never Russian by default.
  assert.equal(checkoutLocale("uk"), "auto")
  assert.equal(checkoutLocale("ru"), "ru")
})

test("checkout: anything unknown is left to the browser", () => {
  for (const odd of ["", "xx", "zh", "pt-BR", "EN", null, undefined, 42]) {
    assert.equal(checkoutLocale(odd), "auto")
  }
})
