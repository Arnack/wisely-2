/**
 * Interactive exercises: the one format, the one notation and the one judge.
 *
 * A tutor (or the AI drafting for them) writes an exercise as plain lines:
 *
 *   choice   She [went/has gone/goes] to Paris.        first option is right; [*a/*b/c] for several
 *   gaps     My favourite [colour|color] is blue.      | = also accepted
 *   bank     The English [language] is music.          a whole paragraph on one line; [went/goed] adds a wrong word to the bank
 *   pairs    apple = manzana
 *   order    I have lived here since 2019.             a sentence per line (or: the lines are one sequence)
 *   groups   Present simple: every day, usually        one group per line
 *
 * A backslash makes the next character plain text: he\/she, 2 \= 2.
 *
 * `parse` turns the lines into items, which hold the answer key. `studentView`
 * makes what a student may see: no key, everything shuffled. `judge` says
 * whether one answer is right. Answers are always texts ("went", "manzana"),
 * never positions, so a shuffled list gives nothing away and the same judge
 * works beside a call and for homework.
 *
 * Pure on purpose: no imports, so the builder, the call room, the server and
 * the tests (`node --test lib/exercises.test.mjs`) all run the same code.
 */

export type Kind = "choice" | "gaps" | "bank" | "pairs" | "order" | "groups"

export const KINDS: readonly { value: Kind; name: string; hint: string; how: string; instruction: string; example: string }[] = [
  {
    value: "choice",
    name: "Choose",
    hint: "Pick the right option inside the sentence.",
    how: "Put the options in brackets, the right one first: [went/has gone]. Several right ones get a star: [*a/*b/c]. True or false: The sun rises in the west. [False/True]",
    instruction: "Choose the right option.",
    example: "She [went/has gone/goes] to Paris last year.\nI [have lived/lived] here since 2019.",
  },
  {
    value: "gaps",
    name: "Type",
    hint: "Type the missing word.",
    how: "Put the answer in brackets: I [have] a cat. Other spellings that count go after a bar: [colour|color].",
    instruction: "Fill in the gaps.",
    example: "My favourite [colour|color] is blue.\nShe [has] two brothers.",
  },
  {
    value: "bank",
    name: "Drag words",
    hint: "Move words from a bank into the blanks of a text.",
    how: "Write the text and put brackets round the words to take out. A wrong word for the bank goes after a slash: [went/goed].",
    instruction: "Move the words into the gaps.",
    example: "The English [language] is music. The speech of any English speaker is [similar] to a sound of a brook: it is [harmonious/special], quick and soft.",
  },
  {
    value: "pairs",
    name: "Match",
    hint: "Match each item on the left with one on the right.",
    how: "One pair to a line: left = right.",
    instruction: "Match the pairs.",
    example: "apple = manzana\nbread = pan\nmilk = leche",
  },
  {
    value: "order",
    name: "Put in order",
    hint: "Put the words of a sentence, or the lines of a text, in order.",
    how: "One sentence to a line. Its words are shuffled for the student.",
    instruction: "Put the words in the right order.",
    example: "I have lived here since 2019.\nShe went to Rome last year.",
  },
  {
    value: "groups",
    name: "Sort",
    hint: "Sort words into groups.",
    how: "One group to a line: Name: word, word, word.",
    instruction: "Sort the words into the groups.",
    example: "Present simple: every day, usually, on Mondays\nPresent continuous: now, at the moment, today",
  },
]

export function isKind(value: unknown): value is Kind {
  return KINDS.some((kind) => kind.value === value)
}

/** How many tries a student has at a homework exercise. The database refuses a fourth. */
export const HOMEWORK_TRIES = 3

/** "First try 5 of 8 · best 8 of 8 · 2 tries", or that nothing was handed in yet. */
export function homeworkResult(attempts: { n: number; score: number; total: number }[]): string {
  if (attempts.length === 0) return "Not started"
  const sorted = [...attempts].sort((a, b) => a.n - b.n)
  const first = sorted[0]
  const best = sorted.reduce((top, attempt) => (attempt.score > top.score ? attempt : top), first)
  if (sorted.length === 1) return `First try ${first.score} of ${first.total}`
  return `First try ${first.score} of ${first.total} · best ${best.score} of ${best.total} · ${sorted.length} tries`
}

