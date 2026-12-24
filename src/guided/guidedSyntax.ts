import type { Nodes, Root } from "mdast"
import { parseMarkdownSource } from "../markdown/parser"
import {
  acceptedGuidedSyntaxInputs,
  acceptsGuidedSyntaxInput,
} from "./acceptedForms"
import {
  extractSyntaxRanges,
  isParent,
  lineEndAt,
  lineStartAt,
  nodeRange,
  TABLE_ROW_FAMILY,
} from "./syntaxRanges"

export {
  acceptedGuidedSyntaxGroupForms,
  acceptedGuidedSyntaxGroupInputs,
  acceptedGuidedSyntaxInputs,
  acceptsGuidedSyntaxInput,
  missedGuidedSyntaxGroups,
} from "./acceptedForms"
export { hasGivenDocumentTitle } from "./syntaxRanges"

/** A blank holding one block-quote marker. */
const QUOTE_MARKER_BLANK = /^ {0,3}>[\t ]*$/

export type GuidedSyntaxSegment =
  | { kind: "input"; value: string }
  | { kind: "locked"; value: string }

export type SyntaxCheckpoint = {
  id: string
  line: number
  targetFrom: number
  targetTo: number
  activeOffset: number
  canonicalInput: string
  segments: readonly GuidedSyntaxSegment[]
}

/**
 * The syntax family one input group belongs to, named the way the teacher's
 * note names it. `precededByLineBreak` separates a Setext underline from a
 * thematic break, which look identical on their own.
 */
export function syntaxGroupTerm(
  value: string,
  precededByLineBreak = false,
  precededByQuoteMarker = false,
): string {
  // A list marker is only a list marker because the grammar requires the
  // space after it. Trimming first would make `* ` (bullet) and `*` (italic)
  // indistinguishable, so the spacing is checked on the raw value.
  if (/^ {0,3}[-+*][\t ]+$/.test(value)) return "bullet item"
  if (/^ {0,3}\d+[.)][\t ]+$/.test(value)) return "numbered step"

  const mark = value.trim()
  if (/^(?:=+|-+)$/.test(mark) && precededByLineBreak) {
    return `level ${mark.startsWith("=") ? "1" : "2"} Setext heading`
  }
  if (mark.startsWith("#")) {
    return `level ${mark.match(/^#+/)?.[0]?.length ?? 1} heading`
  }
  if (["---", "***", "___"].includes(mark)) return "section break"
  // A marker sitting against another marker is the second level of a nested
  // quote, and the merger compares these names: without the distinction
  // `> plain` and `> > deep` both read as `block quote`, joined into one card,
  // and that card claimed to be a quote inside a quote while also asking for
  // the unrelated plain marker.
  if (mark.startsWith(">")) {
    return precededByQuoteMarker ? "quote inside a quote" : "block quote"
  }
  if (mark.startsWith("```") || mark.startsWith("~~~")) return "fenced code block"
  if (mark === "**" || mark === "__") return "bold text"
  if (mark === "*" || mark === "_") return "italic text"
  if (mark === "~~") return "strikethrough text"
  // A task box is bracket punctuation and would otherwise read as a link.
  if (/^\[[ xX]?\]$/.test(mark)) {
    return /[xX]/.test(mark) ? "checked-off item" : "checkbox item"
  }
  if (mark.startsWith("![")) return "image"
  if (mark.startsWith("[") || mark === "](" || mark === ")") return "link"
  if (mark.startsWith("`")) return "inline code"
  return "Markdown mark"
}

/**
 * The name of every input group, in order.
 *
 * `syntaxGroupTerm` needs context a bare value cannot carry — whether a line
 * break sits in front of it, whether another quote marker does — and every
 * caller used to assemble those arguments itself. When the third one was
 * added, the Missed-summary caller kept passing two and silently recorded a
 * nested quote as a plain one. The context is read here, once.
 */
function syntaxGroupTermsInOrder(
  checkpoint: SyntaxCheckpoint,
): readonly string[] {
  const terms: string[] = []
  let previousQuoteMarker = false
  let precedingSource = ""
  checkpoint.segments.forEach((segment) => {
    if (segment.kind !== "input") {
      // Whitespace can sit between two markers on the same source line
      // (`> \t> deep`) and still make the second marker a nested quote. A
      // line break or prose ends that relationship: carrying it across
      // `> one\n> two` called the second line a quote-inside-a-quote and kept
      // otherwise identical lines from sharing one card.
      if (!/^[\t ]*$/.test(segment.value)) previousQuoteMarker = false
      precedingSource += segment.value
      return
    }
    const quoteMarker = QUOTE_MARKER_BLANK.test(segment.value)
    terms.push(
      syntaxGroupTerm(
        segment.value,
        /[^\n]\n[\t ]*$/.test(precedingSource),
        quoteMarker && previousQuoteMarker,
      ),
    )
    previousQuoteMarker = quoteMarker
    precedingSource += segment.value
  })
  return terms
}

