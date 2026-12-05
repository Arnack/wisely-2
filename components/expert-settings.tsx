"use client"

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { LoaderCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { BRAND } from "@/lib/brand"

interface ExpertSettingsProps {
  expertProfile: { subscription_type: "free" | "premium" }
  user: { email: string }
  /** How this account can sign in besides its password: "google", "apple". */
  providers?: string[]
  /** The site is sending email. When it is not, nothing here says that it does. */
  emails?: boolean
}

const PROVIDER_NAMES: Record<string, string> = { google: "Google", apple: "Apple" }

/** One setting: what it is on the left, the one thing you can do about it on the right. */
function Row({ label, value, children }: { label: string; value: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-5">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        <div className="mt-0.5 truncate text-sm text-muted-foreground">{value}</div>
      </div>
      {children}
    </div>
  )
}

/**
 * Account settings: only what can actually be changed here. Email and
 * password go through Supabase Auth; the plan lives on the billing page.
 */
export function ExpertSettings({ expertProfile, user, providers = [], emails = false }: ExpertSettingsProps) {
  const router = useRouter()
  const t = useTranslations("profile")
  const [leaving, setLeaving] = useState(false)
  const [pending, setPending] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [again, setAgain] = useState("")
  const { toast } = useToast()
  const supabase = createClient()

  const changeEmail = async (event: React.FormEvent) => {
    event.preventDefault()
    const next = email.trim()
    if (!next || next === user.email) return
    setPending(true)
    try {
      const { error } = await supabase.auth.updateUser({ email: next })
      if (error) throw error
      toast({
        title: t("settings.email.sent.title"),
        description: t("settings.email.sent.text", { email: next }),
      })
      setEmailOpen(false)
      setEmail("")
    } catch (error) {
      console.error("Error updating email:", error)
      toast({
        title: t("settings.email.failed"),
        description: t("settings.nothingChanged"),
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault()
    if (password !== again) {
      toast({
        title: t("settings.password.mismatch.title"),
        description: t("settings.password.mismatch.text"),
        variant: "destructive",
      })
      return
    }
    if (password.length < 6) {
      toast({ title: t("settings.password.short.title"), description: t("settings.password.short.text"), variant: "destructive" })
      return
    }
    setPending(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      toast({ title: t("settings.password.changed.title"), description: t("settings.password.changed.text") })
      setPasswordOpen(false)
      setPassword("")
      setAgain("")
    } catch (error) {
      console.error("Error updating password:", error)
      toast({
        title: t("settings.password.failed"),
        description: t("settings.nothingChanged"),
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  const pro = expertProfile.subscription_type === "premium"
  const linked = providers.filter((provider) => provider in PROVIDER_NAMES)

  const signOut = async () => {
    setLeaving(true)
    // This device only: other browsers stay signed in.
    await supabase.auth.signOut({ scope: "local" })
    router.push("/")
    router.refresh()
  }

  return (
    <div className="row-list max-w-2xl">
      <Row label={t("settings.email.label")} value={user.email}>
        <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
          <DialogTrigger asChild>
            <Button variant="outline">{t("settings.email.change")}</Button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{t("settings.email.dialog.title")}</DialogTitle>
              <DialogDescription>{t("settings.email.dialog.text")}</DialogDescription>
            </DialogHeader>
            <form onSubmit={changeEmail} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-email">{t("settings.email.dialog.field")}</Label>
                <Input
                  id="new-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={pending || !email.trim()}>
                {pending && <LoaderCircle className="animate-spin" aria-hidden />}
                {t("settings.email.dialog.submit")}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </Row>

      <Row label={t("settings.password.label")} value={t("settings.password.text")}>
        <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
          <DialogTrigger asChild>
            <Button variant="outline">{t("settings.password.change")}</Button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{t("settings.password.dialog.title")}</DialogTitle>
              <DialogDescription>{t("settings.password.dialog.text")}</DialogDescription>
            </DialogHeader>
            <form onSubmit={changePassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">{t("settings.password.dialog.field")}</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">{t("settings.password.dialog.again")}</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={again}
                  onChange={(event) => setAgain(event.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={pending || !password || !again}>
                {pending && <LoaderCircle className="animate-spin" aria-hidden />}
                {t("settings.password.dialog.submit")}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </Row>

      {linked.map((provider) => (
        <Row
          key={provider}
          label={PROVIDER_NAMES[provider]}
          value={<span className="whitespace-normal">{t("settings.provider.text", { provider: PROVIDER_NAMES[provider] })}</span>}
        >
          <Badge variant="secondary">{t("settings.provider.connected")}</Badge>
        </Row>
      ))}

      {emails && (
        <Row
          label={t("settings.bookingEmails.label")}
          value={
            <span className="whitespace-normal">
              {t("settings.bookingEmails.text")}
            </span>
          }
        >
          <Badge variant="secondary">{t("settings.bookingEmails.always")}</Badge>
        </Row>
      )}

      <Row label={t("settings.plan.label")} value={<Badge variant={pro ? "brand" : "secondary"}>{pro ? "Pro" : t("settings.plan.free")}</Badge>}>
        <Button variant="outline" asChild>
          <Link href="/billing">{t("settings.plan.billing")}</Link>
        </Button>
      </Row>

      <Row label={t("settings.signOut.label")} value={t("settings.signOut.text")}>
        <Button variant="outline" onClick={signOut} disabled={leaving}>
          {leaving && <LoaderCircle className="animate-spin" aria-hidden />}
          {t("settings.signOut.button")}
        </Button>
      </Row>

      <Row
        label={t("settings.delete.label")}
        value={
          <span className="whitespace-normal">
            {t.rich("settings.delete.text", {
              email: BRAND.contactEmail,
              link: (chunks) => (
                <a
                  href={`mailto:${BRAND.contactEmail}?subject=${encodeURIComponent(t("settings.delete.subject"))}`}
                  className="font-medium text-brand underline-offset-4 hover:underline"
                >
                  {chunks}
                </a>
              ),
            })}
          </span>
        }
      />
    </div>
  )
}
