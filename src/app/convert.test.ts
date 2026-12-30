import { expect, it } from "vitest"
import { parseMarkdownSource } from "../markdown/parser"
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
it("preserves the original encoding of edge spaces and leaves internal spaces intact", () => {
  for (const length of [0, 1, 2, 17, 256, 6000]) {
    const spaces = " ".repeat(length)
    const cells = [
      spaces, spaces + "x", "z" + spaces,
      spaces + "x" + spaces + "z  ", "\u00a0x" + spaces + "z\u00a0",
    ]
    for (const cell of cells) {
      const expected = cell.replace(/^ +| +$/g, (run) => "&#32;".repeat(run.length))
      expect(tableSource(cell, true, t).source).toBe(`| ${expected} |\n| --- |`)
    }
  }
})
it("explains unsupported cells and large inputs without truncation", () => {
  expect(convert('a\tb\n1\t"two\nlines"', true, true, t).error).toContain("row 2, column 2")
  expect(convert('A\tB\n1\t"say ""hello\nworld"""', true, true, t).error).toContain("row 2, column 2")
  expect(convert("A".repeat(100001), false, true, t).error).toBe(t("convert.limit"))
  expect(convert("a\t".repeat(10000), true, true, t).error).toBe(t("convert.limit"))
})
it("counts emphasis and links inside table cells toward the nesting limit", () => {
  // root (0), table, row, cell, link, strong nodes, text
  const table = (levels: number) => {
    const stars = "**".repeat(levels)
    return `| title |\n| --- |\n| [${stars}word${stars}](/doc) |`
  }
  expect(convert(table(123), false, true, t).html).toContain("<strong>word</strong>")
  expect(convert(table(124), false, true, t).error).toBe(t("convert.tooDeep"))
})

it("keeps the first number of an ordered list in both clipboard formats", () => {
  const { plain, html } = formatted("5. Review\n6. Publish", t)
  expect(plain).toBe("5. Review\n6. Publish")
  expect(html).toContain('<ol start="5">')
  expect(formatted("0. Draft", t).html).toContain('<ol start="0">')
  expect(formatted("- Draft", t).html).toContain("<ul>")
})

it.each([
  ["- Fruit\n  - Apple\n  - Pear\n- Bread", "• Fruit\n    • Apple\n    • Pear\n• Bread"],
  ["- Fruit\n  - Apple\n    - Gala", "• Fruit\n    • Apple\n        • Gala"],
  ["5. Fruit\n   - Apple\n6. Bread", "5. Fruit\n    • Apple\n6. Bread"],
  ["- [x] Fruit\n  - [ ] Apple", "• ☑ Fruit\n    • ☐ Apple"],
  ["- First\n\n  Second", "• First\n    Second"],
  ["- Code\n\n  ~~~\n  one\n\n    two\n  ~~~", "• Code\n    one\n\n      two"],
])("indents nonempty continuation lines in plain text for %s", (source, expected) => {
  expect(formatted(source, t).plain).toBe(expected)
})

it.each([
  [
    "A[^x] B[^y]\n\n[^y]: Y\n\n[^x]: X",
    "A[x] B[y]\n\n[y] Y\n\n[x] X",
    "<p>A<sup>[x]</sup> B<sup>[y]</sup></p><p>[y] Y</p><p>[x] X</p>",
  ],
  [
    "A[^X] B[^x] [^z]\n\n[^X]: Note",
    "A[X] B[x] [^z]\n\n[X] Note",
    "<p>A<sup>[X]</sup> B<sup>[x]</sup> [^z]</p><p>[X] Note</p>",
  ],
  [
    "[^n]: **One**\n\n    Two\n\n    - Three",
    "[n] One\n\nTwo\n\n• Three",
    "<p>[n] <strong>One</strong></p><p>Two</p><ul><li><p>Three</p></li></ul>",
  ],
  [
    "A[^<&>]\n\n[^<&>]: Note",
    "A[<&>]\n\n[<&>] Note",
    "<p>A<sup>[&lt;&amp;&gt;]</sup></p><p>[&lt;&amp;&gt;] Note</p>",
  ],
  [
    "[^a]: - Item\n\n[^b]:",
    "[a]\n\n• Item\n\n[b]",
    "<p>[a]</p><ul><li><p>Item</p></li></ul><p>[b]</p>",
  ],
  [
    "[^t]: | A |\n    | --- |\n    | B |",
    "[t]\n\nA\nB",
    "<p>[t]</p><table><tr><th>A</th></tr><tr><td>B</td></tr></table>",
  ],
])("preserves footnote labels and blocks for %s", (source, plain, html) => {
  expect(formatted(source, t)).toEqual({ plain, html })
})

