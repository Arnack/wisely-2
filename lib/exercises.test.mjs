// Run with: node --test lib/exercises.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { parse, studentView, judge, keyOf, unitCount, readItems, readAnswer, readView, isWhole, tally, storedSize, fold, youtubeId, safeLink, LIMITS } from "./exercises.ts"

const made = (kind, source, options) => {
  const { items, problems } = parse(kind, source, options)
  assert.deepEqual(problems, [], `no problems expected in: ${source}`)
  return { kind, items }
}

test("choice: the first option is right, a star marks several", () => {
  const { items } = made("choice", "She [went/has gone/goes] to Paris.\nPick [*a/*b/c].")
  assert.deepEqual(items[0], { text: ["She ", " to Paris."], gaps: [{ ok: ["went"], no: ["has gone", "goes"] }] })
  assert.deepEqual(items[1].gaps[0], { ok: ["a", "b"], no: ["c"] })
})

test("gaps: | gives other spellings; a choice line still reads as a gap", () => {
  const { items } = made("gaps", "My favourite [colour|color].\nShe [went/has gone] home.")
  assert.deepEqual(items[0].gaps[0], { ok: ["colour", "color"], no: [] })
  assert.deepEqual(items[1].gaps[0], { ok: ["went"], no: [] })
})

test("bank: a paragraph on one line, wrong words join the bank", () => {
  const ex = made("bank", "The English [language] is [harmonious/special] and [soft].")
  assert.equal(ex.items.length, 1)
  assert.equal(ex.items[0].gaps.length, 3)
  const view = studentView(ex, "seed")
  assert.deepEqual([...view.bank].sort(), ["harmonious", "language", "soft", "special"])
})

test("a backslash makes a mark plain text", () => {
  const { items } = made("choice", "Is it he\\/she [is/are] here? [a\\/b/c]")
  assert.equal(items[0].text[0], "Is it he/she ")
  assert.deepEqual(items[0].gaps[1], { ok: ["a/b"], no: ["c"] })
  const pairs = made("pairs", "2 + 2 \\= 4 = true\n1 \\= 2 = false")
  assert.deepEqual(pairs.items[0], { left: "2 + 2 = 4", right: "true" })
  const groups = made("groups", "Time\\: now: 10\\:30, noon\nPlace: here, there")
  assert.deepEqual(groups.items[0], { name: "Time: now", members: ["10:30", "noon"] })
})

test("problems are reported by line and the line is left out", () => {
  const { items, problems } = parse("choice", "No brackets here.\nShe [went] home.\nOpen [bracket\nFine [a/b].")
  assert.equal(items.length, 1)
  assert.deepEqual(problems.map((p) => p.line), [1, 2, 3])
  assert.match(problems[1].text, /wrong option/)
})

test("pairs, order and groups", () => {
  assert.equal(parse("pairs", "a = b\na = c").problems.length, 1, "the same left twice")
  assert.equal(parse("pairs", "a = b").problems.length, 1, "one pair is not a match")
  const words = made("order", "I have lived here since 2019.")
  assert.deepEqual(words.items[0].parts, ["I", "have", "lived", "here", "since", "2019."])
  const lines = made("order", "First.\nThen.\nLast.", { sequence: true })
  assert.deepEqual(lines.items, [{ parts: ["First.", "Then.", "Last."] }])
  assert.equal(parse("groups", "A: x, y\nB: y, z").problems.length, 1, "a word in two groups")
  assert.equal(parse("groups", "A: x, y").problems.length, 1, "one group is not sorting")
})

test("the view holds no key and does not change for the same seed", () => {
  const choice = made("choice", "She [went/has gone/goes] to Paris.")
  const view = studentView(choice, "run-1")
  assert.deepEqual(studentView(choice, "run-1"), view)
  assert.deepEqual(Object.keys(view.items[0].gaps[0]).sort(), ["options", "pick"])
  assert.deepEqual([...view.items[0].gaps[0].options].sort(), ["goes", "has gone", "went"])

  const typed = made("gaps", "A [secret] word.")
  assert.ok(!JSON.stringify(studentView(typed, "s")).includes("secret"), "a typed answer is nowhere in the view")

  // A shuffle never hands the answer back as it stands.
  for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
    const order = made("order", "one two three")
    assert.notDeepEqual(studentView(order, seed).items[0].parts, ["one", "two", "three"])
  }
})

