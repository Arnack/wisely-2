import { hasNotes, listLines, readNotes, wordPair } from "@/lib/session-notes"

interface ClientKeptProps {
  /** The client's sessions, each with what was written up from it (if anything). */
  sessions: { id: string; scheduled_at: string; status: string; session_notes?: unknown }[]
  /** "lesson", "session"… */
  meeting: string
  /** The client's first name. */
  name: string
  timezone: string
}

const MAX_WORDS_SHOWN = 12
const MAX_NOTES_SHOWN = 4

/**
 * What has gathered from the sessions with one client: the words taught so
 * far, the homework last set, and the notes by date. All of it comes from the
 * notes the expert wrote up; nothing here is typed in.
 */
export function ClientKept({ sessions, meeting, name, timezone }: ClientKeptProps) {
  const written = sessions
    .map((session) => ({
      at: session.scheduled_at,
      notes: readNotes(Array.isArray(session.session_notes) ? session.session_notes[0] : session.session_notes),
    }))
    .filter((item): item is { at: string; notes: NonNullable<ReturnType<typeof readNotes>> } => item.notes !== null && hasNotes(item.notes))
    .sort((a, b) => b.at.localeCompare(a.at))

  if (written.length === 0) return null

  // Every word once, the newest first.
  const seen = new Set<string>()
  const words = written
    .flatMap((item) => listLines(item.notes.words).map(wordPair))
    .filter((word) => {
      const key = word.term.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  const lastHomework = written.find((item) => item.notes.homework.trim() !== "")
  const withText = written.filter((item) => item.notes.notes.trim() !== "")

  const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: timezone })

  return (
    <section aria-labelledby="client-kept" className="space-y-5 rounded-xl border bg-card p-5">
      <div>
        <h2 id="client-kept" className="type-h3">
          Kept from your {meeting}s
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">From the notes you wrote up. {name} sees the ones you sent.</p>
      </div>

      {words.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">
            New words <span className="font-normal text-muted-foreground">· {words.length} so far</span>
          </h3>
          <dl className="mt-2 space-y-1.5 text-sm">
            {words.slice(0, MAX_WORDS_SHOWN).map((word) => (
              <div key={word.term} className="flex flex-wrap gap-x-2">
                <dt className="font-medium">{word.term}</dt>
                {word.meaning && <dd className="text-muted-foreground">{word.meaning}</dd>}
              </div>
            ))}
          </dl>
          {words.length > MAX_WORDS_SHOWN && (
            <details className="mt-1.5 text-sm">
              <summary className="cursor-pointer font-medium text-brand underline-offset-4 hover:underline">
                {words.length - MAX_WORDS_SHOWN} more
              </summary>
              <dl className="mt-1.5 space-y-1.5">
                {words.slice(MAX_WORDS_SHOWN).map((word) => (
                  <div key={word.term} className="flex flex-wrap gap-x-2">
                    <dt className="font-medium">{word.term}</dt>
                    {word.meaning && <dd className="text-muted-foreground">{word.meaning}</dd>}
                  </div>
                ))}
              </dl>
            </details>
          )}
        </div>
      )}

      {lastHomework && (
        <div>
          <h3 className="text-sm font-semibold">
            Homework <span className="font-normal text-muted-foreground">· set on {day(lastHomework.at)}</span>
          </h3>
          <ul className="mt-2 space-y-1 text-sm">
            {listLines(lastHomework.notes.homework).map((task, index) => (
              <li key={`${task}-${index}`} className="flex items-start gap-2">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                <span className="min-w-0">{task}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {withText.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">Notes</h3>
          <ul className="mt-2 space-y-3 text-sm">
            {withText.slice(0, MAX_NOTES_SHOWN).map((item) => (
              <li key={item.at}>
                <p className="flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-muted-foreground">
                  <span className="font-medium text-foreground">{day(item.at)}</span>
                  {item.notes.sharedAt ? "Sent" : "Not sent"}
                </p>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-line leading-6">{item.notes.notes.trim()}</p>
              </li>
            ))}
          </ul>
          {withText.length > MAX_NOTES_SHOWN && (
            <p className="mt-2 text-[0.8125rem] text-muted-foreground">
              And {withText.length - MAX_NOTES_SHOWN} earlier. Open a {meeting}'s Notes to read or change them.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