it("resolves references from nested blocks in document order in both formats", () => {
  const { plain, html } = formatted(
    "[Docs][ref] and [Help][faq]\n\n> [ref]: https://example.com/docs\n\n" +
      "- [faq]: /help\n\n[ref]: /later",
    t,
  )
  const expected = "Docs (https://example.com/docs) and Help (/help)"
  expect(plain).toBe(expected)
  expect(html).toBe(`<p>${expected}</p>`)
})

it("omits definition-only items before numbering and keeps their siblings and links", () => {
  const { plain, html } = formatted(
    "5. Review\n6. > [ref]: /docs\n7. [Docs][ref]\n\n- [x] Done",
    t,
  )
  expect(plain).toBe("5. Review\n6. Docs (/docs)\n\n• ☑ Done")
  expect(html).toBe(
    '<ol start="5"><li><p>Review</p></li><li><p>Docs (/docs)</p></li></ol>' +
      "<ul><li><p>☑ Done</p></li></ul>",
  )
})

it("puts each task mark inside its first paragraph and preserves later blocks", () => {
  const { plain, html } = formatted("- [ ] First\n  - [x] **Child**\n\n  Last", t)
  expect(plain).toBe("• ☐ First\n    • ☑ Child\n    Last")
  expect(html).toBe(
    "<ul><li><p>☐ First</p><ul><li><p>☑ <strong>Child</strong></p></li></ul><p>Last</p></li></ul>",
  )
})

it("keeps a leading block separate from the next paragraph", () => {
  const { plain, html } = formatted("- > Quote\n\n  Last", t)
  expect(plain).toBe("• Quote\n    Last")
  expect(html).toBe("<ul><li><blockquote><p>Quote</p></blockquote><p>Last</p></li></ul>")
})

