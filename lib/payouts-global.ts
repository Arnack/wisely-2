import type Stripe from "stripe"
import { call, type BookingServer } from "@/lib/booking-db"
import { payoutMethodFor } from "@/lib/payouts-server"
import { BRAND } from "@/lib/brand"
import { paymentRisk } from "@/lib/packages"

/**
 * Server only: paying experts Stripe Connect does not reach, from Speak Pick's own
 * Stripe financial account to their bank (Stripe Global Payouts).
 *
 * Unlike a Connect transfer, nothing at Stripe ties such a payout to the card
 * payments it is for, so the database does: it reserves an expert's due
 * sessions into one payout ("batch") before any money moves, a session can be
 * in one batch only, and a batch is paid through one Stripe payout for its
 * whole life. If that payout fails or the bank sends it back, the same one is
 * retried; a second is never made.
 *
 * Money takes three steps: card payments settle in the payments balance (about
 * a week), the amount is moved to the financial account, and from there it is
 * paid out in the expert's currency.
 */

export interface GlobalDue {
  user_id: string
  account: string
  /**
   * charged_cents: what the card was charged, the price plus the service fee
   * (for a lesson of a package, the whole package's payment); refunded_cents:
   * what this site has given back of it.
   */
  sessions: {
    id: string
    payment_intent: string
    price_cents: number
    charged_cents: number
    refunded_cents: number
    package: boolean
    expert_cents: number
  }[]
}

export interface PayoutBatch {
  id: string
  user_id: string
  account: string
  amount_cents: number
  currency: string
  status: "open" | "sent" | "paid" | "held"
  intent: string | null
  failure: string | null
}

type Intent = Stripe.V2.MoneyManagement.PayoutIntent

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The account Speak Pick pays experts' banks from: an open one that holds the
 * payout's currency (there may be others, in other currencies only). Null where
 * Global Payouts is not set up.
 */
async function financialAccountId(stripe: Stripe, currency: string): Promise<string | null> {
  try {
    const accounts = await stripe.v2.moneyManagement.financialAccounts.list({ limit: 20 })
    const open = accounts.data.filter((account) => account.type === "storage" && account.status === "open")
    const holding = open.find((account) =>
      (account.storage?.holds_currencies ?? []).some((held) => held.toLowerCase() === currency.toLowerCase()),
    )
    if (!holding) console.error("[payouts] no open financial account holds", currency)
    return holding?.id ?? null
  } catch (error) {
    console.error("[payouts] no financial account to pay from", (error as Error).message)
    return null
  }
}

/**
 * Make sure the financial account holds `needed` in `currency`, moving settled
 * card money over from the payments balance if it does not. False while the
 * money is not there yet; the next run looks again.
 *
 * `needed` includes what payouts confirmed a moment ago will take: Stripe
 * debits a payout when it leaves, not when it is confirmed.
 */
async function ensureFunds(
  stripe: Stripe,
  financialAccount: string,
  currency: string,
  needed: number,
  batchId: string,
): Promise<boolean> {
  const held = async () => {
    const account = await stripe.v2.moneyManagement.financialAccounts.retrieve(financialAccount)
    return account.balance?.available?.[currency]?.value ?? 0
  }

  const available = await held()
  if (available >= needed) return true
  const missing = needed - available

  const balance = await stripe.balance.retrieve()
  const settled = balance.available.find((entry) => entry.currency === currency)?.amount ?? 0
  if (settled < missing) return false

  // Speak Pick's own money between Speak Pick's own balances: repeating it would lose nothing.
  await stripe.payouts.create(
    {
      amount: missing,
      currency,
      payout_method: financialAccount,
      description: "To the financial account, for expert payouts",
      metadata: { batch_id: batchId },
    },
    { idempotencyKey: `payout-fund-${batchId}-${missing}` },
  )

  // It usually lands within seconds.
  for (let attempt = 0; attempt < 5; attempt++) {
    await pause(2000)
    if ((await held()) >= needed) return true
  }
  return false
}

/** What Stripe expects to charge for the payout, in the currency it is funded from. */
function fees(intent: Intent, currency: string): number {
  return (intent.estimated_fees ?? []).reduce(
    (sum, fee) => sum + (fee.amount?.currency === currency ? (fee.amount.value ?? 0) : 0),
    0,
  )
}

