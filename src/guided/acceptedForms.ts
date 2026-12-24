import type { GuidedSyntaxSegment, SyntaxCheckpoint } from "./guidedSyntax"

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

export function acceptsGuidedSyntaxInput(
  checkpoint: SyntaxCheckpoint,
  value: string,
): boolean {
  const folded = foldTaskBoxCase(value)
  return acceptedGuidedSyntaxInputs(checkpoint).some(
    (accepted) => foldTaskBoxCase(accepted) === folded,
  )
}