it("keeps real content in the same item as a reference definition", () => {
  const { plain, html } = formatted("- [ref]: /docs\n\n  Read [this][ref]", t)
  expect(plain).toBe("• Read this (/docs)")
  expect(html).toBe("<ul><li><p>Read this (/docs)</p></li></ul>")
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

it.each([
  "https://[::1]/~~old~~/docs",
  "https://docs.google.com/spreadsheets/d/1a_B-c_d/edit?x=1&y=2",
  "https://example.com/한글_(문서)?x=1&y=2",
  "http://example.com/가|나_(문서)?x=1&y=2",
])("round-trips a table link without changing the destination: %s", (url) => {
  const { source } = tableSource('말\t주소\n"안녕" 인사\t참고 !' + url, true, t)
  const table = parseMarkdownSource(source).children[0]
  if (table?.type !== "table") throw new Error(source)
  const row = table.children[1]!
  expect(row.children).toHaveLength(2)
  expect(row.children[0]?.children[0]).toMatchObject({ type: "text", value: '"안녕" 인사' })
  expect(row.children[1]?.children[0]).toMatchObject({ type: "text", value: "참고 !" })
  expect(row.children[1]?.children[1]).toMatchObject({ type: "link", url })
})

it.each([
  ["", "https://example.com/docs", ", 참고"],
  ["(", "https://example.com/a", ")"],
  ["(", "https://example.com/한글_(문서)", ")."],
  ["", "https://example.com/a|b", ", 참고"],
  ["", "https://example.com/a|b_(문서)", "?!"],
  ["", "https://example.com/a", ".,!?:;*_~'\""],
  ["", "https://[::1]/~~old", "~~"],
])("keeps prose punctuation outside %s%s%s", (prefix, url, suffix) => {
  const { source } = tableSource("URL\n" + prefix + url + suffix, true, t)
  const table = parseMarkdownSource(source).children[0]
  if (table?.type !== "table") throw new Error(source)
  expect(table.children[1]?.children[0]?.children).toMatchObject([
    ...(prefix ? [{ type: "text", value: prefix }] : []),
    { type: "link", url, children: [{ type: "text", value: url }] },
    { type: "text", value: suffix },
  ])
})

it("aligns only numeric data, preserving quoted values, empty columns and short rows", () => {
  const input = 'Item\tEmpty\tPrice\nA\t\t"1,200"\nB\t\t\nC'
  const source = "| Item | Empty | Price |\n| --- | --- | --- |\n| A |  | 1,200 |\n| B |  |  |\n| C |  |  |"
  expect(tableSource(input, true, t).source).toBe(source)
  expect(tableSource(input, true, t, false).source).toBe(source)
  expect(tableSource(input, true, t, true)).toEqual({
    source: source.replace("--- |\n", "---: |\n"),
    padded: true,
  })
})

it("counts the first row only without a header", () => {
  expect(tableSource("12", true, t, true).source).toBe("| 12 |\n| --- |")
  expect(tableSource("12", false, t, true).source).toBe("| Column 1 |\n| ---: |\n| 12 |")
  expect(tableSource("Qty\n12", false, t, true)).toEqual(tableSource("Qty\n12", false, t))
})

it.each(["1,200", "-3.5", "45%", "₩1,000", "$20", "0", "0.5"])("recognizes %s", (value) => {
  expect(tableSource("N\n" + value, true, t, true).source).toBe("| N |\n| ---: |\n| " + value + " |")
})

it.each(["2026-12-25", "010-1234-5678", "2kg", "1,20", "12,34,567", "007", "01012345678"])(
  "keeps a mixed column containing %s unchanged",
  (value) => {
    const input = "N\n12\n" + value
    expect(tableSource(input, true, t, true)).toEqual(tableSource(input, true, t))
  },
)

it.each([
  ["연말정산은 **'간소화 서비스'**에서", "연말정산은 '간소화 서비스'에서", "<p>연말정산은 <strong>'간소화 서비스'</strong>에서</p>"],
  ["기한은 **1월 20일(화)**까지입니다", "기한은 1월 20일(화)까지입니다", "<p>기한은 <strong>1월 20일(화)</strong>까지입니다</p>"],
  ["*공제율 15%*는", "공제율 15%는", "<p><em>공제율 15%</em>는</p>"],
  ["***'강조'***는", "'강조'는", "<p><em><strong>'강조'</strong></em>는</p>"],
  ["# **할인(1)**은", "할인(1)은", "<h1><strong>할인(1)</strong>은</h1>"],
  ["**할인(1)**은 가격**", "**할인(1)은 가격", "<p>**할인(1)<strong>은 가격</strong></p>"],
  [
    "| 금액 | 한도 |\n|---|---|\n| **1,000만 원(연)**까지 | 700만 원<br>난임은 없음 |",
    "금액\t한도\n1,000만 원(연)까지\t700만 원 난임은 없음",
    "<table><tr><th>금액</th><th>한도</th></tr><tr><td><strong>1,000만 원(연)</strong>까지</td><td>700만 원<br>난임은 없음</td></tr></table>",
  ],
  ["가<br>나<BR/>다<Br />라", "가\n나\n다\n라", "<p>가<br>나<br>다<br>라</p>"],
  ["가\n\n<br>\n\n나", "가\n\n나", "<p>가</p><p>나</p>"],
  ["<br>\n**다음**", "\n\n다음", "<p><br>\n<strong>다음</strong></p>"],
  ["<br>글", "\n글", "<p><br>글</p>"],
  ["가<br onclick=x>나<b>", "가<br onclick=x>나<b>", "<p>가&lt;br onclick=x&gt;나&lt;b&gt;</p>"],
  ["\\<br>", "<br>", "<p>&lt;br&gt;</p>"],
  ["`**'a'**에서<br>`", "**'a'**에서<br>", "<p><code>**'a'**에서&lt;br&gt;</code></p>"],
  ["~~~\n**'a'**에서<br>\n~~~", "**'a'**에서<br>", "<pre><code>**'a'**에서&lt;br&gt;</code></pre>"],
])("formats Korean emphasis and breaks only in converted prose: %s", (source, plain, html) => {
  expect(formatted(source, t)).toEqual({ plain, html })
})

it.each([
  "김**(30)과 이**(25)는",
  "(가격)*은 별도, (배송)*은 무료",
  "항목*, 2) 항목*을",
  "가격**(부가세 별도)**은",
  "\\*\\*'간소화'\\*\\*에서",
  "\\**'간소화'**에서",
  "**'간소화'\\**에서",
])("keeps literal asterisks in both clipboard formats: %s", (source) => {
  const plain = source.replaceAll("\\", "")
  expect(formatted(source, t)).toEqual({ plain, html: `<p>${plain}</p>` })
})