async function note(server: BookingServer, batch: PayoutBatch, intentId: string | null, failure: string | null) {
  return call<string | null>(server, "payout_batch_note", {
    p_id: batch.id,
    p_intent_id: intentId,
    p_failure: failure,
  })
}

async function settle(server: BookingServer, batch: PayoutBatch, status: PayoutBatch["status"]) {
  if (batch.status === status) return
  await call(server, "payout_batch_settle", { p_id: batch.id, p_status: status })
  batch.status = status
}

/**
 * Move a batch as far as it will go right now: make its Stripe payout if it has
 * none, fund and confirm it, or record where it stands. Returns the batch's
 * status afterwards. Safe to run again at any point.
 *
 * `committed` is what earlier payouts in the same run have been confirmed for,
 * by currency, so that two payouts do not count on the same money.
 */
export async function advanceBatch(
  stripe: Stripe,
  server: BookingServer,
  batch: PayoutBatch,
  committed: Map<string, number> = new Map(),
): Promise<string> {
  const financialAccount = await financialAccountId(stripe, batch.currency)
  if (!financialAccount) return batch.status

  let intentId = batch.intent
  if (!intentId) {
    const method = await payoutMethodFor(stripe, batch.account)
    if (!method?.currency) {
      await note(server, batch, null, "no_bank_account")
      return batch.status
    }

    // Made unconfirmed: creating it moves no money, so a stray copy is harmless.
    // Only the one written down in the database is ever confirmed.
    const created = await stripe.v2.moneyManagement.payoutIntents.create(
      {
        from: { financial_account: financialAccount, currency: batch.currency },
        to: { recipient: batch.account, payout_method: method.id, currency: method.currency },
        amount: { value: batch.amount_cents, currency: batch.currency },
        confirmation_method: "manual",
        description: `${BRAND.name} sessions, payout ${batch.id.slice(0, 8)}`,
        metadata: { batch_id: batch.id },
      },
      { idempotencyKey: `payout-batch-${batch.id}` },
    )
    intentId = await note(server, batch, created.id, null)
    if (!intentId) throw new Error("The payout could not be written down")
  }

  let intent = await stripe.v2.moneyManagement.payoutIntents.retrieve(intentId)

  // The payout on record must be this batch's, to the cent.
  if (
    intent.metadata?.batch_id !== batch.id ||
    intent.amount.value !== batch.amount_cents ||
    intent.amount.currency !== batch.currency ||
    intent.to.recipient !== batch.account
  ) {
    console.error("[payouts] the Stripe payout does not match its batch; left for a person", batch.id)
    await note(server, batch, null, "mismatch")
    await settle(server, batch, "held")
    return batch.status
  }

  for (let step = 0; step < 4; step++) {
    if (intent.status === "posted") {
      await settle(server, batch, "paid")
      return batch.status
    }
    if (intent.status === "pending" || intent.status === "processing") {
      await settle(server, batch, "sent")
      return batch.status
    }
    if (intent.status === "canceled") {
      await note(server, batch, null, "canceled")
      await settle(server, batch, "held")
      return batch.status
    }
    if (intent.status !== "requires_action") return batch.status

    // Waiting for us. If it had been sent, it failed or the bank returned it: owed again.
    await settle(server, batch, "open")
    const action = intent.next_action

    if (action?.type === "handle_failure" && action.handle_failure?.failure_reason !== "insufficient_funds") {
      const reason = action.handle_failure?.failure_reason ?? "failed"
      // Every attempt costs a fee, so try again only once the expert has given another bank account.
      const method = await payoutMethodFor(stripe, batch.account)
      if (!method?.currency || method.id === intent.to.payout_method) {
        await note(server, batch, null, reason)
        return batch.status
      }
      intent = await stripe.v2.moneyManagement.payoutIntents.update(intent.id, {
        to: { payout_method: method.id, currency: method.currency },
      })
      continue
    }

    if (action?.type === "confirm") {
      // Fees and the exchange rate are ours to accept. Anything else (a name that
      // does not match the bank's, say) waits for a person.
      const review = action.confirm?.fields_to_review ?? []
      if (review.some((field) => field !== "fx_quote" && field !== "estimated_fees")) {
        await note(server, batch, null, "needs_review")
        return batch.status
      }
    } else if (action?.type !== "handle_failure") {
      await note(server, batch, null, "needs_review")
      return batch.status
    }

    const needed = batch.amount_cents + fees(intent, batch.currency)
    const spoken = committed.get(batch.currency) ?? 0
    if (!(await ensureFunds(stripe, financialAccount, batch.currency, needed + spoken, batch.id))) {
      await note(server, batch, null, "waiting_for_funds")
      return batch.status
    }

    try {
      intent = await stripe.v2.moneyManagement.payoutIntents.confirm(intent.id)
      committed.set(batch.currency, spoken + needed)
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === "payout_intent_fx_quote_expired") {
        intent = await stripe.v2.moneyManagement.payoutIntents.refreshFxQuote(intent.id)
      } else if (code === "payout_intent_not_confirmable") {
        // Another run got there first: look at where it stands now.
        intent = await stripe.v2.moneyManagement.payoutIntents.retrieve(intent.id)
      } else {
        throw error
      }
    }
  }

  return batch.status
}