/** The same numbers the database checks. Change both together. */
export const LIMITS = {
  title: 80,
  instruction: 200,
  lesson: 60,
  source: 6000,
  passage: 3000,
  link: 300,
  items: 20,
  gaps: 12,
  options: 6,
  alternatives: 5,
  word: 60,
  side: 80,
  parts: 12,
  groups: 4,
  members: 10,
  /** Of the items as the database prints them, in bytes. */
  bytes: 10_000,
  /** Of what a student is sent, in characters: it has to fit one message of a call (14,000). */
  view: 12_000,
} as const

/** A sentence or a paragraph with blanks: `text` has one more piece than `gaps`. */
export interface TextItem {
  text: string[]
  /** ok: the right answers (choice: all to pick; gaps and bank: any one). no: wrong options, or extra words for the bank. */
  gaps: { ok: string[]; no: string[] }[]
}
export interface PairItem {
  left: string
  right: string
}
export interface OrderItem {
  parts: string[]
}
export interface GroupItem {
  name: string
  members: string[]
}
export type Item = TextItem | PairItem | OrderItem | GroupItem

export interface Exercise {
  kind: Kind
  title: string
  instruction: string
  items: Item[]
}

/** Which problem it is, whatever language it is said in. One for each sentence of `parse`; the builder keeps a message under each (`builder.problem.<code>`). */
export type ProblemCode =
  | "bracketInside"
  | "bracketUnopened"
  | "bracketUnclosed"
  | "answerEmpty"
  | "answerTooLong"
  | "noWrongOption"
  | "tooManyOptions"
  | "sameOptions"
  | "tooManySpellings"
  | "noAnswer"
  | "tooManyBlanks"
  | "pairShape"
  | "pairTooLong"
  | "pairRepeated"
  | "pairsTooFew"
  | "linesTooFew"
  | "linesTooMany"
  | "lineTooLong"
  | "wordsTooFew"
  | "wordsTooMany"
  | "wordTooLong"
  | "groupShape"
  | "groupTooLong"
  | "groupTooManyWords"
  | "wordRepeated"
  | "groupsTooFew"
  | "groupsTooMany"
  | "nothing"
  | "tooManyLines"
  | "sourceTooLong"
  | "tooLarge"

export interface Problem {
  /** 1-based line of the source; 0 for the exercise as a whole. */
  line: number
  /** The problem in English. */
  text: string
  /** The same problem by name, for a page that says it in its own language. */
  code: ProblemCode
  /** The numbers the sentence holds: `{ max: 12 }`. */
  values?: Record<string, number>
}

/* ───────────── Reading the notation ───────────── */

interface Char {
  c: string
  /** Written after a backslash: plain text, never a mark. */
  plain: boolean
}

function chars(line: string): Char[] {
  const out: Char[] = []
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) {
      out.push({ c: line[i + 1], plain: true })
      i++
    } else {
      out.push({ c: line[i], plain: false })
    }
  }
  return out
}

const textOf = (list: Char[]) =>
  list
    .map((item) => item.c)
    .join("")
    .replace(/\s+/g, " ")

/** Splits at a mark that was not escaped. `limit` 2 splits at the first one only. */
function splitAt(list: Char[], mark: string, limit = Infinity): Char[][] {
  const out: Char[][] = [[]]
  for (const item of list) {
    if (!item.plain && item.c === mark && out.length < limit) out.push([])
    else out[out.length - 1].push(item)
  }
  return out
}

/** How answers are compared: case, accents, kinds of quote and extra spaces do not count. */
export function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

const distinct = (values: string[]) => new Set(values.map(fold)).size === values.length

