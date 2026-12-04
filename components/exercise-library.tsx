"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowDown, ArrowUp, Pencil, Plus, Puzzle, Trash2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { EmptyState } from "@/components/empty-state"
import { KINDS, readItems, studentView, unitCount, type Kind } from "@/lib/exercises"

export interface LibraryRow {
  id: string
  kind: string
  title: string
  lesson: string
  position: number
  items: unknown
}

/** "8 gaps", "5 pairs": how much there is to answer. Null when the exercise cannot be read. */
function sizeOf(row: LibraryRow): string | null {
  const items = readItems(row.kind, row.items)
  if (!items) return null
  const kind = row.kind as Kind
  const count = unitCount(studentView({ kind, items }, row.id))
  const word = kind === "pairs" ? "pair" : kind === "order" ? (count === 1 && items.length === 1 ? "text" : "sentence") : kind === "groups" ? "word" : "gap"
  return `${count} ${word}${count === 1 ? "" : "s"}`
}

/**
 * A tutor's exercises, kept together by lesson. Within a lesson they stand in
 * the order they will be shown in a call. Without Pro the list can still be
 * read and cleared, and nothing else.
 */
export function ExerciseLibrary({ initial, pro }: { initial: LibraryRow[]; pro: boolean }) {
  const [rows, setRows] = useState(initial)
  const [removing, setRemoving] = useState<LibraryRow | null>(null)
  const [pending, setPending] = useState(false)
  const router = useRouter()
  const { toast } = useToast()

  // Lessons by name; exercises with no lesson come last.
  const lessons = [...new Set(rows.map((row) => row.lesson))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true })))
  const inLesson = (lesson: string) => rows.filter((row) => row.lesson === lesson).sort((a, b) => a.position - b.position)

  const shift = async (row: LibraryRow, by: -1 | 1) => {
    const list = inLesson(row.lesson)
    const at = list.findIndex((other) => other.id === row.id)
    const to = at + by
    if (to < 0 || to >= list.length) return
    const next = [...list]
    ;[next[at], next[to]] = [next[to], next[at]]
    const before = rows
    const placed = new Map(next.map((other, position) => [other.id, position]))
    setRows((now) => now.map((other) => (placed.has(other.id) ? { ...other, position: placed.get(other.id)! } : other)))
    const { error } = await createClient().rpc("exercise_order", { p_ids: next.map((other) => other.id) })
    if (error) {
      setRows(before)
      toast({ title: "Couldn't change the order", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
    }
  }

  const remove = async () => {
    if (!removing) return
    setPending(true)
    const { error } = await createClient().from("exercises").delete().eq("id", removing.id)
    setPending(false)
    if (error) {
      toast({ title: "Couldn't remove it", description: "Nothing changed. Try again in a moment.", variant: "destructive" })
      return
    }
    setRows((now) => now.filter((row) => row.id !== removing.id))
    setRemoving(null)
    router.refresh()
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border bg-card">
        <EmptyState
          icon={Puzzle}
          title="No exercises yet"
          description="Write the first one: a few lines, and it becomes gaps to fill, words to drag or pairs to match. You show it in a call and see every answer as it is given."
        >
          {pro && (
            <Button variant="pen" asChild>
              <Link href="/expert/exercises/new">
                <Plus aria-hidden />
                New exercise
              </Link>
            </Button>
          )}
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="space-y-7">
      {lessons.map((lesson) => {
        const list = inLesson(lesson)
        return (
          <section key={lesson || "none"} aria-label={lesson || "No lesson"}>
            <h2 className="type-h3 mb-3 flex items-baseline gap-2">
              {lesson || (lessons.length > 1 ? "No lesson" : "All exercises")}
              <span className="text-sm text-muted-foreground">{list.length}</span>
            </h2>
            <ul className="row-list">
              {list.map((row, at) => {
                const size = sizeOf(row)
                const kind = KINDS.find((entry) => entry.value === row.kind)
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
                    <span aria-hidden className="w-5 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
                      {at + 1}
                    </span>
                    {/* Wide enough to read: on a phone the buttons go to a line of their own. */}
                    <div className="min-w-[11rem] flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        <span className="min-w-0 break-words">{row.title}</span>
                        {size === null && <Badge variant="destructive">Can't be read</Badge>}
                      </p>
                      <p className="mt-0.5 text-[0.8125rem] leading-5 text-muted-foreground">
                        {size === null ? "Something is wrong with what was saved. Remove it and write it again." : `${kind?.name ?? row.kind} · ${size}`}
                      </p>
                    </div>
                    <div className="ml-auto flex items-center gap-0.5">
                      {pro && list.length > 1 && (
                        <>
                          <Button variant="ghost" size="icon" onClick={() => shift(row, -1)} disabled={at === 0} aria-label={`Move ${row.title} up`}>
                            <ArrowUp aria-hidden />
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => shift(row, 1)} disabled={at === list.length - 1} aria-label={`Move ${row.title} down`}>
                            <ArrowDown aria-hidden />
                          </Button>
                        </>
                      )}
                      {pro && size !== null && (
                        <Button variant="ghost" size="icon" asChild>
                          <Link href={`/expert/exercises/${row.id}`} aria-label={`Change ${row.title}`}>
                            <Pencil aria-hidden />
                          </Link>
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => setRemoving(row)} aria-label={`Remove ${row.title}`}>
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && !pending && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove “{removing?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>It leaves your library for good. Homework already given from it stays with the student.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void remove()
              }}
              disabled={pending}
            >
              {pending ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