test("the judge: every key is right, by text and after folding", () => {
  const cases = [
    made("choice", "She [went/has gone] home. Pick [*a/*b/c]."),
    made("gaps", "My [colour|color]. An [École]. I [don’t] know."),
    made("bank", "The [language] is [soft/hard]."),
    made("pairs", "apple = manzana\nbread = pan"),
    made("order", "to be or not to be"),
    made("groups", "Fruit: apple, pear\nTools: saw, hammer"),
  ]
  for (const ex of cases) {
    const view = studentView(ex, "seed-" + ex.kind)
    const key = keyOf(ex, view)
    assert.equal(key.length, unitCount(view))
    key.forEach((answer, unit) => assert.equal(judge(ex, view, unit, answer), "right", `${ex.kind} unit ${unit}`))
    key.forEach((_, unit) => assert.equal(judge(ex, view, unit, ""), "wrong", `${ex.kind} unit ${unit}: empty is wrong`))
  }
  const gaps = cases[1]
  const view = studentView(gaps, "x")
  assert.equal(judge(gaps, view, 0, " COLOR "), "right")
  assert.equal(judge(gaps, view, 1, "ecole"), "right")
  assert.equal(judge(gaps, view, 2, "don't"), "right")
  assert.equal(judge(gaps, view, 2, "do not"), "wrong")

  const many = cases[0]
  const manyView = studentView(many, "y")
  assert.equal(judge(many, manyView, 1, ["b", "a"]), "right", "several picked, in any order")
  assert.equal(judge(many, manyView, 1, ["a"]), "wrong", "one of two is not enough")
  assert.equal(judge(many, manyView, 1, ["a", "b", "c"]), "wrong", "one too many")

  // Equal words may swap places.
  const order = cases[4]
  assert.equal(judge(order, studentView(order, "z"), 0, ["to", "be", "or", "not", "to", "be"]), "right")
  assert.equal(judge(order, studentView(order, "z"), 0, ["be", "to", "or", "not", "to", "be"]), "wrong")
})

test("stored items are checked before they are drawn", () => {
  const ex = made("choice", "She [went/has gone] home.")
  assert.deepEqual(readItems("choice", JSON.parse(JSON.stringify(ex.items))), ex.items)
  assert.equal(readItems("choice", [{ text: ["a"], gaps: [] }]), null)
  assert.equal(readItems("choice", [{ text: ["a", "b"], gaps: [{ ok: ["x"], no: [] }] }]), null, "a choice with no wrong option")
  assert.equal(readItems("pairs", [{ left: "a", right: "b" }]), null)
  assert.equal(readItems("nonsense", []), null)
  assert.equal(readItems("order", "text"), null)
  assert.equal(readAnswer({ evil: true }), null)
  assert.equal(readAnswer("x".repeat(999)).length, LIMITS.side * 2)
})

test("size is counted in bytes", () => {
  const line = "Это [слово] " + "длинный текст ".repeat(40)
  const { problems } = parse("gaps", Array.from({ length: 12 }, () => line).join("\n"))
  assert.ok(problems.some((p) => /too large/.test(p.text)), "Cyrillic text over the limit in bytes is refused")
})

test("size is counted as the database prints it", () => {
  // Both figures are what Postgres gives for octet_length(<this>::jsonb::text).
  assert.equal(storedSize([{ a: "b" }, { a: ["x", "y"] }]), 31)
  assert.equal(storedSize([{ text: ["She ", " home."], gaps: [{ ok: ["went"], no: ["has gone"] }] }]), 78)

  // Right at the edge: under the cap the short way, over it the database's way.
  const part = "x".repeat(150)
  const lines = Array.from({ length: 16 }, () => `${part} ${part} ${part} ${part}`)
  const { items } = parse("order", lines.join("\n"), { sequence: false })
  assert.equal(items.length, 0, "150-letter words are refused line by line")
  const sequence = parse("order", Array.from({ length: 12 }, () => "y".repeat(160)).join("\n"), { sequence: true })
  assert.deepEqual(sequence.problems, [])

  const edge = Array.from({ length: 20 }, (_, n) => String(n).padStart(2, "0") + "w".repeat(78) + " = " + "v".repeat(80))
  // 20 pairs of 160 characters: about 3,700 bytes, far under the cap.
  assert.deepEqual(parse("pairs", edge.join("\n")).problems, [])
})

