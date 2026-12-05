"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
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
import { useUnreadMessages } from "@/hooks/use-unread-messages"
import { fieldArgs } from "@/lib/expert-field"
import { initials } from "@/lib/format"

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
  const t = useTranslations("clients")
  const chat = useTranslations("chat")
  const unread = useUnreadMessages(true)
  const words = fieldArgs(field)
  // The day inside "Next …" and "Last …", in the viewer's own time.
  const when = (iso: string) => () => <LocalTime iso={iso} variant="date" />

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
        title: t("list.toast.failed.title"),
        description:
          error.code === "23505"
            ? t("list.toast.failed.duplicate", { client: words.client })
            : error.code === "23514"
              ? t("list.toast.failed.email")
              : t("list.toast.failed.other"),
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
            {t("list.search.label", { client: words.client })}
          </Label>
          <Input
            id="client-search"
            type="search"
            placeholder={t("list.search.placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Button variant="outline" onClick={() => setAdding(true)} className="shrink-0">
          <Plus aria-hidden />
          {t("list.add", { client: words.client })}
        </Button>
      </div>

      {initial.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={Users}
            title={t("list.empty.title", { client: words.client })}
            description={t("list.empty.text", { client: words.client })}
          />
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{t("list.noMatch", { query: query.trim() })}</p>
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
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{client.name}</span>
                    {unread.byClient[client.id] ? (
                      <span
                        aria-label={chat("unread", { count: unread.byClient[client.id] })}
                        className="inline-flex h-[1.125rem] min-w-[1.125rem] shrink-0 items-center justify-center rounded-full bg-brand px-1 text-[0.6875rem] font-semibold leading-none text-brand-foreground tabular-nums"
                      >
                        {unread.byClient[client.id] > 9 ? "9+" : unread.byClient[client.id]}
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-[0.8125rem] leading-5 text-muted-foreground">
                    {[client.email, client.contact].filter(Boolean).join(" · ") || t("list.row.noContact")}
                  </p>
                </div>
                <div className="hidden shrink-0 text-right text-[0.8125rem] leading-5 text-muted-foreground sm:block">
                  <p className="tabular-nums">{t("list.row.held", { count: client.held, meeting: words.meeting })}</p>
                  <p>
                    {client.next
                      ? t.rich("list.row.next", { date: when(client.next) })
                      : client.last
                        ? t.rich("list.row.last", { date: when(client.last) })
                        : t("list.row.nothingBooked")}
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
            <DialogTitle>{t("list.dialog.title", { client: words.client })}</DialogTitle>
            <DialogDescription>{t("list.dialog.text")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-client-name">{t("list.dialog.name")}</Label>
              <Input
                id="new-client-name"
                value={draft.name}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-client-email">
                {t.rich("list.dialog.email", { optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}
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
                {t.rich("list.dialog.contact", { optional: (chunks) => <span className="font-normal text-muted-foreground">{chunks}</span> })}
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
              {t("list.dialog.submit", { client: words.client })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
