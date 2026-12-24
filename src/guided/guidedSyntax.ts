import type { Nodes, Parents } from "mdast"
import { parseMarkdownSource } from "../markdown/parser"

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

function expandInputForms(
  forms: string[][],
  transform: (form: readonly string[]) => string[] | null,
): void {
  for (const form of [...forms]) {
    const alternative = transform(form)
    if (alternative) forms.push(alternative)
  }
}

function replacePairedDelimiter(
  form: readonly string[],
  from: string,
  to: string,
): string[] | null {
  const openingIndex = form.findIndex((part) => part.endsWith(from))
  if (openingIndex < 0) return null
  const closingIndex = form.findIndex(
    (part, index) => index > openingIndex && part === from,
  )
  if (closingIndex < 0) return null

  const alternative = [...form]
  alternative[openingIndex] = `${form[openingIndex]!.slice(0, -from.length)}${to}`
  alternative[closingIndex] = to
  return alternative
}

const swappedDelimiters: Readonly<Record<string, string>> = {
  "**": "__",
  __: "**",
  "*": "_",
  _: "*",
}

type DelimiterPair = { openingIndex: number; closingIndex: number; mark: string }

/**
 * Every opening/closing delimiter pair among a checkpoint's input groups, in
 * source order and without overlap. One card can now hold several of them.
 */
function pairedDelimiterRuns(
  parts: readonly string[],
): readonly DelimiterPair[] {
  const pairs: DelimiterPair[] = []
  const used = new Set<number>()
  for (let index = 0; index < parts.length; index += 1) {
    if (used.has(index)) continue
    const part = parts[index]!
    const mark = Object.keys(swappedDelimiters).find((candidate) =>
      part.endsWith(candidate),
    )
    if (!mark) continue
    const closingIndex = parts.findIndex(
      (candidate, candidateIndex) =>
        candidateIndex > index && !used.has(candidateIndex) && candidate === mark,
    )
    if (closingIndex < 0) continue
    used.add(index)
    used.add(closingIndex)
    pairs.push({ openingIndex: index, closingIndex, mark })
  }
  return pairs
}

function swapDelimiterPair(
  form: readonly string[],
  { openingIndex, closingIndex, mark }: DelimiterPair,
): string[] | null {
  const opening = form[openingIndex]
  const closing = form[closingIndex]
  if (opening === undefined || closing === undefined) return null
  if (!opening.endsWith(mark) || closing !== mark) return null
  const replacement = swappedDelimiters[mark]!
  const alternative = [...form]
  alternative[openingIndex] = `${opening.slice(0, -mark.length)}${replacement}`
  alternative[closingIndex] = replacement
  return alternative
}

/**
 * Every accepted answer, kept as one entry per input group instead of one
 * joined string. Grading still compares the joined form, but the teacher's
 * note needs to say which group was wrong and what that group accepts.
 */
