"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Copy } from "lucide-react"
import { Button, type ButtonProps } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"

/** Copies the address of a page on this site: an expert's booking page, or one lesson type on it. */
export function ShareLink({
  path,
  label,
  variant = "outline",
  size,
  className,
}: {
  /** A path on this site, such as "/anna". */
  path: string
  label?: string
  variant?: ButtonProps["variant"]
  size?: ButtonProps["size"]
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const { toast } = useToast()
  const t = useTranslations("common.actions")

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast({ title: t("copyFailed"), description: t("copyByHand"), variant: "destructive" })
    }
  }

  return (
    <Button type="button" variant={variant} size={size} className={className} onClick={copy}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? t("copied") : (label ?? t("copyLink"))}
    </Button>
  )
}