/**
 * Reserve an expert's due sessions into a batch. Only payments that have
 * cleared and are neither refunded nor disputed are taken; the rest wait.
 * Null when nothing can be paid yet, including when the payout would be too
 * small for its own cost (the database decides; the sessions add up meanwhile).
 */
async function reserve(stripe: Stripe, server: BookingServer, group: GlobalDue): Promise<PayoutBatch | null> {
  const items: { id: string; settled_cents: number }[] = []
  let currency: string | null = null

  for (const session of group.sessions) {
    const intent = await stripe.paymentIntents.retrieve(session.payment_intent, {
      expand: ["latest_charge.balance_transaction"],
    })
    const charge = intent.latest_charge
    if (!charge || typeof charge === "string") continue

    // Money that went back to the client, or is being contested, is not paid on.
    const risk = paymentRisk(charge, session)
    if (risk) {
      await call(server, "booking_record_risk", { p_payment_intent_id: intent.id, p_kind: risk })
      continue
    }

    // The share is worked out from what the database says the card was charged.
    if (charge.amount !== session.charged_cents || charge.currency !== "usd") {
      console.error("[payouts] the charge does not match the booking; left for a person", session.id)
      continue
    }

    // Nothing ties this payout to the charge, so only money that has cleared may leave.
    const settled = charge.balance_transaction
    if (!settled || typeof settled === "string" || settled.status !== "available") continue
    // One payout, one currency; a payment settled in another waits for the next.
    if (currency && settled.currency !== currency) continue

    currency = settled.currency
    items.push({ id: session.id, settled_cents: settled.amount })
  }

  if (!currency || items.length === 0) return null
  return call<PayoutBatch | null>(server, "payout_batch_reserve", {
    p_user_id: group.user_id,
    p_currency: currency,
    p_items: items,
  })
}

/**
 * The global rail's part of the periodic sweep: start this week's payouts, and
 * move along the ones already started (including ones a bank sent back).
 */
export async function sweepGlobalPayouts(
  stripe: Stripe,
  server: BookingServer,
  due: { global: GlobalDue[]; batches: PayoutBatch[] },
): Promise<{ paidOut: number; failed: number }> {
  const result = { paidOut: 0, failed: 0 }
  const batches = [...due.batches]
  const committed = new Map<string, number>()

  for (const group of due.global) {
    try {
      const batch = await reserve(stripe, server, group)
      if (batch) batches.push(batch)
    } catch (error) {
      console.error("[payouts] could not start a payout for", group.user_id, error)
      result.failed += 1
    }
  }

  for (const batch of batches) {
    const before = batch.status
    try {
      const after = await advanceBatch(stripe, server, batch, committed)
      if (before === "open" && (after === "sent" || after === "paid")) result.paidOut += 1
    } catch (error) {
      console.error("[payouts] could not move payout", batch.id, error)
      result.failed += 1
    }
  }

  return result
}
