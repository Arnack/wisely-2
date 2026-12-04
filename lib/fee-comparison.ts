/**
 * The landing page's comparison of fees with tutoring marketplaces.
 *
 * Off until the owner says to show it: it names other companies, so it goes up
 * on a decision, not by default. Every figure here is from the company's own
 * published page, linked beside it, and carries the day it was read. Read them
 * again before changing that day: both companies say their fees can change.
 */
export const SHOW_FEE_COMPARISON = false

export const FEE_COMPARISON_CHECKED = "5 December 2026"

export const MARKETPLACE_FEES: readonly { name: string; fee: string; detail: string; first: string; source: string }[] = [
  {
    name: "Preply",
    fee: "18% to 33%",
    detail: "Falls as you teach more hours there.",
    first: "100% of it",
    source: "https://help.preply.com/en/articles/4171383-preply-commission-model",
  },
  {
    name: "italki",
    fee: "15% to 21%",
    detail: "21% on a single lesson, less in packages. 30% on a group class.",
    first: "No fee on a trial",
    source: "https://support.italki.com/hc/en-us/articles/206352068",
  },
]
