import type { Nodes, Parents, Root } from "mdast"
import { parseMarkdownSource } from "../markdown/parser"

/** A table's rows are never joined: see the `table` case in `markNodeSyntax`. */
export const TABLE_ROW_FAMILY = "table-row"

type SourceRange = { from: number; to: number }

/**
 * Which syntax family owns each masked character. Adjacent marks from
 * different families (`> ` then `**`) are separate input groups the learner
 * answers side by side; marks from one family (`]` then `(` inside a link)
 * stay one group. `null` means the character is locked prose.
 */
type SyntaxFamilies = (string | null)[]

export function isParent(node: Nodes): node is Parents {
  return "children" in node
}

function markRange(
  mask: boolean[],
  range: SourceRange,
  families: SyntaxFamilies,
  family: string,
): void {
  const from = Math.max(0, range.from)
  const to = Math.min(mask.length, range.to)
  for (let index = from; index < to; index += 1) {
    mask[index] = true
    families[index] = family
  }
}

export function nodeRange(node: Nodes): SourceRange | null {
  const from = node.position?.start.offset
  const to = node.position?.end.offset
  return from === undefined || to === undefined ? null : { from, to }
}

export function lineStartAt(source: string, offset: number): number {
  return source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1
}

export function lineEndAt(source: string, offset: number): number {
  const nextBreak = source.indexOf("\n", offset)
  return nextBreak < 0 ? source.length : nextBreak
}

function markPrefix(
  source: string,
  mask: boolean[],
  offset: number,
  pattern: RegExp,
  families: SyntaxFamilies,
  family: string,
): number | null {
  const start = Math.max(lineStartAt(source, offset), offset)
  const end = lineEndAt(source, offset)
  const match = source.slice(start, end).match(pattern)
  if (!match?.[0]) return null
  const markEnd = start + match[0].length
  markRange(mask, { from: start, to: markEnd }, families, family)
  return markEnd
}

function markInlineDelimiters(
  source: string,
  mask: boolean[],
  node: Parents,
  families: SyntaxFamilies,
  family: string,
): void {
  const range = nodeRange(node)
  const first = node.children.at(0)?.position?.start.offset
  const last = node.children.at(-1)?.position?.end.offset
  if (!range || first === undefined || last === undefined) return
  // The opening and closing delimiters are two answers the learner types in
  // two places, so they never share a family instance.
  markRange(mask, { from: range.from, to: first }, families, `${family}-open`)
  markRange(mask, { from: last, to: range.to }, families, `${family}-close`)
}

function markLinkPunctuation(
  source: string,
  mask: boolean[],
  node: Nodes,
  families: SyntaxFamilies,
  family: string,
): void {
  const range = nodeRange(node)
  if (!range) return
  const raw = source.slice(range.from, range.to)
  // A GFM autolink literal (`https://example.com` written bare) is a link
  // node with no punctuation in it. Masking its first character would ask the
  // learner to type `h` — a blank that teaches nothing and cannot be right or
  // wrong. Enabling GFM is what makes these nodes appear, so the guard ships
  // with it. `<https://example.com>` is skipped for the same reason: its
  // angle brackets are a different curriculum element and are not taught by
  // pretending they are link punctuation.
  if (!raw.startsWith("[") && !raw.startsWith("![")) return
  const openingLength = raw.startsWith("![") ? 2 : 1
  markRange(
    mask,
    { from: range.from, to: range.from + openingLength },
    families,
    family,
  )

  const labelClose = raw.indexOf("]")
  if (labelClose < 0) return
  markRange(
    mask,
    { from: range.from + labelClose, to: range.from + labelClose + 1 },
    families,
    family,
  )

  const destinationOpen = raw.indexOf("(", labelClose + 1)
  if (destinationOpen >= 0) {
    markRange(
      mask,
      { from: range.from + destinationOpen, to: range.from + destinationOpen + 1 },
      families,
      family,
    )
    const destinationClose = raw.lastIndexOf(")")
    if (destinationClose > destinationOpen) {
      markRange(
        mask,
        {
          from: range.from + destinationClose,
          to: range.from + destinationClose + 1,
        },
        families,
        family,
      )
    }
  }
}