/** The name of one input group, as the card and the Missed summary say it. */
export function syntaxGroupTermAt(
  checkpoint: SyntaxCheckpoint,
  groupIndex: number,
): string {
  return syntaxGroupTermsInOrder(checkpoint)[groupIndex] ?? "Markdown mark"
}

/** Semantic syntax names represented by one checkpoint, matching the labels
 * shown in the Now learning panel. */
export function syntaxCheckpointTerms(
  checkpoint: SyntaxCheckpoint,
): readonly string[] {
  return [...new Set(syntaxGroupTermsInOrder(checkpoint))]
}

function renderCheckpointWithInput(
  checkpoint: SyntaxCheckpoint,
  value: string,
): string {
  let inputOffset = 0
  return checkpoint.segments
    .map((segment) => {
      if (segment.kind === "locked") return segment.value
      const replacement = value.slice(
        inputOffset,
        inputOffset + segment.value.length,
      )
      inputOffset += segment.value.length
      return replacement
    })
    .join("")
}

/**
 * One recorded miss, keyed tightly enough that the Summary can mark the exact
 * place on the page and print the matching numbered note.
 */
export type SyntaxMistake = {
  problemId: string
  checkpointId: string
  groupIndex: number
  /** The syntax family the note names, e.g. `block quote`. */
  term: string
  /** What the learner actually typed into that group. */
  submitted: string
  /** Every key sequence that group accepts. */
  expected: readonly string[]
}

export type CheckpointHintRow = {
  input: string
  source: string
}

export function checkpointHintRows(
  checkpoint: SyntaxCheckpoint,
): readonly CheckpointHintRow[] {
  return acceptedGuidedSyntaxInputs(checkpoint).map((input) => ({
    input,
    source: renderCheckpointWithInput(checkpoint, input),
  }))
}

export type CheckpointContext = {
  before: string | null
  current: string
  after: string | null
}

function lineIndexAt(source: string, offset: number): number {
  let line = 0
  const boundedOffset = Math.min(Math.max(offset, 0), source.length)
  for (let index = 0; index < boundedOffset; index += 1) {
    if (source[index] === "\n") line += 1
  }
  return line
}

function nearestMeaningfulLine(
  lines: readonly string[],
  from: number,
  direction: -1 | 1,
): string | null {
  for (
    let index = from;
    index >= 0 && index < lines.length;
    index += direction
  ) {
    const line = lines[index]
    if (line?.trim()) return line
  }
  return null
}

export function projectCheckpointContext(
  target: string,
  checkpoint: SyntaxCheckpoint,
): CheckpointContext {
  const source = target.replace(/\r\n?/g, "\n")
  const document = parseMarkdownSource(source)
  const blocks = document.children.flatMap((node) => {
    const range = nodeRange(node)
    return range ? [{ range }] : []
  })
  const activeBlockIndex = blocks.findIndex(
    ({ range }) =>
      range.from <= checkpoint.targetFrom &&
      range.to >= checkpoint.targetTo,
  )

  if (activeBlockIndex >= 0) {
    const active = blocks[activeBlockIndex]!
    const before = blocks[activeBlockIndex - 1]
    const after = blocks[activeBlockIndex + 1]
    return {
      before: before
        ? source.slice(before.range.from, before.range.to)
        : null,
      current: source.slice(active.range.from, active.range.to),
      after: after ? source.slice(after.range.from, after.range.to) : null,
    }
  }

  // Malformed or extension-only source can lack a positioned mdast block.
  // Preserve the line-based projection as a defensive fallback.
  const lines = source.split("\n")
  const currentStartLine = lineIndexAt(source, checkpoint.targetFrom)
  const currentEndLine = lineIndexAt(
    source,
    Math.max(checkpoint.targetFrom, checkpoint.targetTo - 1),
  )

  return {
    before: nearestMeaningfulLine(lines, currentStartLine - 1, -1),
    current: lines.slice(currentStartLine, currentEndLine + 1).join("\n"),
    after: nearestMeaningfulLine(lines, currentEndLine + 1, 1),
  }
}