function parseTextLine(kind: "choice" | "gaps" | "bank", line: string, n: number, problems: Problem[]): TextItem | null {
  const text: string[] = []
  const gaps: TextItem["gaps"] = []
  let piece: Char[] = []
  let inside: Char[] | null = null

  for (const item of chars(line)) {
    if (!item.plain && item.c === "[") {
      if (inside) {
        problems.push({ line: n, code: "bracketInside", text: "A [ inside another [. Close the first with ] or write \\[ for a plain bracket." })
        return null
      }
      inside = []
    } else if (!item.plain && item.c === "]") {
      if (!inside) {
        problems.push({ line: n, code: "bracketUnopened", text: "A ] with no [ before it. Write \\] for a plain bracket." })
        return null
      }
      const options = splitAt(inside, "/")
      // A star marks a right option; with no star the first one is right.
      const starred = options.map((option) => {
        const first = option.findIndex((c) => c.c.trim() !== "")
        return first >= 0 && !option[first].plain && option[first].c === "*"
      })
      const clean = options.map((option, index) => {
        if (!starred[index]) return option
        const first = option.findIndex((c) => c.c.trim() !== "")
        return option.filter((_, at) => at !== first)
      })
      const right = starred.some(Boolean) ? clean.filter((_, index) => starred[index]) : [clean[0]]
      const wrong = clean.filter((option) => !right.includes(option))

      let ok: string[]
      if (kind === "choice") {
        ok = right.map((option) => textOf(option).trim())
      } else {
        // One right answer; | gives other spellings that count.
        ok = splitAt(right[0], "|").map((option) => textOf(option).trim())
      }
      const no = wrong.map((option) => textOf(option).trim()).filter(Boolean)

      if (ok.some((value) => value === "")) {
        problems.push({ line: n, code: "answerEmpty", text: "An empty answer in [ ]." })
        return null
      }
      if ([...ok, ...no].some((value) => value.length > LIMITS.word)) {
        problems.push({ line: n, code: "answerTooLong", values: { max: LIMITS.word }, text: `An answer is longer than ${LIMITS.word} characters.` })
        return null
      }
      if (kind === "choice") {
        if (no.length === 0) {
          problems.push({ line: n, code: "noWrongOption", text: "Give at least one wrong option: [right/wrong]." })
          return null
        }
        if (ok.length + no.length > LIMITS.options) {
          problems.push({ line: n, code: "tooManyOptions", values: { max: LIMITS.options }, text: `At most ${LIMITS.options} options in one [ ].` })
          return null
        }
        if (!distinct([...ok, ...no])) {
          problems.push({ line: n, code: "sameOptions", text: "Two options in one [ ] are the same." })
          return null
        }
      } else if (ok.length > LIMITS.alternatives) {
        problems.push({ line: n, code: "tooManySpellings", values: { max: LIMITS.alternatives }, text: `At most ${LIMITS.alternatives} accepted spellings in one [ ].` })
        return null
      }

      text.push(textOf(piece))
      // Typed gaps have no use for wrong options; a bank keeps them as extra words.
      gaps.push({ ok, no: kind === "gaps" ? [] : no.slice(0, LIMITS.options - 1) })
      piece = []
      inside = null
    } else if (inside) {
      inside.push(item)
    } else {
      piece.push(item)
    }
  }

  if (inside) {
    problems.push({ line: n, code: "bracketUnclosed", text: "A [ that is never closed." })
    return null
  }
  if (gaps.length === 0) {
    problems.push({ line: n, code: "noAnswer", text: "No answer on this line. Put the answer in brackets: I [have] a cat." })
    return null
  }
  if (gaps.length > LIMITS.gaps) {
    problems.push({ line: n, code: "tooManyBlanks", values: { max: LIMITS.gaps }, text: `At most ${LIMITS.gaps} blanks on one line. Start a new line.` })
    return null
  }
  text.push(textOf(piece))
  // The line's own edges are trimmed; spaces around a blank stay.
  text[0] = text[0].replace(/^\s+/, "")
  text[text.length - 1] = text[text.length - 1].replace(/\s+$/, "")
  return { text, gaps }
}

export interface ParseOptions {
  /** order: all the lines together are one thing to put in order (the sentences of a text). */
  sequence?: boolean
}