function markCodeFence(
  source: string,
  mask: boolean[],
  node: Nodes,
  families: SyntaxFamilies,
  family: string,
): SourceRange | null {
  const range = nodeRange(node)
  if (!range) return null
  const openingStart = lineStartAt(source, range.from)
  const openingEnd = lineEndAt(source, range.from)
  const opening = source
    .slice(openingStart, openingEnd)
    .match(/^(\s*)(`{3,}|~{3,})/)
  if (!opening?.[2]) return null

  const openingMarkEnd =
    openingStart + (opening[1]?.length ?? 0) + opening[2].length
  markRange(
    mask,
    { from: openingStart, to: openingMarkEnd },
    families,
    `${family}-open`,
  )

  // The info string is *not* blanked. `instructionFor` has a sentence for a
  // syntax-highlighted block and it reads a blank holding the language name,
  // but a blank holding a name is Goal prose, which the published blank
  // policy forbids outright ("asks only Markdown grammar characters"). The
  // sentence is unreachable by contract rather than by omission, so the gap
  // is a product question and not a parser one.

  const closingLineStart = lineStartAt(source, Math.max(range.from, range.to - 1))
  if (closingLineStart !== openingStart) {
    const closingEnd = lineEndAt(source, closingLineStart)
    const closing = source
      .slice(closingLineStart, closingEnd)
      .match(/^(\s*)(`{3,}|~{3,})\s*$/)
    if (closing?.[2]) {
      markRange(
        mask,
        {
          from: closingLineStart,
          to: closingLineStart + (closing[1]?.length ?? 0) + closing[2].length,
        },
        families,
        `${family}-close`,
      )
    }
  }

  return { from: openingStart, to: lineEndAt(source, range.to) }
}