export function acceptedGuidedSyntaxGroupForms(
  checkpoint: SyntaxCheckpoint,
): readonly (readonly string[])[] {
  const seen = new Set<string>()
  return buildAcceptedForms(checkpoint).filter((form) => {
    const key = form.join("\u0000")
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function buildAcceptedForms(
  checkpoint: SyntaxCheckpoint,
): readonly (readonly string[])[] {
  const canonicalParts = checkpoint.segments
    .filter(
      (segment): segment is Extract<GuidedSyntaxSegment, { kind: "input" }> =>
        segment.kind === "input",
    )
    .map((segment) => segment.value)
  const forms = [canonicalParts]

  // One card can now hold every item of a list, so the marker alternates are
  // rewritten across all of its marker groups at once. Markdown starts a new
  // list when the marker changes partway down, so mixing `-` and `*` in one
  // list is a real mistake and no accepted form offers it.
  const unorderedGroups = canonicalParts.flatMap((part, index) => {
    const match = part.match(/^(\s*)([-+*])(\s+)/)
    return match ? [{ index, match }] : []
  })
  if (unorderedGroups.length > 0) {
    const current = unorderedGroups[0]!.match[2]
    for (const marker of ["-", "*", "+"] as const) {
      if (marker === current) continue
      const alternative = [...canonicalParts]
      for (const { index, match } of unorderedGroups) {
        const part = canonicalParts[index]!
        alternative[index] = `${match[1] ?? ""}${marker}${match[3] ?? ""}${part.slice(match[0].length)}`
      }
      forms.push(alternative)
    }
  }

  const orderedGroups = canonicalParts.flatMap((part, index) => {
    const match = part.match(/^(\s*\d+)([.)])(\s+)/)
    return match ? [{ index, match }] : []
  })
  if (orderedGroups.length > 0) {
    const delimiter = orderedGroups[0]!.match[2] === "." ? ")" : "."
    const alternative = [...canonicalParts]
    for (const { index, match } of orderedGroups) {
      const part = canonicalParts[index]!
      alternative[index] = `${match[1] ?? ""}${delimiter}${match[3] ?? ""}${part.slice(match[0].length)}`
    }
    forms.push(alternative)
  }

  // GFM reads `[x]` and `[X]` as the same checked item, and the name the card
  // shows recognises both. Recording only the spelling the Goal happens to use
  // rejected the other one, so a learner typing valid Markdown was marked
  // wrong.
  //
  // Each box chooses on its own, like the emphasis pairs below and unlike the
  // list markers above. A marker that changes partway down a list starts a
  // second list, so those must agree; two checked boxes constrain nothing, so
  // flipping them together rejected the valid mixed answer `[x]…[X]`.
  // Emphasis pairs do not constrain each other. `*one*` and `*two*` were two
  // cards before they were joined, and each accepted its own delimiter;
  // swapping only the first pair offered a mixed answer (`__**`) while
  // dropping the uniform one (`____`) — the opposite of both. Every pair
  // varies on its own, so the accepted set is the product of their choices.
  for (const pair of pairedDelimiterRuns(canonicalParts)) {
    expandInputForms(forms, (form) => swapDelimiterPair(form, pair))
  }

  if (
    canonicalParts.length === 2 &&
    canonicalParts[0] === canonicalParts[1] &&
    (canonicalParts[0] === "```" || canonicalParts[0] === "~~~")
  ) {
    const alternativeFence = canonicalParts[0] === "```" ? "~~~" : "```"
    expandInputForms(forms, (form) =>
      form[0] === canonicalParts[0] && form[1] === canonicalParts[1]
        ? [alternativeFence, alternativeFence]
        : null,
    )
  }

  const isSetextHeading =
    canonicalParts.length === 1 &&
    /^(?:=+|-+)$/.test(canonicalParts[0] ?? "") &&
    checkpoint.segments.some(
      (segment) =>
        segment.kind === "locked" && /\n[\t ]*$/.test(segment.value),
    )

  if (
    !isSetextHeading &&
    canonicalParts.length === 1 &&
    ["---", "***", "___"].includes(canonicalParts[0] ?? "")
  ) {
    for (const divider of ["---", "***", "___"]) {
      if (divider !== canonicalParts[0]) forms.push([divider])
    }
  }

  return forms
}

export function acceptedGuidedSyntaxInputs(
  checkpoint: SyntaxCheckpoint,
): readonly string[] {
  return [...new Set(buildAcceptedForms(checkpoint).map((form) => form.join("")))]
}

/**
 * `[X]` folded to `[x]`.
 *
 * GFM reads both as the same checked item, so a learner who types either one
 * is right. Offering the pair as two *accepted forms* doubled the form array
 * once per box, and a checked list merges onto a single card: fourteen items
 * produced 49,152 complete forms and about 12 MB of hint rows, which
 * `checkpointHintRows` builds on every render whether the Hint is open or
 * not. Folding the case where answers are compared keeps both spellings right
 * and leaves the form count exactly where it was.
 *
 * A blank holding `[X]` is a task box and nothing else — every other bracket
 * mark is split into its own group (`[`, `](`, `)`), so this cannot touch a
 * link.
 */
function foldTaskBoxCase(value: string): string {
  return value.replace(/\[X\]/g, "[x]")
}

/**
 * Which input groups in this attempt no group-wise accepted answer can
 * explain. An empty result means every group is typable as part of some
 * accepted form (the whole answer may still be rejected when the groups come
 * from different forms).
 */
export function missedGuidedSyntaxGroups(
  checkpoint: SyntaxCheckpoint,
  values: readonly string[],
): readonly number[] {
  const forms = acceptedGuidedSyntaxGroupForms(checkpoint)
  const groupCount = forms[0]?.length ?? 0
  const missed: number[] = []
  for (let index = 0; index < groupCount; index += 1) {
    const value = foldTaskBoxCase(values[index] ?? "")
    const explained = forms.some((form) => {
      const accepted = form[index]
      return accepted !== undefined && foldTaskBoxCase(accepted) === value
    })
    if (!explained) missed.push(index)
  }
  return missed
}

/** Every form this one group accepts, in the order Hint lists them. */
export function acceptedGuidedSyntaxGroupInputs(
  checkpoint: SyntaxCheckpoint,
  groupIndex: number,
): readonly string[] {
  const values = [
    ...new Set(
      acceptedGuidedSyntaxGroupForms(checkpoint).flatMap(
        (form) => form[groupIndex] ?? [],
      ),
    ),
  ]
  // The other spelling of a checked box is listed here rather than doubling
  // the accepted forms it would come from — see `foldTaskBoxCase`. One group
  // gains one row; the complete forms gain none.
  return [
    ...new Set(
      values.flatMap((value) =>
        value === "[x]"
          ? [value, "[X]"]
          : value === "[X]"
            ? [value, "[x]"]
            : [value],
      ),
    ),
  ]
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

export function acceptsGuidedSyntaxInput(
  checkpoint: SyntaxCheckpoint,
  value: string,
): boolean {
  const folded = foldTaskBoxCase(value)
  return acceptedGuidedSyntaxInputs(checkpoint).some(
    (accepted) => foldTaskBoxCase(accepted) === folded,
  )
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
  source: string,
  checkpoints: readonly SyntaxCheckpoint[],
  completedValues: Readonly<Record<string, string>>,
): Map<string, GuidedListStyle> {
  const styles = new Map<string, GuidedListStyle>()
  for (const checkpoint of checkpoints) {
    const indentation = listStyleScopeKey(source, checkpoint)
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

function listStyleScopeKey(source: string, checkpoint: SyntaxCheckpoint): string {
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
  visit(parseMarkdownSource(source), 0, 0)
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

type SourceRange = { from: number; to: number }

/**
 * Which syntax family owns each masked character. Adjacent marks from
 * different families (`> ` then `**`) are separate input groups the learner
 * answers side by side; marks from one family (`]` then `(` inside a link)
 * stay one group. `null` means the character is locked prose.
 */
type SyntaxFamilies = (string | null)[]

function isParent(node: Nodes): node is Parents {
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

function nodeRange(node: Nodes): SourceRange | null {
  const from = node.position?.start.offset
  const to = node.position?.end.offset
  return from === undefined || to === undefined ? null : { from, to }
}

function lineStartAt(source: string, offset: number): number {
  return source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1
}

function lineEndAt(source: string, offset: number): number {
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
  source: string,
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
    listStyleScopeKey(source, left) === listStyleScopeKey(source, right)
  )
}

/** A table's rows are never joined: see the `table` case in `markNodeSyntax`. */
const TABLE_ROW_FAMILY = "table-row"

function mergeAdjacentSameSyntax(
  source: string,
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
      !sameParsedList(source, previous, checkpoint) ||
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
  const root = parseMarkdownSource(source)
  if (!isParent(root) || root.children.length < 2) return false

  const title = root.children[0]
  if (!title || title.type !== "heading" || title.depth !== 1) return false

  const from = title.position?.start.offset
  if (from === undefined) return false
  return /^ {0,3}#{1,6}[\t ]+/.test(source.slice(from, lineEndAt(source, from)))
}

function unmaskGivenDocumentTitle(
  root: Nodes,
  source: string,
  mask: boolean[],
  families: SyntaxFamilies,
): void {
  if (!hasGivenDocumentTitle(source) || !isParent(root)) return

  const title = root.children[0]
  if (!title || title.type !== "heading") return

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

export function deriveSyntaxCheckpoints(
  target: string,
  _starterText: string,
): SyntaxCheckpoint[] {
  const source = target.replace(/\r\n?/g, "\n")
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

  return mergeAdjacentSameSyntax(source, checkpoints, checkpointFamilies)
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
  const listStyles = coherentListStyles(
    source,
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
          listStyles.get(listStyleScopeKey(source, checkpoint)) ?? {},
        ),
      ),
    )
    cursor = checkpoint.targetTo
  }

  parts.push(source.slice(cursor, draftEnd))
  return parts.join("")
}