/** Turns the tutor's lines into items. Lines with a problem are left out and reported. */
export function parse(kind: Kind, source: string, options: ParseOptions = {}): { items: Item[]; problems: Problem[] } {
  const problems: Problem[] = []
  const items: Item[] = []
  const lines = source.split("\n").map((line, index) => ({ line: line.trim(), n: index + 1 }))
  const filled = lines.filter((entry) => entry.line !== "")

  if (kind === "choice" || kind === "gaps" || kind === "bank") {
    for (const { line, n } of filled) {
      const item = parseTextLine(kind, line, n, problems)
      if (item) items.push(item)
    }
  } else if (kind === "pairs") {
    for (const { line, n } of filled) {
      const halves = splitAt(chars(line), "=", 2)
      const left = halves[0] ? textOf(halves[0]).trim() : ""
      const right = halves[1] ? textOf(halves[1]).trim() : ""
      if (halves.length < 2 || !left || !right) {
        problems.push({ line: n, code: "pairShape", text: "Write a pair as: left = right." })
      } else if (left.length > LIMITS.side || right.length > LIMITS.side) {
        problems.push({ line: n, code: "pairTooLong", values: { max: LIMITS.side }, text: `Each side of a pair is at most ${LIMITS.side} characters.` })
      } else if (items.some((item) => fold((item as PairItem).left) === fold(left))) {
        problems.push({ line: n, code: "pairRepeated", text: "This left side is there already." })
      } else {
        items.push({ left, right })
      }
    }
    if (items.length === 1 && problems.length === 0) problems.push({ line: 0, code: "pairsTooFew", text: "A matching exercise needs at least two pairs." })
  } else if (kind === "order") {
    if (options.sequence) {
      const parts = filled.map((entry) => textOf(chars(entry.line)).trim())
      if (parts.length < 2) problems.push({ line: 0, code: "linesTooFew", text: "Give at least two lines to put in order." })
      else if (parts.length > LIMITS.parts) problems.push({ line: 0, code: "linesTooMany", values: { max: LIMITS.parts }, text: `At most ${LIMITS.parts} lines to put in order.` })
      else if (parts.some((part) => part.length > LIMITS.side * 2)) problems.push({ line: 0, code: "lineTooLong", text: "A line is too long to move about. Shorten it." })
      else items.push({ parts })
    } else {
      for (const { line, n } of filled) {
        const parts = textOf(chars(line)).trim().split(" ").filter(Boolean)
        if (parts.length < 2) problems.push({ line: n, code: "wordsTooFew", text: "A sentence to put in order needs at least two words." })
        else if (parts.length > LIMITS.parts) problems.push({ line: n, code: "wordsTooMany", values: { max: LIMITS.parts }, text: `At most ${LIMITS.parts} words in a sentence to put in order.` })
        else if (parts.some((part) => part.length > LIMITS.word)) problems.push({ line: n, code: "wordTooLong", values: { max: LIMITS.word }, text: `A word is longer than ${LIMITS.word} characters.` })
        else items.push({ parts })
      }
    }
  } else {
    const seen: string[] = []
    for (const { line, n } of filled) {
      const halves = splitAt(chars(line), ":", 2)
      const name = halves[0] ? textOf(halves[0]).trim() : ""
      const members = halves[1]
        ? splitAt(halves[1], ",")
            .map((member) => textOf(member).trim())
            .filter(Boolean)
        : []
      if (halves.length < 2 || !name || members.length === 0) {
        problems.push({ line: n, code: "groupShape", text: "Write a group as: Name: word, word, word." })
      } else if (name.length > LIMITS.word || members.some((member) => member.length > LIMITS.word)) {
        problems.push({ line: n, code: "groupTooLong", values: { max: LIMITS.word }, text: `A group's name and each word are at most ${LIMITS.word} characters.` })
      } else if (members.length > LIMITS.members) {
        problems.push({ line: n, code: "groupTooManyWords", values: { max: LIMITS.members }, text: `At most ${LIMITS.members} words in a group.` })
      } else if (members.some((member) => seen.includes(fold(member))) || !distinct(members)) {
        problems.push({ line: n, code: "wordRepeated", text: "A word is in two groups, or twice in one. Each word goes in one place." })
      } else {
        seen.push(...members.map(fold))
        items.push({ name, members })
      }
    }
    if (problems.length === 0 && items.length < 2) problems.push({ line: 0, code: "groupsTooFew", text: "Sorting needs at least two groups." })
    if (items.length > LIMITS.groups) problems.push({ line: 0, code: "groupsTooMany", values: { max: LIMITS.groups }, text: `At most ${LIMITS.groups} groups.` })
  }

  if (problems.length === 0 && items.length === 0) problems.push({ line: 0, code: "nothing", text: "Nothing here yet." })
  if (items.length > LIMITS.items) problems.push({ line: 0, code: "tooManyLines", values: { max: LIMITS.items }, text: `At most ${LIMITS.items} lines in one exercise. Make a second one.` })
  if (source.length > LIMITS.source) problems.push({ line: 0, code: "sourceTooLong", values: { max: LIMITS.source }, text: `The text is longer than ${LIMITS.source} characters. Split it in two exercises.` })
  if (storedSize(items) > LIMITS.bytes || (items.length > 0 && items.length <= LIMITS.items && JSON.stringify(studentView({ kind, items }, "size")).length > LIMITS.view)) {
    problems.push({ line: 0, code: "tooLarge", text: "This exercise is too large to show in a call. Shorten it or split it in two." })
  }
  return { items, problems }
}

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/**
 * The size of items as the database counts it. Postgres prints jsonb with a
 * space after every comma and colon, so its count is larger than
 * JSON.stringify's; an exercise measured the short way could look fine here
 * and be refused on saving.
 */