type GuidedListStyle = {
  orderedDelimiter?: "." | ")"
  unorderedMarker?: "-" | "*" | "+"
}

function listStyleFromInput(value: string): GuidedListStyle {
  const unordered = value.match(/^\s*([-+*])\s/)
  if (unordered?.[1]) {
    return { unorderedMarker: unordered[1] as "-" | "*" | "+" }
  }
  const ordered = value.match(/^\s*\d+([.)])\s/)
  if (ordered?.[1]) {
    return { orderedDelimiter: ordered[1] as "." | ")" }
  }
  return {}
}

function listStyleFromCheckpointInput(
  checkpoint: SyntaxCheckpoint,
  value: string,
): GuidedListStyle {
  let inputOffset = 0
  for (const segment of checkpoint.segments) {
    if (segment.kind !== "input") continue
    const width = segment.value.length
    if (Object.keys(listStyleFromInput(segment.value)).length > 0) {
      return listStyleFromInput(value.slice(inputOffset, inputOffset + width))
    }
    inputOffset += width
  }
  return {}
}

/**
 * One coherent marker per indentation level, not one for the document.
 *
 * A marker that changes partway down a list starts a second list, so the
 * items of one list are normalised to agree. A *nested* list is already a
 * separate list, and Markdown lets its marker differ from its parent's —
 * folding both levels into one style rewrote `  * Child` under `- Parent`
 * into `  - Child`, producing a document that is not the target.
 */
function coherentListStyles(
  root: Root,
  checkpoints: readonly SyntaxCheckpoint[],
  completedValues: Readonly<Record<string, string>>,
): Map<string, GuidedListStyle> {
  const styles = new Map<string, GuidedListStyle>()
  for (const checkpoint of checkpoints) {
    const indentation = listStyleScopeKey(root, checkpoint)
    const style = styles.get(indentation) ?? {}
    if (style.unorderedMarker && style.orderedDelimiter) continue
    const value = completedValues[checkpoint.id] ?? checkpoint.canonicalInput
    const candidate = listStyleFromCheckpointInput(checkpoint, value)
    style.unorderedMarker ??= candidate.unorderedMarker
    style.orderedDelimiter ??= candidate.orderedDelimiter
    styles.set(indentation, style)
  }
  return styles
}

function listStyleScopeKey(root: Root, checkpoint: SyntaxCheckpoint): string {
  let markerOffset = checkpoint.targetFrom
  for (const segment of checkpoint.segments) {
    if (
      segment.kind === "input" &&
      Object.keys(listStyleFromInput(segment.value)).length > 0
    ) {
      break
    }
    markerOffset += segment.value.length
  }

  let semanticDepth = "quote:0;list:0"
  let containingList = "none"
  const visit = (node: Nodes, quoteDepth: number, listDepth: number): void => {
    const from = node.position?.start.offset
    const to = node.position?.end.offset
    if (from === undefined || to === undefined || markerOffset < from || markerOffset >= to) {
      return
    }
    const nextQuoteDepth = quoteDepth + (node.type === "blockquote" ? 1 : 0)
    const nextListDepth = listDepth + (node.type === "list" ? 1 : 0)
    if (node.type === "list") containingList = `${from}:${to}`
    semanticDepth = `quote:${nextQuoteDepth};list:${nextListDepth}`
    if (isParent(node)) {
      node.children.forEach((child) => visit(child, nextQuoteDepth, nextListDepth))
    }
  }
  visit(root, 0, 0)
  return `${semanticDepth};node:${containingList}`
}

function normalizeGroupListStyle(
  value: string,
  style: GuidedListStyle,
): string {
  let normalized = value
  if (style.unorderedMarker) {
    normalized = normalized.replace(
      /^(\s*)[-+*](\s)/,
      `$1${style.unorderedMarker}$2`,
    )
  }
  if (style.orderedDelimiter) {
    normalized = normalized.replace(
      /^(\s*\d+)[.)](\s)/,
      `$1${style.orderedDelimiter}$2`,
    )
  }
  return normalized
}

/**
 * A marker only starts a line, so normalisation is anchored — and one card can
 * now carry several markers, which made a leading-anchor pass rewrite the
 * first item and leave the rest. `1) ` beside `2. ` is a different list to
 * Markdown, so the document stopped grading. Each input group is normalised on
 * its own; accepted alternatives are the same length as the canonical answer,
 * so the groups can be sliced by the canonical widths.
 */
