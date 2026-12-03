/**
 * What an expert does, and the words the site uses for it. Language tutors come
 * first (they are who Speak Pick is for at launch); IT consultants and anyone
 * else use the same pages with their own words. Safe to import in the browser.
 *
 * Only visible text changes with the field. Routes, code and database names stay
 * "expert", "appointment" and "user".
 */

export type ExpertField = "languages" | "it" | "other"

export const EXPERT_FIELDS: { value: ExpertField; label: string; short: string; hint: string }[] = [
  { value: "languages", label: "Language tutoring", short: "Languages", hint: "You teach a language." },
  { value: "it", label: "IT consulting", short: "IT & tech", hint: "Code reviews, architecture, careers in tech." },
  { value: "other", label: "Something else", short: "Other", hint: "Business, design, coaching and the rest." },
]

export function isExpertField(value: unknown): value is ExpertField {
  return value === "languages" || value === "it" || value === "other"
}

export interface FieldWords {
  /** "tutor", "consultant", "expert" */
  pro: string
  /** "lesson", "session" */
  meeting: string
  /** "student", "client" */
  client: string
  /** What the booking form suggests as a topic. */
  topicExample: string
  /** What the profile editor suggests as a title. */
  titleExample: string
  /** Tags the profile editor offers. */
  tags: string[]
}

const WORDS: Record<ExpertField, FieldWords> = {
  languages: {
    pro: "tutor",
    meeting: "lesson",
    client: "student",
    topicExample: "For example, speaking practice for IELTS",
    titleExample: "For example, English for IELTS and job interviews",
    tags: [
      "Conversation practice",
      "Business English",
      "IELTS",
      "TOEFL",
      "Cambridge exams",
      "Grammar",
      "Pronunciation",
      "For beginners",
      "For children",
      "Job interviews",
      "Writing",
      "Travel",
    ],
  },
  it: {
    pro: "consultant",
    meeting: "session",
    client: "client",
    topicExample: "For example, a review of my system design",
    titleExample: "For example, Senior backend engineer, 10 years in fintech",
    tags: [
      "Code review",
      "System design",
      "Architecture",
      "Interview preparation",
      "Career advice",
      "Frontend",
      "Backend",
      "DevOps",
      "Cloud",
      "Data",
      "Machine learning",
      "Security",
      "Mobile",
      "Startups",
    ],
  },
  other: {
    pro: "expert",
    meeting: "session",
    client: "client",
    topicExample: "For example, a review of my pricing page",
    titleExample: "For example, Product design lead",
    tags: ["Business", "Design", "Marketing", "Finance", "Legal", "Career coaching", "Product management", "Writing"],
  },
}

export function fieldWords(field: string | null | undefined): FieldWords {
  return WORDS[isExpertField(field) ? field : "other"]
}

/** "Tutor" from "tutor". */
export function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** Languages offered in the editor and the directory filter, by English name. Anything else can be typed. */
export const LANGUAGES = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Russian",
  "Ukrainian",
  "Polish",
  "Dutch",
  "Swedish",
  "Norwegian",
  "Danish",
  "Finnish",
  "Czech",
  "Greek",
  "Turkish",
  "Arabic",
  "Hebrew",
  "Hindi",
  "Mandarin Chinese",
  "Cantonese",
  "Japanese",
  "Korean",
  "Thai",
  "Vietnamese",
  "Indonesian",
]

/** The levels a spoken language can have, as stored. */
export const LEVELS = ["native", "c2", "c1", "b2", "b1", "a2", "a1"] as const
export type Level = (typeof LEVELS)[number]

export const LEVEL_LABELS: Record<Level, string> = {
  native: "Native",
  c2: "C2, proficient",
  c1: "C1, advanced",
  b2: "B2, upper intermediate",
  b1: "B1, intermediate",
  a2: "A2, elementary",
  a1: "A1, beginner",
}

/** "Native" or "C1": short, for badges. */
export function levelShort(level: string): string {
  return level === "native" ? "Native" : level.toUpperCase()
}

export interface Spoken {
  language: string
  level: Level
}

/** The spoken languages as stored, ignoring anything malformed. */
export function readSpeaks(value: unknown): Spoken[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is Spoken =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as Spoken).language === "string" &&
      (LEVELS as readonly string[]).includes((item as Spoken).level),
  )
}

export type VideoHost = "youtube" | "vimeo"

/**
 * The host and id of a YouTube or Vimeo link, or null. Only these are stored;
 * the embed address is always built by videoEmbedUrl, never taken from input.
 */
export function parseVideoUrl(input: string): { host: VideoHost; id: string } | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null
  const host = url.hostname.replace(/^www\.|^m\./, "")
  const parts = url.pathname.split("/").filter(Boolean)

  let youtube: string | null = null
  if (host === "youtu.be") youtube = parts[0] ?? null
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parts[0] === "watch") youtube = url.searchParams.get("v")
    else if (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") youtube = parts[1] ?? null
  }
  if (youtube !== null) return /^[A-Za-z0-9_-]{11}$/.test(youtube) ? { host: "youtube", id: youtube } : null

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = parts.find((part) => /^[0-9]{6,12}$/.test(part))
    return id ? { host: "vimeo", id } : null
  }
  return null
}

/** The address to embed, built from a stored host and id. Null if either is not of the expected shape. */
export function videoEmbedUrl(host: string | null, id: string | null): string | null {
  if (host === "youtube" && id && /^[A-Za-z0-9_-]{11}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`
  if (host === "vimeo" && id && /^[0-9]{6,12}$/.test(id)) return `https://player.vimeo.com/video/${id}?dnt=1`
  return null
}

/** The link a person would recognise, for the editor. */
export function videoWatchUrl(host: string | null, id: string | null): string {
  if (host === "youtube" && id) return `https://www.youtube.com/watch?v=${id}`
  if (host === "vimeo" && id) return `https://vimeo.com/${id}`
  return ""
}
