"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, LoaderCircle, Plus, Search, Users } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/empty-state"
import { LocalTime } from "@/components/local-time"
import { capitalise, fieldWords } from "@/lib/expert-field"
import { initials, plural } from "@/lib/format"

export interface ClientRow {
  id: string
  name: string
  email: string | null
  contact: string
  notes: string
  created_at: string
  /** Lessons that have taken place. */
  held: number
  /** The next one coming up, and the last one held. */
  next: string | null
  last: string | null
}

/** The expert's clients: find one, open one, add one by hand. */
export function ClientsList({ expertId, field, initial }: { expertId: string; field: string; initial: ClientRow[] }) {
  const [query, setQuery] = useState("")
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ name: "", email: "", contact: "" })
  const [pending, setPending] = useState(false)
  const router = useRouter()
  const { toast } = useToast()
  const words = fieldWords(field)

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return initial
    return initial.filter((client) =>
      [client.name, client.email ?? "", client.contact, client.notes].some((value) => value.toLowerCase().includes(term)),
    )
  }, [initial, query])

  const add = async () => {
    const name = draft.name.trim()
    if (!name) return
    setPending(true)
    const { data, error } = await createClient()
      .from("clients")
      .insert({ expert_id: expertId, name, email: draft.email.trim() || null, contact: draft.contact.trim() })
      .select("id")
      .single()
    setPending(false)
    if (error) {
      toast({
        title: "Couldn't add them",
        description:
          error.code === "23505"
            ? `You already have a ${words.client} with that email address.`
            : error.code === "23514"
              ? "Check the email address."
              : "Nothing changed. Try again in a moment.",
        variant: "destructive",
      })
      return
    }
    setAdding(false)
    setDraft({ name: "", email: "", contact: "" })
    router.push(`/expert/clients/${data.id}`)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Label htmlFor="client-search" className="sr-only">
            Find a {words.client}
          </Label>
          <Input
            id="client-search"
            type="search"
            placeholder="Name, email or something from your notes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Button variant="outline" onClick={() => setAdding(true)} className="shrink-0">
          <Plus aria-hidden />
          Add a {words.client}
        </Button>
      </div>

      {initial.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={Users}
            title={`No ${words.client}s yet`}
            description={`Everyone who books you through your link appears here. You can also add the ${words.client}s you already have.`}
          />
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Nobody matches “{query.trim()}”.</p>
      ) : (
        <ul className="row-list">
          {shown.map((client) => (
            <li key={client.id}>
              <Link
                href={`/expert/clients/${client.id}`}
                className="flex items-center gap-3 p-4 transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <Avatar>
                  <AvatarFallback>{initials(client.name)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{client.name}</p>
                  <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                    {[client.email, client.contact].filter(Boolean).join(" · ") || "No contact details"}
                  </p>
                </div>
                <div className="hidden shrink-0 text-right text-[0.8125rem] leading-5 text-muted-foreground sm:block">
                  <p className="tabular-nums">{plural(client.held, words.meeting)} held</p>
                  <p>
                    {client.next ? (
                      <>
                        Next <LocalTime iso={client.next} variant="date" />
                      </>
                    ) : client.last ? (
                      <>
                        Last <LocalTime iso={client.last} variant="date" />
                      </>
                    ) : (
                      "Nothing booked"
                    )}
                  </p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={adding} onOpenChange={(open) => !pending && setAdding(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a {words.client}</DialogTitle>
            <DialogDescription>
              For someone you already work with. If they book through your link with the same email address, the bookings
              join this record.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-client-name">Name</Label>
              <Input
                id="new-client-name"
                value={draft.name}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-client-email">
                Email <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="new-client-email"
                type="email"
                inputMode="email"
                value={draft.email}
                maxLength={254}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-client-contact">
                Phone or messenger <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="new-client-contact"
                value={draft.contact}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, contact: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="pen" onClick={add} disabled={pending || !draft.name.trim()}>
              {pending && <LoaderCircle className="animate-spin" aria-hidden />}
              Add {capitalise(words.client).toLowerCase()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
