"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { OAuthButtons } from "@/components/oauth-buttons"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { BRAND } from "@/lib/brand"
import { SIGNUP_ROLE_COOKIE, WISHED_HANDLE_COOKIE, handleFrom, rememberNextPath, safeNextPath } from "@/lib/auth"
import { looksLikeHandle } from "@/lib/scheduling"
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
  const [handleTaken, setHandleTaken] = useState<boolean | null>(null)
  const [site, setSite] = useState("")
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const asked = params.get("role")
    const from = params.get("next")
    setRole(asked === "expert" || (asked !== "user" && !from) ? "expert" : "user")
    setNext(safeNextPath(from))
    setHandle(handleFrom(params.get("handle") ?? "", true))
    setSite(new URL(BRAND.url).hostname.replace(/^www\./, ""))
  }, [])

  // Is the link free? Asked a moment after the typing stops; the wish is kept for a day either way.
  useEffect(() => {
    setHandleTaken(null)
    if (!looksLikeHandle(handle)) {
      document.cookie = `${WISHED_HANDLE_COOKIE}=; path=/; max-age=0; samesite=lax`
      return
    }
    document.cookie = `${WISHED_HANDLE_COOKIE}=${handle}; path=/; max-age=86400; samesite=lax`
    let stale = false
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.from("expert_profiles").select("id").eq("handle", handle).maybeSingle()
      if (stale || error) return
      setHandleTaken(data !== null)
      // A link someone has is no wish to carry into the setup.
      if (data !== null) document.cookie = `${WISHED_HANDLE_COOKIE}=; path=/; max-age=0; samesite=lax`
    }, 350)
    return () => {
      stale = true
      clearTimeout(timer)
    }
    // The client is the same object for the life of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle])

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
          title: "Couldn't create your account",
          description: error.message,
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
        title: `Welcome to ${BRAND.name}`,
        description: "Your account is ready.",
      })

      router.push(next)
      router.refresh()
    } catch (error) {
      toast({
        title: "Couldn't create your account",
        description: "Something went wrong on our side. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  if (sentTo) {
    return (
      <div className="w-full max-w-sm">
        <h1 className="type-h1">Check your email</h1>
        <p className="mt-2 text-muted-foreground">
          We sent a link to <span className="break-all font-medium text-foreground">{sentTo}</span>. Open it to confirm
          your address, then sign in.
        </p>
        <Button variant="pen" size="lg" className="mt-8 w-full" asChild>
          <Link href="/login">Go to sign in</Link>
        </Button>
      </div>
    )
  }

  // Two columns on a laptop, so the whole form and its button show without scrolling.
  return (
    <div className="grid w-full max-w-md grid-cols-1 gap-6 lg:max-w-[58rem] lg:grid-cols-[minmax(0,1fr)_28rem] lg:items-center lg:gap-16">
      <div>
        <h1 className="type-h1 text-balance">{role === "expert" ? "Create your booking page" : "Create your account"}</h1>
        <p className="mt-2 text-muted-foreground lg:mt-3 lg:text-[1.0625rem] lg:leading-7">
          {role === "expert"
            ? "An account, and a link people book you through. It takes a minute."
            : "It keeps your bookings in one place. It takes a minute."}
        </p>
        <p className="mt-3 text-sm text-muted-foreground lg:mt-5">
          Already have an account?{" "}
          <Link
            href={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
            className="font-medium text-brand underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>

      <div>
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border bg-card p-5">
          {role === "expert" && site && (
            <div className="space-y-2">
              <Label htmlFor="handle">
                Your link <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <div
                className={cn(
                  "flex h-10 items-center rounded-md border bg-card px-3 text-base shadow-xs focus-within:ring-2 focus-within:ring-ring md:text-sm [@media(pointer:coarse)]:h-11",
                  handleTaken ? "border-destructive" : handleTaken === false ? "border-brand" : "border-input",
                )}
              >
                <span className="whitespace-nowrap text-muted-foreground">{site}/</span>
                <input
                  id="handle"
                  value={handle}
                  onChange={(e) => setHandle(handleFrom(e.target.value))}
                  placeholder="your-name"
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
                  handleTaken ? "text-destructive" : handleTaken === false ? "text-success-soft-foreground" : "text-muted-foreground",
                )}
              >
                {handle === ""
                  ? "The address people book you at. You can pick it later too."
                  : !looksLikeHandle(handle)
                    ? "3 to 30 lowercase letters, numbers or hyphens."
                    : handleTaken
                      ? "That link is taken. Try another."
                      : handleTaken === false
                        ? "No one has this link yet. You can change it later."
                        : "Checking…"}
              </p>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="fullName">Full name</Label>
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
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <Label htmlFor="password">Password</Label>
              <span id="password-hint" className="text-[0.8125rem] leading-none text-muted-foreground">
                At least 6 characters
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
            {isLoading ? "Creating account…" : "Create account"}
          </Button>
        </form>

        <OAuthButtons role={role} next={next} />

        <p className="mt-4 text-[0.8125rem] leading-5 text-muted-foreground">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="underline underline-offset-4 hover:text-foreground">
            terms
          </Link>{" "}
          and the{" "}
          <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
            privacy policy
          </Link>
          .
        </p>
      </div>
    </div>
  )
}