export function storedSize(value: unknown): number {
  const print = (part: unknown): string =>
    Array.isArray(part)
      ? `[${part.map(print).join(", ")}]`
      : part && typeof part === "object"
        ? `{${Object.entries(part)
            .map(([key, inner]) => `${JSON.stringify(key)}: ${print(inner)}`)
            .join(", ")}}`
        : JSON.stringify(part)
  return byteLength(print(value))
}

/* ───────────── What the student sees ───────────── */

export type View =
  | { kind: "choice"; items: { text: string[]; gaps: { options: string[]; /** How many options are right: 1, or "choose two". */ pick: number }[] }[] }
  | { kind: "gaps"; items: { text: string[] }[] }
  | { kind: "bank"; items: { text: string[] }[]; bank: string[] }
  | { kind: "pairs"; lefts: string[]; rights: string[] }
  | { kind: "order"; items: { parts: string[] }[] }
  | { kind: "groups"; names: string[]; pool: string[] }

/** A student's answer to one unit: a text, or several (options picked together, parts in an order). */
export type Answer = string | string[]
export type Mark = "right" | "wrong"

/** The same seed gives the same shuffle: a view is made once and shown again unchanged. */
function shuffler(seed: string) {
  let state = 2166136261
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i)
    state = Math.imul(state, 16777619)
  }
  const next = () => {
    state += 0x6d2b79f5
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return <T>(list: T[]): T[] => {
    const out = [...list]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
}

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index])

/** The exercise without its key, shuffled. Nothing in it tells a right answer from a wrong one. */
export function studentView(exercise: Pick<Exercise, "kind" | "items">, seed: string): View {
  const shuffle = shuffler(seed)
  const { kind } = exercise

  if (kind === "choice") {
    return {
      kind,
      items: (exercise.items as TextItem[]).map((item) => ({
        text: item.text,
        gaps: item.gaps.map((gap) => ({ options: shuffle([...gap.ok, ...gap.no]), pick: gap.ok.length })),
      })),
    }
  }
  if (kind === "gaps") {
    return { kind, items: (exercise.items as TextItem[]).map((item) => ({ text: item.text })) }
  }
  if (kind === "bank") {
    const items = exercise.items as TextItem[]
    const words = items.flatMap((item) => item.gaps.flatMap((gap) => [gap.ok[0], ...gap.no]))
    return { kind, items: items.map((item) => ({ text: item.text })), bank: shuffle(words) }
  }
  if (kind === "pairs") {
    const items = exercise.items as PairItem[]
    return { kind, lefts: items.map((item) => item.left), rights: shuffle(items.map((item) => item.right)) }
  }
  if (kind === "order") {
    return {
      kind,
      items: (exercise.items as OrderItem[]).map((item) => {
        let parts = shuffle(item.parts)
        // A shuffle that lands on the answer is no exercise: move the first part to the end.
        if (sameOrder(parts, item.parts) && new Set(item.parts).size > 1) parts = [...parts.slice(1), parts[0]]
        return { parts }
      }),
    }
  }
  const groups = exercise.items as GroupItem[]
  return { kind, names: groups.map((group) => group.name), pool: shuffle(groups.flatMap((group) => group.members)) }
}

