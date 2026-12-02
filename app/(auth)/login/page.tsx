"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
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
          title: "Couldn't sign you in",
          description: error.message,
          variant: "destructive",
        })
        return
      }

      router.push(next)
      router.refresh()
    } catch (error) {
      toast({
        title: "Couldn't sign you in",
        description: "Something went wrong on our side. Try again in a moment.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="w-full max-w-sm">
      <h1 className="type-h1">Welcome back</h1>
      <p className="mt-2 text-muted-foreground">Sign in to see your bookings.</p>

      {signInFailed && (
        <p
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-lg bg-warning-soft p-3.5 text-sm text-warning-soft-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          We couldn't finish signing you in. Try again.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-8 space-y-5 rounded-xl border bg-card p-5 sm:p-6">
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
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" variant="pen" size="lg" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="animate-spin" aria-hidden />}
          {isLoading ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <OAuthButtons next={next} />

      <p className="mt-6 text-sm text-muted-foreground">
        New here?{" "}
        <Link
          href={next === "/" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`}
          className="font-medium text-brand underline-offset-4 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </div>
  )
}