function markNodeSyntax(
  node: Nodes,
  source: string,
  mask: boolean[],
  groupedRanges: SourceRange[],
  families: SyntaxFamilies,
): void {
  const range = nodeRange(node)
  // Two sibling nodes of the same type can sit side by side (`[a](b)[c](d)`).
  // Keying the family by node type *and* start offset keeps their marks in
  // separate input groups.
  const family = `${node.type}@${range?.from ?? 0}`

  switch (node.type) {
    case "heading":
      if (range) {
        const headingStart = lineStartAt(source, range.from)
        const headingLine = source.slice(
          headingStart,
          lineEndAt(source, headingStart),
        )
        if (/^ {0,3}#{1,6}[\t ]+/.test(headingLine)) {
          markPrefix(
            source,
            mask,
            range.from,
            /^ {0,3}#{1,6}[\t ]+/,
            families,
            family,
          )
          break
        }

        const underlineStart = lineStartAt(
          source,
          Math.max(range.from, range.to - 1),
        )
        const underlineEnd = lineEndAt(source, underlineStart)
        const underline = source.slice(underlineStart, underlineEnd)
        const marker = underline.match(/^ {0,3}(=+|-+)[\t ]*$/)
        if (marker?.[1]) {
          const markerFrom = underlineStart + underline.indexOf(marker[1])
          markRange(
            mask,
            { from: markerFrom, to: markerFrom + marker[1].length },
            families,
            family,
          )
          groupedRanges.push({ from: headingStart, to: underlineEnd })
        }
      }
      break
    case "blockquote": {
      // Tabs are valid parser whitespace but never a visible answer. Keep a
      // tab locked between quote-marker blanks and teach only the `>` (plus a
      // literal following space, when present). The AST decides whether a
      // second marker is nesting; source spacing no longer decides whether
      // the deriver notices the child node.
      // Per line, not per node. One quote can hold a plain line and a nested
      // one — `>\tplain` above `> > nested` — and applying the rule to the
      // whole node took the tab out of a marker that is not part of any
      // nesting, leaving a card that asks for a mark and a space and then
      // refuses `> `.
      if (range) {
        let lineStart = lineStartAt(source, range.from)
        while (lineStart < range.to) {
          const lineEnd = lineEndAt(source, lineStart)
          // Each quoted line carries its own `>` the learner types, so every
          // line is its own group. A quote inside a quote puts a second `>`
          // on the same line, and the marker this node owns is the first one
          // its parent has not masked yet: matching from the line start again
          // re-claimed the outer `>`, so the nested marker never became a
          // blank and a two-level quote read as a plain one.
          // Past the markers this node's parent already took and any locked
          // parser whitespace between them. Do not scan into prose: after
          // whitespace, the next character still has to be this node's `>`.
          let markStart = lineStart
          let column = 0
          let indentation = 0
          while (
            markStart < lineEnd &&
            (mask[markStart] || source[markStart] === " " || source[markStart] === "\t")
          ) {
            const character = source[markStart]
            const nextColumn = character === "\t"
              ? column + (4 - (column % 4))
              : column + 1
            if (mask[markStart]) indentation = 0
            else {
              indentation += nextColumn - column
              if (indentation > 3) break
            }
            column = nextColumn
            markStart += 1
          }
          if (indentation <= 3 && source[markStart] === ">") {
            const markEnd = markStart + 1 + (source[markStart + 1] === " " ? 1 : 0)
            markRange(
              mask,
              { from: markStart, to: markEnd },
              families,
              `${family}-${markStart}`,
            )
          }
          if (lineEnd >= source.length) break
          lineStart = lineEnd + 1
        }
      }
      break
    }
    case "listItem":
      if (range) {
        const markerEnd = markPrefix(
          source,
          mask,
          range.from,
          /^\s*(?:[-+*]|\d+[.)])[\t ]+/,
          families,
          family,
        )
        // A GFM task item carries a checkbox behind its marker, and the box is
        // a second mark the learner types. It needs its own family: the
        // sentence that names a checkbox looks for a box blank sitting behind
        // a marker blank, so folding the two into one group left the card
        // calling a task item a bullet item.
        // Only an unordered item. `instructionFor` names a task box solely
        // when it sits behind a bullet marker, and says so: an ordered one is
        // "a shape to open when content asks for it, not a case to guess at
        // now". Blanking it anyway left `1. [ ] Buy` asking for a box its
        // sentence never mentions.
        const marker =
          markerEnd === null
            ? ""
            : source.slice(range.from, markerEnd)
        const checkbox =
          markerEnd === null ||
          node.checked === null ||
          node.checked === undefined ||
          !/^\s*[-+*][\t ]+$/.test(marker)
            ? null
            : // A space between the brackets, never a tab — and that is a
              // decision, not an oversight. The parser does read `- [\t] Buy`
              // as a task item, so blanking it looks correct, but the card it
              // makes cannot be answered: its Hint prints the tab as a row
              // indistinguishable from `- [ ]`, so a learner reading the
              // screen types a space and is refused. Offering the space as an
              // alternative closes that and opens something worse — the tab is
              // only a task marker in some columns (`-  [\t]` and `  - [\t]`
              // both parse as `checked: null`), and the accepted set is built
              // from a checkpoint that cannot see the line's indentation, so
              // it cannot tell which. A tab box stays locked prose and the
              // item teaches its bullet marker.
              source
                .slice(markerEnd, lineEndAt(source, markerEnd))
                .match(/^\[[ xX]\]/)
        if (markerEnd !== null && checkbox?.[0]) {
          markRange(
            mask,
            { from: markerEnd, to: markerEnd + checkbox[0].length },
            families,
            `${family}-task`,
          )
        }
      }
      break
    case "emphasis":
    case "strong":
      markInlineDelimiters(source, mask, node, families, family)
      break
    // GFM strikethrough wraps its phrase the same way emphasis does, and it
    // had no case at all: `~~gone~~` produced no checkpoint, so the sentence
    // written for it could never be shown.
    case "delete": {
      markInlineDelimiters(source, mask, node, families, family)
      // A deletion may wrap a soft line break, putting its two delimiters on
      // different lines. The merger compares line indentation — a nested list
      // is a different list — so `~~old\n price~~` came apart into two cards,
      // each holding one `~~` and each saying it wraps a phrase. Grouping the
      // node's lines keeps the pair together, the way a fenced block does.
      const deletion = range
      if (
        deletion &&
        source.slice(deletion.from, deletion.to).includes("\n")
      ) {
        groupedRanges.push({
          from: lineStartAt(source, deletion.from),
          to: lineEndAt(source, deletion.to),
        })
      }
      break
    }
    case "inlineCode":
      if (range) {
        const raw = source.slice(range.from, range.to)
        const opening = raw.match(/^`+/)?.[0] ?? ""
        const closing = raw.match(/`+$/)?.[0] ?? ""
        markRange(
          mask,
          { from: range.from, to: range.from + opening.length },
          families,
          `${family}-open`,
        )
        markRange(
          mask,
          { from: range.to - closing.length, to: range.to },
          families,
          `${family}-close`,
        )
      }
      break
    case "link":
    case "linkReference":
    case "image":
    case "imageReference":
      markLinkPunctuation(source, mask, node, families, family)
      break
    case "code": {
      const grouped = markCodeFence(source, mask, node, families, family)
      if (grouped) groupedRanges.push(grouped)
      break
    }
    case "table":
      if (range) {
        // Every bar in a table is grammar the learner types; the cell text
        // between them is prose. The delimiter row is not a child of the table
        // node — GFM consumes it — so the rows are walked by line rather than
        // by child, which also picks up its bars while leaving its dashes
        // locked. One family covers them all: what keeps a header, the rule
        // under it, and a body row on separate cards is the never-join rule in
        // `mergeAdjacentSameSyntax`, not the family. Giving each line its own
        // family read like the thing that did it and changed nothing.
        let lineStart = lineStartAt(source, range.from)
        while (lineStart < range.to) {
          const lineEnd = lineEndAt(source, lineStart)
          for (let index = lineStart; index < lineEnd; index += 1) {
            // `\|` is a literal bar inside a cell, not a separator — GFM
            // reads it as text. Counting backslashes matters because `\\|`
            // is an escaped backslash followed by a real separator.
            let backslashes = 0
            while (source[index - 1 - backslashes] === "\\") backslashes += 1
            if (source[index] === "|" && backslashes % 2 === 0) {
              markRange(
                mask,
                { from: index, to: index + 1 },
                families,
                TABLE_ROW_FAMILY,
              )
            }
          }
          if (lineEnd >= source.length) break
          lineStart = lineEnd + 1
        }
      }
      break
    case "thematicBreak":
    case "break":
      if (range) markRange(mask, range, families, family)
      break
    default:
      break
  }

  if (isParent(node)) {
    for (const child of node.children) {
      markNodeSyntax(
        child as Nodes,
        source,
        mask,
        groupedRanges,
        families,
      )
    }
  }
}

