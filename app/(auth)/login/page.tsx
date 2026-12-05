"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import type { AuthError } from "@supabase/supabase-js"
import { LoaderCircle, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OAuthButtons } from "@/components/oauth-buttons"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { safeNextPath } from "@/lib/auth"

export default function LoginPage() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [signInFailed, setSignInFailed] = useState(false)
  // Where to go after signing in: the page the visitor came from, or home.
  const [next, setNext] = useState("/")
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()
  const t = useTranslations("auth")
  const locale = useLocale()

  // Why the sign-in service refused. Its own words are in English: they stay for an English reader; in another
  // language a reason this page knows is said in that language, and any other one plainly.
  const refusal = (error: AuthError): string => {
    if (locale === "en" && error.message) return error.message
    if (error.code === "invalid_credentials") return t("login.errors.wrongPassword")
    if (error.code === "email_not_confirmed") return t("login.errors.emailNotConfirmed")
    if (error.status === 429 || error.code === "over_request_rate_limit") return t("login.errors.rateLimit")
    return t("login.errors.other")
  }

  // /auth/callback sends people here with ?error= when a Google, Apple or
  // email-link sign-in did not complete.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setSignInFailed(params.has("error"))
    setNext(safeNextPath(params.get("next")))
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (error) {
        toast({
          title: t("login.failedTitle"),
          description: refusal(error),
          variant: "destructive",
        })
        return
      }

      router.push(next)
      router.refresh()
    } catch (error) {
      toast({
        title: t("login.failedTitle"),
        description: t("login.ourSide"),
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="w-full max-w-md">
      <h1 className="type-h1">{t("login.title")}</h1>
      <p className="mt-2 text-muted-foreground">{t("login.text")}</p>

      {signInFailed && (
        <p
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("login.notFinished")}
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4 rounded-xl border bg-card p-5">
        <div className="space-y-2">
          <Label htmlFor="email">{t("login.email")}</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder={t("login.emailPlaceholder")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">{t("login.password")}</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" variant="pen" size="lg" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? t("login.submitting") : t("login.submit")}
        </Button>
      </form>

      <OAuthButtons next={next} />

      <p className="mt-4 text-sm text-muted-foreground">
        {t.rich("login.newHere", {
          link: (chunks) => (
            <Link
              href={next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`}
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </div>
  )
}
