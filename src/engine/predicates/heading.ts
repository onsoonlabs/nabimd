import type { Heading, Root } from "mdast"
import type { MatchCheck } from "../../content/types"
import { headingsAtLevel, isHashHeading } from "../markdownAst"

type HeadingCheck = Extract<
  MatchCheck,
  { kind: "heading-spacing" | "hash-heading-style" | "has-heading" }
>

const missingSpace = /^ {0,3}#{1,6}(?=[^ \t\r\n#])/

export function headingCheckPasses(
  check: HeadingCheck,
  source: string,
  root: Root,
): boolean {
  const first = root.children[0]
  if (check.kind === "heading-spacing" && check.firstBlock) {
    return !missingSpace.test(source.slice(first?.position?.start.offset))
  }

  const headings = headingsAtLevel(root, check.level).filter(
    (heading) => !check.firstBlock || heading === first,
  )
  const isHash = (heading: Heading) => isHashHeading(source, heading)

  switch (check.kind) {
    case "heading-spacing":
      return headings.some(isHash) ||
        !source.split(/\r?\n/).some((line) => missingSpace.test(line))
    case "hash-heading-style":
      if (check.requireAll) return headings.every(isHash)
      return headings.length === 0 || headings.some(isHash)
    case "has-heading":
      return headings.some(isHash)
  }
}
