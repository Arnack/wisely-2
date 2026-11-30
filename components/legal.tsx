import type React from "react"
import { BRAND } from "@/lib/brand"

/** Shared shell for the privacy and terms pages. */
export function LegalPage({
  title,
  updated,
  intro,
  children,
}: {
  title: string
  /** Shown as written, for example "1 December 2026". */
  updated: string
  intro: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <article className="mx-auto max-w-2xl">
      <p className="type-kicker">{BRAND.name}</p>
      <h1 className="type-h1 mt-3">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
      <p className="type-lead mt-6">{intro}</p>
      {children}
    </article>
  )
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10 space-y-3 leading-relaxed [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
      <h2 className="type-h2">{title}</h2>
      {children}
    </section>
  )
}

export function ContactLink() {
  return (
    <a
      href={`mailto:${BRAND.contactEmail}`}
      className="font-medium text-brand underline-offset-4 hover:underline"
    >
      {BRAND.contactEmail}
    </a>
  )
}
