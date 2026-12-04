/** What an expert writes up from a session, for the person they met. */
export interface SessionNotes {
  notes: string
  /** One to a line: "word: what it means". */
  words: string
  /** One task to a line. */
  homework: string
  /** When it was sent to the client. Null: a draft only the expert sees. */
  sharedAt: string | null
}

/** The most each part may hold. The database refuses more. */
export const NOTES_LIMITS = { notes: 4000, words: 2000, homework: 2000 } as const

export const EMPTY_NOTES: SessionNotes = { notes: "", words: "", homework: "", sharedAt: null }

export function hasNotes(value: Pick<SessionNotes, "notes" | "words" | "homework">): boolean {
  return value.notes.trim() !== "" || value.words.trim() !== "" || value.homework.trim() !== ""
}

/** The lines of a list typed one to a line, with a leading dash or number taken off. */
export function listLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-–—•*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
}

/** "off the beaten track: far from tourists" as a word and its meaning. A line with no divider is a word alone. */
export function wordPair(line: string): { term: string; meaning: string } {
  const cut = line.match(/^(.+?)\s*(?::|\s[-–—]\s|=)\s*(.+)$/)
  return cut ? { term: cut[1].trim(), meaning: cut[2].trim() } : { term: line, meaning: "" }
}

/** A row of `session_notes`, or the reply of the function that saves it, as the pages use it. */
export function readNotes(row: unknown): SessionNotes | null {
  if (!row || typeof row !== "object") return null
  const value = row as Record<string, unknown>
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : "")
  return { notes: text("notes"), words: text("words"), homework: text("homework"), sharedAt: typeof value.shared_at === "string" ? value.shared_at : null }
}