function unmaskLineLeadingWhitespace(
  source: string,
  mask: boolean[],
  families: SyntaxFamilies,
): void {
  // Line-leading indentation is Goal layout, never a mark the learner types:
  // only whitespace the Markdown grammar itself requires (after `-`, `#`, …)
  // stays inside an input segment.
  let lineStart = 0
  while (lineStart <= source.length) {
    let index = lineStart
    while (
      index < source.length &&
      (source[index] === " " || source[index] === "\t")
    ) {
      mask[index] = false
      families[index] = null
      index += 1
    }
    const lineEnd = lineEndAt(source, lineStart)
    if (lineEnd >= source.length) break
    lineStart = lineEnd + 1
  }
}

/**
 * A document that opens on a title and keeps going gives that title rather
 * than asking for it.
 *
 * Every mixed exercise in the bank begins with an ATX h1, and every run serves
 * one mixed exercise, so `# ` was the first card of 400 runs out of 400. That
 * one card is most of what "the same grammar keeps coming" was: it repeats in
 * this sitting and the one before it no matter which exercise is chosen, so no
 * scheduling choice can reach it (#197, #198).
 *
 * Only the heading's own prefix is given. Marks inside the title text carry
 * their own families and keep their own cards.
 *
 * A single-syntax heading exercise is one block on its own, so the sibling
 * requirement leaves it alone — a bank test holds that no problem teaching
 * `heading` by itself spans more than one block, because one that did would
 * quietly stop teaching anything at all.
 *
 * Setext titles are excluded. Their mark is an underline on the next line, so
 * "the prefix of the first line" is not the same shape, and no exercise in the
 * bank opens with one.
 */
export function hasGivenDocumentTitle(target: string): boolean {
  const source = target.replace(/\r\n?/g, "\n")
  return givenDocumentTitle(parseMarkdownSource(source), source) !== undefined
}

function givenDocumentTitle(root: Root, source: string) {
  if (root.children.length < 2) return undefined

  const title = root.children[0]
  if (!title || title.type !== "heading" || title.depth !== 1) return undefined

  const from = title.position?.start.offset
  if (from === undefined) return undefined
  return /^ {0,3}#{1,6}[\t ]+/.test(source.slice(from, lineEndAt(source, from)))
    ? title
    : undefined
}

function unmaskGivenDocumentTitle(
  root: Root,
  source: string,
  mask: boolean[],
  families: SyntaxFamilies,
): void {
  const title = givenDocumentTitle(root, source)
  if (!title) return

  const from = title.position?.start.offset
  const to = title.position?.end.offset
  if (from === undefined || to === undefined) return
  // `markNodeSyntax` keys a node's family by type and start offset, so this
  // clears the title's own prefix and cannot reach a mark that shares the line.
  const family = `heading@${from}`
  for (let index = from; index < Math.min(to, mask.length); index += 1) {
    if (families[index] !== family) continue
    mask[index] = false
    families[index] = null
  }
}

export function extractSyntaxRanges(source: string) {
  const mask = Array.from({ length: source.length }, () => false)
  const families: SyntaxFamilies = Array.from(
    { length: source.length },
    () => null,
  )
  const groupedRanges: SourceRange[] = []
  const root = parseMarkdownSource(source)
  markNodeSyntax(root, source, mask, groupedRanges, families)
  unmaskLineLeadingWhitespace(source, mask, families)
  unmaskGivenDocumentTitle(root, source, mask, families)

  // Grouped ranges are looked up by the line they start on, and the loop skips
  // past a whole group once it takes one. Two multiline deletions can share a
  // line — `~~a\nb~~ ~~c\n d~~` — so the second range's start was consumed by
  // the first group and never visited, splitting a delimiter pair across two
  // cards. Overlapping ranges become one.
  const unionedRanges: SourceRange[] = []
  for (const range of [...groupedRanges].sort((left, right) => left.from - right.from)) {
    const last = unionedRanges.at(-1)
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to)
    else unionedRanges.push({ ...range })
  }

  return { root, mask, families, unionedRanges }
}