/** How many things there are to answer: blanks, pairs, sentences to order, words to sort. */
export function unitCount(view: View): number {
  if (view.kind === "choice" || view.kind === "gaps" || view.kind === "bank") {
    return view.items.reduce((total, item) => total + item.text.length - 1, 0)
  }
  if (view.kind === "pairs") return view.lefts.length
  if (view.kind === "order") return view.items.length
  return view.pool.length
}

/** The number of the first blank of each item, so a blank has one number across the exercise. */
export function unitOffsets(view: View): number[] {
  if (view.kind !== "choice" && view.kind !== "gaps" && view.kind !== "bank") return []
  const offsets: number[] = []
  let at = 0
  // A text item has one more piece of text than blanks, whatever the kind.
  for (const item of view.items) {
    offsets.push(at)
    at += item.text.length - 1
  }
  return offsets
}

function gapAt(items: TextItem[], unit: number): TextItem["gaps"][number] | null {
  let at = unit
  for (const item of items) {
    if (at < item.gaps.length) return item.gaps[at]
    at -= item.gaps.length
  }
  return null
}

/** The right answer to each unit, in the view's own numbering: what "Show the answers" reveals. */
export function keyOf(exercise: Pick<Exercise, "kind" | "items">, view: View): Answer[] {
  if (exercise.kind === "choice") {
    return (exercise.items as TextItem[]).flatMap((item) => item.gaps.map((gap) => (gap.ok.length > 1 ? gap.ok : gap.ok[0])))
  }
  if (exercise.kind === "gaps" || exercise.kind === "bank") {
    return (exercise.items as TextItem[]).flatMap((item) => item.gaps.map((gap) => gap.ok[0]))
  }
  if (exercise.kind === "pairs") return (exercise.items as PairItem[]).map((item) => item.right)
  if (exercise.kind === "order") return (exercise.items as OrderItem[]).map((item) => item.parts)
  const groups = exercise.items as GroupItem[]
  const pool = view.kind === "groups" ? view.pool : []
  return pool.map((word) => groups.find((group) => group.members.some((member) => fold(member) === fold(word)))?.name ?? "")
}

/** Is this answer to this unit right? An empty answer is never right. */
export function judge(exercise: Pick<Exercise, "kind" | "items">, view: View, unit: number, answer: Answer): Mark {
  const one = typeof answer === "string" ? answer : ""
  const many = Array.isArray(answer) ? answer : []

  if (exercise.kind === "choice") {
    const gap = gapAt(exercise.items as TextItem[], unit)
    if (!gap) return "wrong"
    if (gap.ok.length > 1) {
      const picked = new Set(many.map(fold))
      return picked.size === gap.ok.length && gap.ok.every((value) => picked.has(fold(value))) ? "right" : "wrong"
    }
    return fold(one) === fold(gap.ok[0]) ? "right" : "wrong"
  }
  if (exercise.kind === "gaps" || exercise.kind === "bank") {
    const gap = gapAt(exercise.items as TextItem[], unit)
    return gap && one.trim() !== "" && gap.ok.some((value) => fold(value) === fold(one)) ? "right" : "wrong"
  }
  if (exercise.kind === "pairs") {
    const item = (exercise.items as PairItem[])[unit]
    return item && one.trim() !== "" && fold(item.right) === fold(one) ? "right" : "wrong"
  }
  if (exercise.kind === "order") {
    const item = (exercise.items as OrderItem[])[unit]
    // By text, so two equal words may swap places and still be right.
    return item && many.length === item.parts.length && item.parts.every((part, index) => fold(part) === fold(many[index])) ? "right" : "wrong"
  }
  const key = keyOf(exercise, view)[unit]
  return typeof key === "string" && key !== "" && fold(key) === fold(one) ? "right" : "wrong"
}

