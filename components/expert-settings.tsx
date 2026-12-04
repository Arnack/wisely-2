"use client"

import type React from "react"
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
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
        title: "Check your inbox",
        description: `Confirm the change from the email we sent to ${next}. Until then you sign in as before.`,
      })
      setEmailOpen(false)
      setEmail("")
    } catch (error) {
      console.error("Error updating email:", error)
      toast({
        title: "Couldn't change your email",
        description: "Nothing changed. Try again in a moment.",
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
        title: "The passwords don't match",
        description: "Type the same password in both fields.",
        variant: "destructive",
      })
      return
    }
    if (password.length < 6) {
      toast({ title: "That password is too short", description: "Use at least 6 characters.", variant: "destructive" })
      return
    }
    setPending(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      toast({ title: "Password changed", description: "Use the new one next time you sign in." })
      setPasswordOpen(false)
      setPassword("")
      setAgain("")
    } catch (error) {
      console.error("Error updating password:", error)
      toast({
        title: "Couldn't change your password",
        description: "Nothing changed. Try again in a moment.",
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
      <Row label="Email" value={user.email}>
        <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
          <DialogTrigger asChild>
            <Button variant="outline">Change email</Button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Change email</DialogTitle>
              <DialogDescription>We send a link to the new address. The change happens when you open it.</DialogDescription>
            </DialogHeader>
            <form onSubmit={changeEmail} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-email">New email</Label>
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
                Send confirmation link
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </Row>

      <Row label="Password" value="Choose one you don't use anywhere else.">
        <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
          <DialogTrigger asChild>
            <Button variant="outline">Change password</Button>
          </DialogTrigger>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Change password</DialogTitle>
              <DialogDescription>At least 6 characters.</DialogDescription>
            </DialogHeader>
            <form onSubmit={changePassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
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
                <Label htmlFor="confirm-password">New password again</Label>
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
                Change password
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </Row>

      {linked.map((provider) => (
        <Row
          key={provider}
          label={PROVIDER_NAMES[provider]}
          value={<span className="whitespace-normal">You can sign in with {PROVIDER_NAMES[provider]}.</span>}
        >
          <Badge variant="secondary">Connected</Badge>
        </Row>
      ))}

      {emails && (
        <Row
          label="Emails about bookings"
          value={
            <span className="whitespace-normal">
              A new booking or request, a cancellation, a change. The person who booked gets the same, with the link to their booking.
            </span>
          }
        >
          <Badge variant="secondary">Always on</Badge>
        </Row>
      )}

      <Row label="Plan" value={<Badge variant={pro ? "brand" : "secondary"}>{pro ? "Pro" : "Free"}</Badge>}>
        <Button variant="outline" asChild>
          <Link href="/billing">Plan and billing</Link>
        </Button>
      </Row>

      <Row label="Sign out" value="On this device only.">
        <Button variant="outline" onClick={signOut} disabled={leaving}>
          {leaving && <LoaderCircle className="animate-spin" aria-hidden />}
          Sign out
        </Button>
      </Row>

      <Row
        label="Delete account"
        value={
          <span className="whitespace-normal">
            We remove accounts by hand, so nothing is lost by accident. Write to{" "}
            <a
              href={`mailto:${BRAND.contactEmail}?subject=${encodeURIComponent("Delete my account")}`}
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              {BRAND.contactEmail}
            </a>
            .
          </span>
        }
      />
    </div>
  )
}
