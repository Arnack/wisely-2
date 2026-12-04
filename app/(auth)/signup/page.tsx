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
import { SIGNUP_ROLE_COOKIE, rememberNextPath, safeNextPath } from "@/lib/auth"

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
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const asked = params.get("role")
    const from = params.get("next")
    setRole(asked === "expert" || (asked !== "user" && !from) ? "expert" : "user")
    setNext(safeNextPath(from))
  }, [])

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

  return (
    <div className="w-full max-w-sm">
      <h1 className="type-h1">{role === "expert" ? "Create your booking page" : "Create your account"}</h1>
      <p className="mt-2 text-muted-foreground">
        {role === "expert"
          ? "An account, and a link people book you through. It takes a minute."
          : "It keeps your bookings in one place. It takes a minute."}
      </p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-5 rounded-xl border bg-card p-5 sm:p-6">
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
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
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
          <p id="password-hint" className="text-[0.8125rem] text-muted-foreground">
            At least 6 characters.
          </p>
        </div>
        <Button type="submit" variant="pen" size="lg" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? "Creating account…" : "Create account"}
        </Button>
      </form>

      <OAuthButtons role={role} next={next} />

      <p className="mt-6 text-[0.8125rem] text-muted-foreground">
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

      <p className="mt-4 text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`}
          className="font-medium text-brand underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  )
}