function normalizeListStyle(
  checkpoint: SyntaxCheckpoint,
  value: string,
  style: GuidedListStyle,
): string {
  const widths = checkpoint.segments.flatMap((segment) =>
    segment.kind === "input" ? [segment.value.length] : [],
  )
  const markerStyles = checkpoint.segments.flatMap((segment) =>
    segment.kind === "input" ? [listStyleFromInput(segment.value)] : [],
  )
  const markerSignatures = new Set(
    markerStyles
      .map((candidate) =>
        candidate.unorderedMarker ?? candidate.orderedDelimiter ?? "",
      )
      .filter(Boolean),
  )
  if (widths.length <= 1) return normalizeGroupListStyle(value, style)

  let offset = 0
  let normalizedOuterMarker = false
  return widths
    .map((width, index) => {
      const group =
        index === widths.length - 1
          ? value.slice(offset)
          : value.slice(offset, offset + width)
      offset += width
      if (markerSignatures.size <= 1) return normalizeGroupListStyle(group, style)
      if (
        !normalizedOuterMarker &&
        Object.keys(markerStyles[index] ?? {}).length > 0
      ) {
        normalizedOuterMarker = true
        return normalizeGroupListStyle(group, style)
      }
      return group
    })
    .join("")
}

function mergeSegments(
  source: string,
  mask: readonly boolean[],
  from: number,
  to: number,
  families: readonly (string | null)[],
): GuidedSyntaxSegment[] {
  const segments: GuidedSyntaxSegment[] = []
  let segmentStart = from
  let segmentIsInput = mask[from] === true
  let segmentFamily = families[from] ?? null

  const append = (end: number) => {
    if (end <= segmentStart) return
    const value = source.slice(segmentStart, end)
    const previous = segments.at(-1)
    const kind = segmentIsInput ? "input" : "locked"
    // Locked prose still merges freely, but two input runs only merge while
    // they belong to the same syntax family: `> ` and `**` stay apart so the
    // learner answers the block quote and the bold marks as separate groups.
    if (previous?.kind === kind && kind === "locked") previous.value += value
    else segments.push({ kind, value } as GuidedSyntaxSegment)
  }

  for (let index = from + 1; index < to; index += 1) {
    const isInput = mask[index] === true
    const family = families[index] ?? null
    if (isInput === segmentIsInput && (!isInput || family === segmentFamily)) {
      continue
    }
    append(index)
    segmentStart = index
    segmentIsInput = isInput
    segmentFamily = family
  }
  append(to)
  return segments
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === "\n") line += 1
  }
  return line
}

/**
 * Two cards in a row must not teach the same thing.
 *
 * The turn scheduler already keeps one syntax from filling a turn, but that
 * contract is written in problems while the learner counts cards: a
 * three-item list was one problem and three identical cards, so the practice
 * *felt* like the same mark three times in a row even though the schedule was
 * correct. Consecutive checkpoints that name the same syntax become one card
 * with one blank per item, which is the same amount of typing on one screen.
 *
 * Only whitespace may sit between the two — anything else means another block
 * came in between and swallowing it into a locked segment would put an
 * unrelated paragraph inside the card.
 */
/**
 * The layout indentation in front of a checkpoint. It is not part of the card
 * — `unmaskLineLeadingWhitespace` keeps it out — but it says which level of a
 * document the checkpoint sits at, and a nested list is a *different list*:
 * Markdown lets its marker differ from its parent's. Joining the two levels
 * onto one card would make the parent's marker constrain the child's, which
 * refuses answers the learner could give before.
 */
function indentationOf(source: string, checkpoint: SyntaxCheckpoint): string {
  let offset = checkpoint.targetFrom
  for (const segment of checkpoint.segments) {
    if (
      segment.kind === "input" &&
      Object.keys(listStyleFromInput(segment.value)).length > 0
    ) {
      return source.slice(lineStartAt(source, offset), offset)
    }
    offset += segment.value.length
  }
  return source.slice(lineStartAt(source, checkpoint.targetFrom), checkpoint.targetFrom)
}

/**
 * The quote markers a card asks for, one line at a time.
 *
 * `>>` and `> > ` are both a quote inside a quote and carry the same name, but
 * they are not the same answer, so two blocks spelling it differently must not
 * join. Comparing the *accumulated* sequence closed that and opened the
 * opposite: once two lines had merged, a card holding `> |> ` stopped matching
 * the third line's `> `, and a three-line quote came apart into two cards.
 *
 * Every quoted line opens with a marker nothing precedes, so the sequence is
 * cut there and the lines are compared as a set — which is the same for one
 * line as for ten of the same spelling.
 */
