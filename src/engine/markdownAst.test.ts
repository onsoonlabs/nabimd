import { describe, expect, it } from "vitest"
import type { Heading } from "mdast"
import { headingsAtLevel, isClosedFencedCode, isHashHeading, parseMarkdown } from "./markdownAst"

describe("closing fence outside the parsed code body", () => {
  it.each([
    ["~~~", false],
    ["~~~\n> ~~~", false],
    ["~~~\n> ~~~\n~~~", true],
    ["```\r\n    ```\r\n  ```", true],
    ["~~~~\n> ~~~~\n~~~", false],
    ["~~~\n~~~", true],
    ["~~~\n\n~~~", true],
  ] as const)("%j is closed: %s", (source, closed) => {
    const [node] = parseMarkdown(source).children
    if (node?.type !== "code") throw new Error("Expected a code block")
    expect(isClosedFencedCode(source, node)).toBe(closed)
  })
})

describe("ATX heading source recognition", () => {
  it.each([1, 2, 3, 4, 5, 6] as const)(
    "recognizes an H%i ATX heading at its parsed depth",
    (depth) => {
      const source = `${"#".repeat(depth)} Heading`
      const [heading] = headingsAtLevel(
        parseMarkdown(source),
        depth as Heading["depth"],
      )

      expect(heading).toBeDefined()
      expect(isHashHeading(source, heading!)).toBe(true)
    },
  )

  it.each([
    { source: "Heading\n=======", depth: 1 },
    { source: "Heading\n-------", depth: 2 },
  ] as const)("does not mistake a Setext H$depth for ATX", ({ source, depth }) => {
    const [heading] = headingsAtLevel(
      parseMarkdown(source),
      depth as Heading["depth"],
    )

    expect(heading).toBeDefined()
    expect(isHashHeading(source, heading!)).toBe(false)
  })
})
