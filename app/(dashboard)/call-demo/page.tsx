"use client"

import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/page-header"
import { TEST_ROOM_PREFIX } from "@/lib/call-window"

const STEPS = ["start", "open", "check"] as const

/** A room nobody else can guess. */
function newTestRoom() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return TEST_ROOM_PREFIX + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export default function CallDemoPage() {
  const router = useRouter()
  const t = useTranslations("nav.testCall")

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <PageHeader
        kicker={t("kicker")}
        title={t("title")}
        description={t("description")}
      />

      <ol className="row-list">
        {STEPS.map((step, index) => (
          <li key={step} className="flex gap-5 p-5">
            <span aria-hidden className="font-heading text-3xl leading-none text-brand tabular-nums">
              {index + 1}
            </span>
            <div>
              <h2 className="type-h3">{t(`steps.${step}.title`)}</h2>
              <p className="mt-1 text-muted-foreground">{t(`steps.${step}.text`)}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button variant="pen" size="lg" onClick={() => router.push(`/call/${newTestRoom()}`)}>
          <Video aria-hidden />
          {t("start")}
        </Button>
        <p className="text-[0.8125rem] leading-5 text-muted-foreground">
          {t("note")}
        </p>
      </div>
    </div>
  )
}