function quoteMarkerShape(checkpoint: SyntaxCheckpoint): string {
  const lines: string[][] = []
  checkpoint.segments.forEach((segment, index) => {
    if (segment.kind !== "input" || !QUOTE_MARKER_BLANK.test(segment.value)) {
      return
    }
    const previous = checkpoint.segments[index - 1]
    const continuesLine =
      previous?.kind === "input" && QUOTE_MARKER_BLANK.test(previous.value)
    if (continuesLine && lines.length > 0) lines[lines.length - 1]!.push(segment.value)
    else lines.push([segment.value])
  })
  return [...new Set(lines.map((line) => line.join("|")))].sort().join(" ")
}

function sameSyntax(
  left: SyntaxCheckpoint,
  right: SyntaxCheckpoint,
): boolean {
  const leftTerms = syntaxCheckpointTerms(left)
  const rightTerms = syntaxCheckpointTerms(right)
  return (
    leftTerms.length === rightTerms.length &&
    leftTerms.every((term, index) => term === rightTerms[index]) &&
    quoteMarkerShape(left) === quoteMarkerShape(right)
  )
}

function sameParsedList(
  root: Root,
  left: SyntaxCheckpoint,
  right: SyntaxCheckpoint,
): boolean {
  const hasListMarker = (checkpoint: SyntaxCheckpoint) =>
    checkpoint.segments.some(
      (segment) =>
        segment.kind === "input" &&
        Object.keys(listStyleFromInput(segment.value)).length > 0,
    )
  const leftHasListMarker = hasListMarker(left)
  const rightHasListMarker = hasListMarker(right)
  if (!leftHasListMarker && !rightHasListMarker) return true
  return (
    leftHasListMarker &&
    rightHasListMarker &&
    listStyleScopeKey(root, left) === listStyleScopeKey(root, right)
  )
}

function mergeAdjacentSameSyntax(
  source: string,
  root: Root,
  checkpoints: readonly SyntaxCheckpoint[],
  familyOf: readonly (string | null)[],
): SyntaxCheckpoint[] {
  const merged: SyntaxCheckpoint[] = []
  const mergedFamilies: (string | null)[] = []
  for (const [position, checkpoint] of checkpoints.entries()) {
    const family = familyOf[position] ?? null
    const previousFamily = mergedFamilies.at(-1) ?? null
    const tableRow =
      family === TABLE_ROW_FAMILY || previousFamily === TABLE_ROW_FAMILY
    const previous = tableRow ? undefined : merged.at(-1)
    const between = previous
      ? source.slice(previous.targetTo, checkpoint.targetFrom)
      : null
    if (
      !previous ||
      between === null ||
      !/^[\t ]*\n[\n\t ]*$/.test(between) ||
      indentationOf(source, previous) !== indentationOf(source, checkpoint) ||
      !sameParsedList(root, previous, checkpoint) ||
      !sameSyntax(previous, checkpoint)
    ) {
      merged.push(checkpoint)
      mergedFamilies.push(family)
      continue
    }

    // `mergeSegments` guarantees no two locked segments sit side by side, and
    // joining two cards must not break that: the text between them is locked
    // and so is the tail of the card before it.
    const segments: GuidedSyntaxSegment[] = []
    for (const segment of [
      ...previous.segments,
      { kind: "locked", value: between } as const,
      ...checkpoint.segments,
    ]) {
      const tail = segments.at(-1)
      if (tail?.kind === "locked" && segment.kind === "locked") {
        tail.value += segment.value
        continue
      }
      segments.push({ ...segment })
    }
    merged[merged.length - 1] = {
      ...previous,
      targetTo: checkpoint.targetTo,
      segments,
      canonicalInput: segments
        .filter(
          (segment): segment is Extract<GuidedSyntaxSegment, { kind: "input" }> =>
            segment.kind === "input",
        )
        .map((segment) => segment.value)
        .join(""),
    }
  }
  return merged
}