/** Nothing answered: an empty text, or no parts. Such a unit gets no mark at all. */
export function isBlank(answer: Answer | null | undefined): boolean {
  if (answer == null) return true
  return typeof answer === "string" ? answer.trim() === "" : answer.length === 0
}

/**
 * Whether an answer is whole enough to be marked. Someone half way through
 * choosing two options, or through putting a sentence in order, is not wrong yet.
 */
export function isWhole(view: View, unit: number, answer: Answer | null | undefined): boolean {
  if (isBlank(answer)) return false
  if (view.kind === "order") return Array.isArray(answer) && answer.length === (view.items[unit]?.parts.length ?? 0)
  if (view.kind === "choice") {
    let at = unit
    for (const item of view.items) {
      if (at < item.gaps.length) {
        const pick = item.gaps[at].pick
        return pick > 1 ? Array.isArray(answer) && answer.length >= pick : true
      }
      at -= item.gaps.length
    }
    return false
  }
  return true
}

/** How an exercise stands: of its units, how many are answered right and how many wrong. */
export function tally(view: View, answers: readonly (Answer | null | undefined)[], marks: readonly (Mark | null | undefined)[]) {
  const total = unitCount(view)
  let right = 0
  let wrong = 0
  for (let unit = 0; unit < total; unit++) {
    if (!isWhole(view, unit, answers[unit])) continue
    if (marks[unit] === "right") right += 1
    else if (marks[unit] === "wrong") wrong += 1
  }
  return { total, right, wrong }
}

/** An answer as it came over a wire, made safe to keep: short texts only. */
export function readAnswer(value: unknown): Answer | null {
  if (typeof value === "string") return value.slice(0, LIMITS.side * 2)
  if (Array.isArray(value) && value.length <= LIMITS.parts && value.every((part) => typeof part === "string")) {
    return (value as string[]).map((part) => part.slice(0, LIMITS.side * 2))
  }
  return null
}

/* ───────────── Reading stored items ───────────── */

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max
const isTexts = (value: unknown, min: number, max: number, each: number): value is string[] =>
  Array.isArray(value) && value.length >= min && value.length <= max && value.every((item) => isText(item, each))

/**
 * Items as they come out of the database, checked. The function that saves an
 * exercise can be called without going through the builder, so nothing that
 * draws an exercise trusts its shape: a bad one gives null, and its own card
 * says so, while the rest of the page carries on.
 */
export function readItems(kind: unknown, value: unknown): Item[] | null {
  if (!isKind(kind) || !Array.isArray(value) || value.length < 1 || value.length > LIMITS.items) return null
  const items: Item[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null
    const item = raw as Record<string, unknown>
    if (kind === "choice" || kind === "gaps" || kind === "bank") {
      if (!Array.isArray(item.gaps) || item.gaps.length < 1 || item.gaps.length > LIMITS.gaps) return null
      if (!isTexts(item.text, item.gaps.length + 1, item.gaps.length + 1, LIMITS.source)) return null
      const gaps: TextItem["gaps"] = []
      for (const rawGap of item.gaps) {
        const gap = rawGap as Record<string, unknown> | null
        if (!gap || !isTexts(gap.ok, 1, LIMITS.options, LIMITS.word) || !isTexts(gap.no, 0, LIMITS.options, LIMITS.word)) return null
        if (gap.ok.some((option) => option.trim() === "")) return null
        if (kind === "choice" && gap.no.length === 0) return null
        gaps.push({ ok: gap.ok, no: gap.no })
      }
      items.push({ text: item.text, gaps })
    } else if (kind === "pairs") {
      if (!isText(item.left, LIMITS.side) || !isText(item.right, LIMITS.side) || !item.left || !item.right) return null
      items.push({ left: item.left, right: item.right })
    } else if (kind === "order") {
      if (!isTexts(item.parts, 2, LIMITS.parts, LIMITS.side * 2)) return null
      items.push({ parts: item.parts })
    } else {
      if (!isText(item.name, LIMITS.word) || !item.name || !isTexts(item.members, 1, LIMITS.members, LIMITS.word)) return null
      items.push({ name: item.name, members: item.members })
    }
  }
  if (kind === "pairs" && items.length < 2) return null
  if (kind === "groups" && (items.length < 2 || items.length > LIMITS.groups)) return null
  return items
}

