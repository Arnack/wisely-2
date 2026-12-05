"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { LoaderCircle, Sparkles } from "lucide-react"
import { Button, type ButtonProps } from "@/components/ui/button"
import { useToast } from "@/hooks/use-toast"
import { createClient } from "@/lib/supabase/client"

/** Gives the signed-in person a booking page of their own, then takes them to their schedule to set it up. */
export function CreatePageButton({ variant = "outline" }: { variant?: ButtonProps["variant"] }) {
  const t = useTranslations("nav.account")
  const [pending, setPending] = useState(false)
  const { toast } = useToast()

  const create = async () => {
    setPending(true)
    const { error } = await createClient().rpc("become_expert")
    if (error) {
      setPending(false)
      toast({ title: t("createFailed.title"), description: t("createFailed.text"), variant: "destructive" })
      return
    }
    // A full load: the whole site looks different from here on.
    window.location.assign("/")
  }

  return (
    <Button variant={variant} onClick={create} disabled={pending}>
      {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
      {t("createPage")}
    </Button>
  )
}
