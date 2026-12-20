import { expect, it } from "vitest"
import { translator } from "../i18n/text"
import { convert, formatted, tableSource } from "./convert"

const t = translator("en")
it("keeps trailing cells, escapes separators and quotes, and pads ragged rows", () => {
  const result = tableSource('A\tB\t\r\n"a""b"\tx|y\\z\r\n', true, t)
  expect(result.source).toBe('| A | B |  |\n| --- | --- | --- |\n| a"b | x\\|y\\\\z |  |')
  expect(result.padded).toBe(true)
  expect(formatted(result.source, t).plain).toContain('a"b\tx|y\\z\t')
  expect(tableSource("a\tb", false, t).source).toContain("Column 1")
})
it("explains unsupported cells and large inputs without truncation", () => {
  expect(convert('a\tb\n1\t"two\nlines"', true, true, t).error).toContain("row 2, column 2")
  expect(convert("A".repeat(100001), false, true, t).error).toBe(t("convert.limit"))
  expect(convert("a\t".repeat(10000), true, true, t).error).toBe(t("convert.limit"))
})
it("keeps the first number of an ordered list in both clipboard formats", () => {
  const { plain, html } = formatted("5. Review\n6. Publish", t)
  expect(plain).toBe("5. Review\n6. Publish")
  expect(html).toContain('<ol start="5">')
  expect(formatted("0. Draft", t).html).toContain('<ol start="0">')
  expect(formatted("- Draft", t).html).toContain("<ul>")
})

it("resolves references from nested blocks in document order in both formats", () => {
  const { plain, html } = formatted(
    "[Docs][ref] and [Help][faq]\n\n> [ref]: https://example.com/docs\n\n" +
      "- [faq]: /help\n\n[ref]: /later",
    t,
  )
  for (const output of [plain, html]) {
    expect(output).toContain("Docs (https://example.com/docs) and Help (/help)")
    expect(output).not.toContain("/later")
  }
})

it("generates only inert text and formatted tags, never active HTML or remote resources", () => {
  const { plain, html } = formatted(
    "# Test\n\n**A** [link](https://example.com) ![alt](https://example.com/image)\n\n<img src=x onerror=alert(1)>",
    t,
  )
  expect(plain).toContain("A link (https://example.com) alt")
  expect(html).toContain("<strong>A</strong>")
  expect(html).not.toMatch(/<img|<a |<script|example.com\/image/)
})
