"use client"

import type React from "react"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { safeNextPath } from "@/lib/auth"

/** Shown once after a Google or Apple sign-in that came without a name. */
export default function WelcomePage() {
  const [fullName, setFullName] = useState("")
  const [userId, setUserId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) setUserId(data.user.id)
      else router.replace("/login")
    })
  }, [router, supabase])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = fullName.trim()
    if (!userId || !name) return

    setIsSaving(true)
    const { error } = await supabase
      .from("users")
      .update({ full_name: name, updated_at: new Date().toISOString() })
      .eq("id", userId)

    if (error) {
      setIsSaving(false)
      toast({
        title: "Couldn't save your name",
        description: "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
      return
    }

    router.push(safeNextPath(new URLSearchParams(window.location.search).get("next")))
    router.refresh()
  }

  return (
    <div className="w-full max-w-sm">
      <h1 className="type-h1">What should we call you?</h1>
      <p className="mt-2 text-muted-foreground">People see this name on bookings and in calls.</p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-5 rounded-xl border bg-card p-5 sm:p-6">
        <div className="space-y-2">
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            autoComplete="name"
            maxLength={120}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
        </div>
        <Button type="submit" variant="pen" size="lg" className="w-full" disabled={isSaving || !userId}>
          {isSaving && <LoaderCircle className="animate-spin" aria-hidden />}
          {isSaving ? "Saving…" : "Continue"}
        </Button>
      </form>
    </div>
  )
}
