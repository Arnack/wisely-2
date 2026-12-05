"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import type { AuthError } from "@supabase/supabase-js"
import { LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OAuthButtons } from "@/components/oauth-buttons"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { BRAND } from "@/lib/brand"
import { SIGNUP_ROLE_COOKIE, WISHED_HANDLE_COOKIE, handleFrom, rememberNextPath, safeNextPath } from "@/lib/auth"
import { useHandleState } from "@/hooks/use-handle-state"
import { cn } from "@/lib/utils"

/**
 * There is one kind of account. Someone who signs up from the site itself gets
 * a booking page of their own straight away; someone who arrives from a
 * booking (theirs to keep, or a page they want to book on) gets a plain
 * account, and can make a booking page later.
 */
type Role = "user" | "expert"

export default function SignUpPage() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [fullName, setFullName] = useState("")
  const [role, setRole] = useState<Role>("expert")
  const [isLoading, setIsLoading] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  // Where to go once the account exists: the page the visitor came from, or home.
  const [next, setNext] = useState("/")
  /** The link asked for: typed on the landing page, or here. Kept for the first-run setup to offer. */
  const [handle, setHandle] = useState("")
  const [site, setSite] = useState("")
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()
  const linkState = useHandleState(handle)
  const linkRefused = linkState === "taken" || linkState === "kept"
  const t = useTranslations("auth")
  const locale = useLocale()

  // Why the sign-in service refused. Its own words are in English: they stay for an English reader; in another
  // language a reason this page knows is said in that language, and any other one plainly.
  const refusal = (error: AuthError): string => {
    if (locale === "en" && error.message) return error.message
    if (error.code === "user_already_exists" || error.code === "email_exists") return t("signup.errors.emailTaken")
    if (error.status === 429 || error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit")
      return t("signup.errors.rateLimit")
    return t("signup.errors.other")
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const asked = params.get("role")
    const from = params.get("next")
    setRole(asked === "expert" || (asked !== "user" && !from) ? "expert" : "user")
    setNext(safeNextPath(from))
    setHandle(handleFrom(params.get("handle") ?? "", true))
    setSite(new URL(BRAND.url).hostname.replace(/^www\./, ""))
  }, [])

  // The wish is kept for a day, for the first-run setup to offer: only a link that can be had.
  useEffect(() => {
    const keep = linkState === "free" || linkState === "checking" || linkState === "unknown"
    document.cookie = keep
      ? `${WISHED_HANDLE_COOKIE}=${handle}; path=/; max-age=86400; samesite=lax`
      : `${WISHED_HANDLE_COOKIE}=; path=/; max-age=0; samesite=lax`
  }, [handle, linkState])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)

    try {
      // A role left over from an abandoned Google or Apple attempt must not
      // apply to this account when its confirmation link comes back.
      document.cookie = `${SIGNUP_ROLE_COOKIE}=; path=/; max-age=0; samesite=lax`
      // The confirmation link comes back through /auth/callback, which reads this.
      rememberNextPath(next)

      // The name and role travel as user metadata. A database trigger turns them
      // into the profile rows, so this works with email confirmation on or off.
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName.trim(), role },
          // The confirmation link comes back to the site it was requested from,
          // so a local sign-up does not land on production.
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      })

      if (error) {
        toast({
          title: t("signup.failedTitle"),
          description: refusal(error),
          variant: "destructive",
        })
        return
      }

      // No session means the project asks people to confirm their email first.
      if (!data.session) {
        setSentTo(email)
        return
      }

      toast({
        title: t("signup.readyTitle", { brand: BRAND.name }),
        description: t("signup.readyText"),
      })

      router.push(next)
      router.refresh()
    } catch (error) {
      toast({
        title: t("signup.failedTitle"),
        description: t("signup.ourSide"),
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  if (sentTo) {
    return (
      <div className="w-full max-w-sm">
        <h1 className="type-h1">{t("signup.sent.title")}</h1>
        <p className="mt-2 text-muted-foreground">
          {t.rich("signup.sent.text", {
            email: sentTo,
            strong: (chunks) => <span className="break-all font-medium text-foreground">{chunks}</span>,
          })}
        </p>
        <Button variant="pen" size="lg" className="mt-8 w-full" asChild>
          <Link href="/login">{t("signup.sent.action")}</Link>
        </Button>
      </div>
    )
  }

  // Two columns on a laptop, so the whole form and its button show without scrolling.
  return (
    <div className="grid w-full max-w-md grid-cols-1 gap-6 lg:max-w-[58rem] lg:grid-cols-[minmax(0,1fr)_28rem] lg:items-center lg:gap-16">
      <div>
        <h1 className="type-h1 text-balance">{t("signup.title", { role })}</h1>
        <p className="mt-2 text-muted-foreground lg:mt-3 lg:text-[1.0625rem] lg:leading-7">
          {t("signup.text", { role })}
        </p>
        <p className="mt-3 text-sm text-muted-foreground lg:mt-5">
          {t.rich("signup.haveAccount", {
            link: (chunks) => (
              <Link
                href={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
                className="font-medium text-brand underline-offset-4 hover:underline"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>

      <div>
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border bg-card p-5">
          {role === "expert" && site && (
            <div className="space-y-2">
              <Label htmlFor="handle">
                {t.rich("signup.link.label", {
                  hint: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span>,
                })}
              </Label>
              <div
                className={cn(
                  "flex h-10 items-center rounded-md border bg-card px-3 text-base shadow-xs focus-within:ring-2 focus-within:ring-ring md:text-sm [@media(pointer:coarse)]:h-11",
                  linkRefused ? "border-destructive" : linkState === "free" ? "border-brand" : "border-input",
                )}
              >
                <span className="whitespace-nowrap text-muted-foreground">{site}/</span>
                <input
                  id="handle"
                  value={handle}
                  onChange={(e) => setHandle(handleFrom(e.target.value))}
                  placeholder={t("signup.link.placeholder")}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="handle-hint"
                  className="h-full min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:font-normal"
                />
              </div>
              <p
                id="handle-hint"
                aria-live="polite"
                className={cn(
                  "text-[0.8125rem] leading-5",
                  linkRefused ? "text-destructive" : linkState === "free" ? "text-success-soft-foreground" : "text-muted-foreground",
                )}
              >
                {linkState === "own" ? "" : t(`signup.link.state.${linkState}`)}
              </p>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="fullName">{t("signup.fullName")}</Label>
              <Input
                id="fullName"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">{t("signup.email")}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder={t("signup.emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <Label htmlFor="password">{t("signup.password")}</Label>
              <span id="password-hint" className="text-[0.8125rem] leading-none text-muted-foreground">
                {t("signup.passwordHint")}
              </span>
            </div>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="password-hint"
              required
            />
          </div>
          <Button type="submit" variant="pen" size="lg" className="w-full" disabled={isLoading}>
            {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
            {isLoading ? t("signup.submitting") : t("signup.submit")}
          </Button>
        </form>

        <OAuthButtons role={role} next={next} />

        <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
          {t.rich("signup.agree", {
            terms: (chunks) => (
              <Link href="/terms" className="underline underline-offset-4 hover:text-foreground">
                {chunks}
              </Link>
            ),
            privacy: (chunks) => (
              <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    </div>
  )
}