export function deriveSyntaxCheckpoints(
  target: string,
  _starterText: string,
): SyntaxCheckpoint[] {
  const source = target.replace(/\r\n?/g, "\n")
  const { root, mask, families, unionedRanges } = extractSyntaxRanges(source)

  const checkpoints: SyntaxCheckpoint[] = []
  // The family each checkpoint's first blank belongs to. Only the merge step
  // reads it, to keep a table's rows apart.
  const checkpointFamilies: (string | null)[] = []
  let lineStart = 0
  while (lineStart <= source.length) {
    const lineEnd = lineEndAt(source, lineStart)
    const grouped = unionedRanges.find((range) => range.from === lineStart)
    const checkpointEnd = grouped?.to ?? lineEnd
    const hasInput = mask
      .slice(lineStart, checkpointEnd)
      .some((isInput) => isInput)

    if (hasInput) {
      // Line-leading indentation is not Markdown grammar, so it never appears
      // inside the card: the checkpoint starts at the first mark or prose
      // character and the indentation rejoins the document as the untouched
      // slice between checkpoints.
      let contentStart = lineStart
      while (
        contentStart < checkpointEnd &&
        (source[contentStart] === " " || source[contentStart] === "\t")
      ) {
        contentStart += 1
      }
      const segments = mergeSegments(
        source,
        mask,
        contentStart,
        checkpointEnd,
        families,
      )
      const canonicalInput = segments
        .filter(
          (segment): segment is Extract<GuidedSyntaxSegment, { kind: "input" }> =>
            segment.kind === "input",
        )
        .map((segment) => segment.value)
        .join("")
      const activeOffset = mask.findIndex(
        (isInput, index) => index >= contentStart && index < checkpointEnd && isInput,
      )
      const line = lineNumberAt(source, lineStart)
      checkpoints.push({
        id: `syntax-${line}-${checkpoints.length + 1}`,
        line,
        targetFrom: contentStart,
        targetTo: checkpointEnd,
        activeOffset: activeOffset < 0 ? contentStart : activeOffset,
        canonicalInput,
        segments,
      })
      // A row is a table row whenever *any* of its blanks is a bar. Reading
      // only the first blank's family lost the rows whose first mark is
      // something else — a bold cell, or the `> ` of a quoted table — and the
      // never-join rule then collapsed them onto one card.
      const holdsTableBar = families
        .slice(contentStart, checkpointEnd)
        .some((candidate, offset) =>
          candidate === TABLE_ROW_FAMILY && mask[contentStart + offset] === true,
        )
      checkpointFamilies.push(
        holdsTableBar ? TABLE_ROW_FAMILY : (families[activeOffset] ?? null),
      )
    }

    if (checkpointEnd >= source.length) break
    lineStart = checkpointEnd + 1
  }

  return mergeAdjacentSameSyntax(source, root, checkpoints, checkpointFamilies)
}

export function buildGuidedDraft(
  target: string,
  checkpoints: readonly SyntaxCheckpoint[],
  completedCount: number,
  completedValues: Readonly<Record<string, string>> = {},
): string {
  if (checkpoints.length === 0) return ""
  // Checkpoint offsets were measured on the LF source, so slice that one.
  const source = target.replace(/\r\n?/g, "\n")
  // Everything before the first card is Goal text the exercise never asks
  // for, so it belongs on the page from the start. It used to appear only
  // after the first card was answered, which was survivable while the first
  // card sat at the top of the document — and stopped being survivable when
  // the opening title became given rather than asked for (#198), because a
  // given title nobody can see is a deleted one.
  if (completedCount <= 0) return source.slice(0, checkpoints[0]!.targetFrom)
  const boundedCount = Math.min(completedCount, checkpoints.length)
  const nextCheckpoint = checkpoints[boundedCount]
  const draftEnd = nextCheckpoint?.targetFrom ?? source.length
  const parts: string[] = []
  let cursor = 0
  const completedCheckpoints = checkpoints.slice(0, boundedCount)
  const root = parseMarkdownSource(source)
  const listStyles = coherentListStyles(
    root,
    completedCheckpoints,
    completedValues,
  )

  for (const checkpoint of completedCheckpoints) {
    parts.push(source.slice(cursor, checkpoint.targetFrom))
    const submittedValue = completedValues[checkpoint.id]
    const acceptedValue =
      submittedValue !== undefined &&
      acceptsGuidedSyntaxInput(checkpoint, submittedValue)
        ? submittedValue
        : checkpoint.canonicalInput
    parts.push(
      renderCheckpointWithInput(
        checkpoint,
        normalizeListStyle(
          checkpoint,
          acceptedValue,
          listStyles.get(listStyleScopeKey(root, checkpoint)) ?? {},
        ),
      ),
    )
    cursor = checkpoint.targetTo
  }

  parts.push(source.slice(cursor, draftEnd))
  return parts.join("")
}
