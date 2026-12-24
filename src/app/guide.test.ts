import { expect, it } from "vitest"
import { parseMarkdownSource } from "../markdown/parser"
import { guideEntry, moreGuideEntries } from "./guide"

it.each(["bold", "italic"] as const)("checks the Korean %s examples with the shared parser", (mark) => {
  const tip = guideEntry("ko", mark).particle!
  const type = mark === "bold" ? "strong" : "emphasis"
  function count(source: string) {
    const [paragraph] = parseMarkdownSource(source).children
    if (paragraph?.type !== "paragraph") throw new Error(source)
    return paragraph.children.filter((node) => node.type === type).length
  }

  expect(tip.pairs).toHaveLength(2)
  for (const [before, after] of tip.pairs) {
    expect(count(before.source)).toBe(0)
    expect(count(after.source)).toBe(1)
  }
  expect(count(tip.word)).toBe(1)
  expect(count(tip.inclusive)).toBe(1)
})

it.each(["ko", "en"] as const)("parses the five reference marks in %s", (lang) => {
  const entries = moreGuideEntries(lang)
  expect(entries).toHaveLength(5)
  const parse = (id: string, index = 0) =>
    parseMarkdownSource(entries.find((entry) => entry.id === id)!.examples[index]!.source).children

  expect(parse("line-break")).toMatchObject([{ type: "paragraph", children: [{ type: "text" }] }])
  for (const index of [1, 2]) {
    expect(parse("line-break", index)).toMatchObject([
      { type: "paragraph", children: [{ type: "text" }, { type: "break" }, { type: "text" }] },
    ])
  }
  expect(parse("line-break", 3)).toMatchObject([{ type: "paragraph" }, { type: "paragraph" }])
  expect(parse("strikethrough")).toMatchObject([{ children: [{ type: "delete" }] }])
  expect(parse("nested-list")).toMatchObject([
    { type: "list", children: [{ type: "listItem", children: [{ type: "paragraph" }, { type: "list" }] }] },
  ])
  expect(parse("divider")).toMatchObject([
    { type: "paragraph" }, { type: "thematicBreak" }, { type: "paragraph" },
  ])
  expect(parse("literal")).toMatchObject([
    { children: [{ type: "text", value: expect.stringMatching(/^\*[^\\]+\*$/) }] },
  ])
})
