// Every language's messages against English. Run with: node --test messages/catalogue.test.mjs
//
// A translation can be wrong in ways nobody reading the page in English will
// ever see: a key left out, a placeholder renamed, a plural with no "other",
// an apostrophe that swallows the name after it. This reads the files the way
// the site does and says which message in which language is at fault.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { parse, TYPE } from "@formatjs/icu-messageformat-parser"
import { DEFAULT_LOCALE, ENABLED_LOCALES, LOCALES, NAMESPACES } from "../lib/i18n.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const read = (locale, namespace) => {
  const file = path.join(here, locale, `${namespace}.json`)
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null
}

/** { "cancel.title": "Cancel this booking?" } */
function flat(tree, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(tree)) {
    const name = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === "object") flat(value, name, out)
    else out[name] = value
  }
  return out
}

/** What a message asks to be given: its arguments and tags, and whether every choice has an "other". */
function shape(message) {
  const args = new Set()
  const tags = new Set()
  const problems = []
  const walk = (parts) => {
    for (const part of parts) {
      if (part.type === TYPE.argument || part.type === TYPE.number || part.type === TYPE.date || part.type === TYPE.time) args.add(part.value)
      if (part.type === TYPE.select || part.type === TYPE.plural) {
        args.add(part.value)
        if (!part.options.other) problems.push(`{${part.value}} has no "other"`)
        for (const option of Object.values(part.options)) walk(option.value)
      }
      if (part.type === TYPE.tag) {
        tags.add(part.value)
        walk(part.children)
      }
    }
  }
  walk(parse(message, { ignoreTag: false }))
  return { args: [...args].sort(), tags: [...tags].sort(), problems }
}

const english = Object.fromEntries(NAMESPACES.map((namespace) => [namespace, flat(read(DEFAULT_LOCALE, namespace) ?? {})]))

test("English: every file is there and every message is well formed", () => {
  for (const namespace of NAMESPACES) {
    assert.ok(read(DEFAULT_LOCALE, namespace), `messages/en/${namespace}.json is missing`)
    for (const [key, message] of Object.entries(english[namespace])) {
      assert.equal(typeof message, "string", `en ${namespace}.${key} is not text`)
      assert.ok(!message.includes("'"), `en ${namespace}.${key}: use ’ and never ' (it hides the placeholder after it)`)
      const { problems } = shape(message)
      assert.deepEqual(problems, [], `en ${namespace}.${key}`)
    }
  }
  // Folders of messages that no language in the list owns.
  for (const entry of readdirSync(here, { withFileTypes: true })) {
    if (entry.isDirectory()) assert.ok(LOCALES.includes(entry.name), `messages/${entry.name} is not one of the site's languages`)
  }
})

for (const locale of LOCALES.filter((value) => value !== DEFAULT_LOCALE)) {
  const present = NAMESPACES.some((namespace) => read(locale, namespace))
  const enabled = ENABLED_LOCALES.includes(locale)
  test(`${locale}: matches English`, { skip: !present && !enabled ? "not translated yet" : false }, () => {
    const faults = []
    for (const namespace of NAMESPACES) {
      const file = read(locale, namespace)
      if (!file) {
        // A language that is switched on has to be whole; one still being written may lack files.
        if (enabled) faults.push(`${namespace}.json is missing`)
        continue
      }
      const messages = flat(file)
      for (const key of Object.keys(english[namespace])) if (!(key in messages)) faults.push(`${namespace}.${key} is missing`)
      for (const [key, message] of Object.entries(messages)) {
        const source = english[namespace][key]
        if (source === undefined) {
          faults.push(`${namespace}.${key} is not in English`)
          continue
        }
        if (typeof message !== "string" || message.trim() === "") {
          faults.push(`${namespace}.${key} is empty`)
          continue
        }
        if (message.includes("'")) faults.push(`${namespace}.${key} has a ' (use ’)`)
        // The underlined word is a box of its own: a comma after it can be left alone at the start of the next line.
        if (/<\/pen>[,，、。.!！?？:;]/.test(message)) faults.push(`${namespace}.${key}: put the punctuation after </pen> inside the tag`)
        let theirs
        try {
          theirs = shape(message)
        } catch (error) {
          faults.push(`${namespace}.${key} does not parse: ${error.message}`)
          continue
        }
        const ours = shape(source)
        if (theirs.args.join() !== ours.args.join()) faults.push(`${namespace}.${key} takes {${theirs.args}} where English takes {${ours.args}}`)
        if (theirs.tags.join() !== ours.tags.join()) faults.push(`${namespace}.${key} has tags <${theirs.tags}> where English has <${ours.tags}>`)
        for (const problem of theirs.problems) faults.push(`${namespace}.${key}: ${problem}`)
      }
    }
    assert.deepEqual(faults, [], `${faults.length} fault(s) in ${locale}`)
  })
}

// The exercise editor offers an example for each kind of exercise, written in
// the notation the program reads. A translated example has to stay valid in
// it (a full-width comma or bracket from another keyboard is enough to break
// one), or "Start from an example" would hand a tutor something that cannot
// be saved.
test("every language: the example for each kind of exercise is valid in the notation", async () => {
  const { KINDS, parse: parseExercise } = await import("../lib/exercises.ts")
  const faults = []
  for (const locale of LOCALES) {
    const builder = read(locale, "builder")
    if (!builder?.kind) continue
    for (const { value: kind } of KINDS) {
      const example = builder.kind[kind]?.example
      if (typeof example !== "string") continue
      const { items, problems } = parseExercise(kind, example)
      if (problems.length > 0) faults.push(`${locale} builder.kind.${kind}.example: line ${problems[0].line}: ${problems[0].text}`)
      else if (items.length === 0) faults.push(`${locale} builder.kind.${kind}.example gives no exercise`)
    }
  }
  assert.deepEqual(faults, [])
})