test("whatever the builder accepts fits one message of a call", () => {
  const rows = (count, make) => Array.from({ length: count }, (_, n) => make(n)).join("\n")
  const across = (count, make) => Array.from({ length: count }, (_, m) => make(m)).join(" ")
  const heavy = {
    choice: [rows(20, () => across(12, () => "[a/b]")), rows(20, () => across(12, () => "[aaaa/bbbb/cccc]")), rows(20, () => across(12, () => `[${"a".repeat(20)}/${"b".repeat(20)}]`))],
    gaps: [rows(20, () => across(12, () => "[a]")), rows(20, () => across(12, () => "word [answer|other]"))],
    bank: [rows(8, (n) => across(12, (m) => `[w${n}x${m}/z${n}x${m}]`)), rows(20, (n) => across(12, (m) => `[w${n}x${m}/z${n}x${m}]`))],
    pairs: [rows(20, (n) => String(n).padStart(2, "0") + "l".repeat(78) + " = " + "r".repeat(80))],
    order: [rows(20, () => across(12, () => "w".repeat(20))), rows(20, () => across(12, () => "w".repeat(60)))],
    groups: [rows(4, (n) => `G${n}: ` + Array.from({ length: 10 }, (_, m) => `${n}-${m}` + "m".repeat(50)).join(", "))],
  }
  for (const [kind, sources] of Object.entries(heavy)) {
    let clean = 0
    for (const source of sources) {
      const { items, problems } = parse(kind, source)
      if (problems.length > 0) continue
      clean += 1
      const view = studentView({ kind, items }, "seed")
      const show = JSON.stringify({ t: "app", topic: "exercise", body: { op: "show", run: "x".repeat(12), n: 20, of: 20, kind, title: "t".repeat(80), instruction: "i".repeat(200), view } })
      assert.ok(show.length <= 14000, `${kind}: ${show.length} characters`)
      assert.ok(storedSize(items) <= LIMITS.bytes, kind)
    }
    assert.ok(clean > 0, `${kind}: at least one heavy exercise is accepted`)
  }
  // Too much for a call is said in the builder, not found out in the lesson.
  assert.ok(parse("bank", heavy.bank[1]).problems.some((p) => /too large/.test(p.text)))
})

test("a view survives the wire, and junk does not", () => {
  const sources = {
    choice: "She [went/has gone] home. Pick [*a/*b/c].",
    gaps: "My [colour|color].",
    bank: "The [language] is [soft/hard].",
    pairs: "apple = manzana\nbread = pan",
    order: "to be or not to be",
    groups: "Fruit: apple, pear\nTools: saw, hammer",
  }
  for (const [kind, source] of Object.entries(sources)) {
    const view = studentView(made(kind, source), "wire")
    assert.deepEqual(readView(JSON.parse(JSON.stringify(view))), view, kind)
  }
  assert.equal(readView(null), null)
  assert.equal(readView({ kind: "choice", items: [{ text: ["a", "b"], gaps: [{ options: ["x"], pick: 1 }] }] }), null, "one option is no choice")
  assert.equal(readView({ kind: "choice", items: [{ text: ["a", "b"], gaps: [] }] }), null, "text and gaps that do not fit")
  assert.equal(readView({ kind: "pairs", lefts: ["a", "b"], rights: ["x"] }), null)
  assert.equal(readView({ kind: "groups", names: ["A", "B"], pool: [1, 2] }), null)
  assert.equal(readView({ kind: "order", items: [{ parts: "abc" }] }), null)
})

test("half an answer is not marked, and the tally counts whole ones", () => {
  const ex = made("choice", "She [went/has gone] home. Pick [*a/*b/c].")
  const view = studentView(ex, "t")
  assert.equal(isWhole(view, 1, ["a"]), false)
  assert.equal(isWhole(view, 1, ["a", "c"]), true)
  assert.equal(isWhole(view, 0, ""), false)
  assert.deepEqual(tally(view, ["went", ["a"]], ["right", "wrong"]), { total: 2, right: 1, wrong: 0 })
  assert.deepEqual(tally(view, ["has gone", ["a", "c"]], ["wrong", "wrong"]), { total: 2, right: 0, wrong: 2 })
  const order = made("order", "one two three")
  const orderView = studentView(order, "t")
  assert.equal(isWhole(orderView, 0, ["one", "two"]), false)
  assert.equal(isWhole(orderView, 0, ["one", "two", "three"]), true)
})

test("links", () => {
  assert.equal(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ")
  assert.equal(youtubeId("https://youtu.be/dQw4w9WgXcQ?t=3"), "dQw4w9WgXcQ")
  assert.equal(youtubeId("https://evil.example/watch?v=dQw4w9WgXcQ"), null)
  assert.equal(safeLink("javascript:alert(1)"), null)
  assert.equal(safeLink("http://example.com/a.mp3"), null)
  assert.equal(safeLink("https://example.com/a.mp3"), "https://example.com/a.mp3")
  assert.equal(fold("  DéJÀ  vu "), "deja vu")
})