/**
 * A view as it came over a call, checked. It is drawn on the student's screen
 * as it stands, so anything that is not exactly a view is refused.
 */
export function readView(value: unknown): View | null {
  if (!value || typeof value !== "object") return null
  const view = value as Record<string, unknown>
  const rows = (list: unknown): Record<string, unknown>[] | null =>
    Array.isArray(list) && list.length >= 1 && list.length <= LIMITS.items && list.every((row) => row && typeof row === "object") ? (list as Record<string, unknown>[]) : null

  if (view.kind === "choice" || view.kind === "gaps" || view.kind === "bank") {
    const list = rows(view.items)
    if (!list) return null
    const texts: string[][] = []
    for (const row of list) {
      if (!isTexts(row.text, 2, LIMITS.gaps + 1, LIMITS.source)) return null
      texts.push(row.text)
    }
    if (view.kind === "gaps") return { kind: "gaps", items: texts.map((text) => ({ text })) }
    if (view.kind === "bank") {
      if (!isTexts(view.bank, 1, LIMITS.items * LIMITS.gaps * LIMITS.options, LIMITS.word)) return null
      return { kind: "bank", items: texts.map((text) => ({ text })), bank: view.bank }
    }
    const items: { text: string[]; gaps: { options: string[]; pick: number }[] }[] = []
    for (const [at, row] of list.entries()) {
      if (!Array.isArray(row.gaps) || row.gaps.length !== texts[at].length - 1) return null
      const gaps: { options: string[]; pick: number }[] = []
      for (const raw of row.gaps) {
        const gap = raw as Record<string, unknown> | null
        if (!gap || !isTexts(gap.options, 2, LIMITS.options * 2, LIMITS.word)) return null
        if (typeof gap.pick !== "number" || !Number.isInteger(gap.pick) || gap.pick < 1 || gap.pick >= gap.options.length) return null
        gaps.push({ options: gap.options, pick: gap.pick })
      }
      items.push({ text: texts[at], gaps })
    }
    return { kind: "choice", items }
  }
  if (view.kind === "pairs") {
    if (!isTexts(view.lefts, 2, LIMITS.items, LIMITS.side) || !isTexts(view.rights, view.lefts.length, view.lefts.length, LIMITS.side)) return null
    return { kind: "pairs", lefts: view.lefts, rights: view.rights }
  }
  if (view.kind === "order") {
    const list = rows(view.items)
    if (!list) return null
    const items: { parts: string[] }[] = []
    for (const row of list) {
      if (!isTexts(row.parts, 2, LIMITS.parts, LIMITS.side * 2)) return null
      items.push({ parts: row.parts })
    }
    return { kind: "order", items }
  }
  if (view.kind === "groups") {
    if (!isTexts(view.names, 2, LIMITS.groups, LIMITS.word) || !isTexts(view.pool, 2, LIMITS.groups * LIMITS.members, LIMITS.word)) return null
    return { kind: "groups", names: view.names, pool: view.pool }
  }
  return null
}

/** A YouTube address as the id to embed, or null. Nothing else is embedded. */
export function youtubeId(link: string): string | null {
  const match = link.trim().match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{11})(?:[?&#].*)?$/)
  return match ? match[1] : null
}

/** A link a tutor may put above an exercise: https only. */
export function safeLink(link: string): string | null {
  const value = link.trim()
  if (value === "" || value.length > LIMITS.link) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.toString() : null
  } catch {
    return null
  }
}
