"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { LoaderCircle, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { fieldWords } from "@/lib/expert-field"

interface ClientRecordProps {
  client: { id: string; name: string; email: string | null; contact: string; notes: string }
  field: string
  /** Nothing was ever booked, so the record can go. */
  removable: boolean
}

/** One client's record, as the expert keeps it: who they are, how to reach them, and notes nobody else reads. */
export function ClientRecord({ client, field, removable }: ClientRecordProps) {
  const [form, setForm] = useState({
    name: client.name,
    email: client.email ?? "",
    contact: client.contact,
    notes: client.notes,
  })
  const [pending, setPending] = useState<"save" | "remove" | null>(null)
  const router = useRouter()
  const { toast } = useToast()
  const words = fieldWords(field)
  const changed =
    form.name !== client.name || form.email !== (client.email ?? "") || form.contact !== client.contact || form.notes !== client.notes

  const save = async () => {
    if (!form.name.trim()) return
    setPending("save")
    const { error } = await createClient()
      .from("clients")
      .update({ name: form.name.trim(), email: form.email.trim() || null, contact: form.contact.trim(), notes: form.notes })
      .eq("id", client.id)
    setPending(null)
    if (error) {
      toast({
        title: "Couldn't save",
        description:
          error.code === "23505"
            ? `Another ${words.client} of yours has that email address.`
            : error.code === "23514"
              ? "Check the email address."
              : "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
      return
    }
    toast({ title: "Saved" })
    router.refresh()
  }

  const remove = async () => {
    setPending("remove")
    const { error } = await createClient().from("clients").delete().eq("id", client.id)
    setPending(null)
    if (error) {
      toast({ title: "Couldn't remove them", description: "Nothing changed.", variant: "destructive" })
      return
    }
    router.push("/expert/clients")
    router.refresh()
  }

  return (
    <section aria-label="Record" className="space-y-4 rounded-xl border bg-card p-5">
      <div className="space-y-2">
        <Label htmlFor="client-name">Name</Label>
        <Input id="client-name" value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="client-email">Email</Label>
        <Input
          id="client-email"
          type="email"
          inputMode="email"
          value={form.email}
          maxLength={254}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="client-contact">Phone or messenger</Label>
        <Input
          id="client-contact"
          value={form.contact}
          maxLength={120}
          onChange={(e) => setForm({ ...form, contact: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="client-notes">Your notes</Label>
        <Textarea
          id="client-notes"
          rows={8}
          maxLength={5000}
          placeholder="Level, goals, what you covered, what to do next time…"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
        <p className="text-[0.8125rem] leading-5 text-muted-foreground">Only you see these.</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        {removable ? (
          <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={remove} disabled={pending !== null}>
            {pending === "remove" ? <LoaderCircle className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
            Remove
          </Button>
        ) : (
          <span />
        )}
        <Button variant="pen" onClick={save} disabled={pending !== null || !changed || !form.name.trim()}>
          {pending === "save" && <LoaderCircle className="animate-spin" aria-hidden />}
          Save
        </Button>
      </div>
    </section>
  )
}
