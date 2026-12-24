import { expect, it } from "vitest"
import { parseMarkdownSource } from "../markdown/parser"
import { guideEntry } from "./guide"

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
