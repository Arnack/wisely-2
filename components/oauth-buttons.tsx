"use client"

import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { SIGNUP_ROLE_COOKIE, rememberNextPath } from "@/lib/auth"
import { cn } from "@/lib/utils"

type Provider = "google" | "apple"

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  )
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  )
}

const PROVIDERS: { id: Provider; Logo: () => React.JSX.Element }[] = [
  { id: "google", Logo: GoogleLogo },
  { id: "apple", Logo: AppleLogo },
]

/** The providers switched on in the Supabase project. A button only shows for those. */
async function enabledProviders(): Promise<Provider[]> {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
  })
  if (!response.ok) return []
  const settings = await response.json()
  return PROVIDERS.map((provider) => provider.id).filter((id) => settings?.external?.[id] === true)
}

/**
 * "Continue with Google / Apple", under the email form.
 * Pass `role` on the sign-up page so the choice made there is kept.
 */
export function OAuthButtons({ role, next }: { role?: "user" | "expert"; next?: string }) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [pending, setPending] = useState<Provider | null>(null)
  const { toast } = useToast()
  const t = useTranslations("auth")
  const locale = useLocale()

  useEffect(() => {
    let cancelled = false
    enabledProviders()
      .then((list) => {
        if (!cancelled) setProviders(list)
      })
      .catch(() => {})

    // Coming back with the browser's Back button must not leave a spinner behind.
    const reset = () => setPending(null)
    window.addEventListener("pageshow", reset)
    return () => {
      cancelled = true
      window.removeEventListener("pageshow", reset)
    }
  }, [])

  if (providers.length === 0) return null

  const signIn = async (provider: Provider) => {
    setPending(provider)

    // A provider sign-up cannot carry the chosen role, so it waits in a short-lived
    // cookie for /auth/callback. A plain sign-in clears any leftover choice.
    document.cookie =
      role === "expert"
        ? `${SIGNUP_ROLE_COOKIE}=expert; path=/; max-age=900; samesite=lax`
        : `${SIGNUP_ROLE_COOKIE}=; path=/; max-age=0; samesite=lax`
    // The page to come back to (an expert's profile, say) waits the same way.
    rememberNextPath(next)

    const { error } = await createClient().auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })

    // On success the browser is already on its way to the provider.
    if (error) {
      setPending(null)
      toast({
        title: t("oauth.failedTitle"),
        // The sign-in service's own words are in English; in another language it is said plainly.
        description: (locale === "en" && error.message) || t("oauth.failedText"),
        variant: "destructive",
      })
    }
  }

  const shown = PROVIDERS.filter((provider) => providers.includes(provider.id))

  return (
    <div className="mt-4">
      <p className="flex items-center gap-3 text-[0.8125rem] text-muted-foreground">
        <span aria-hidden className="h-px flex-1 bg-border" />
        {t("oauth.or")}
        <span aria-hidden className="h-px flex-1 bg-border" />
      </p>
      <div className={cn("mt-3 grid grid-cols-1 gap-2", shown.length > 1 && "sm:grid-cols-2")}>
        {shown.map(({ id, Logo }) => (
          <Button
            key={id}
            type="button"
            variant="outline"
            size="lg"
            className="w-full px-3"
            disabled={pending !== null}
            onClick={() => signIn(id)}
          >
            {pending === id ? <LoaderCircle className="animate-spin" aria-hidden /> : <Logo />}
            {t(`oauth.${id}`)}
          </Button>
        ))}
      </div>
    </div>
  )
}
