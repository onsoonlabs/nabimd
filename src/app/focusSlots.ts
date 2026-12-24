import { alignMarkSlots } from "../editor/markSlots"
import { blankSourceFromStarter, derivePlaintextStarter } from "../content/plaintextStarter"
import type { MarkdownBlankGuideSource } from "../editor/markdownBlankGuides"
import type { MarkId } from "./marks"
import type { PracticeItem } from "./practiceItem"

/**
 * The marks one blank holds. A blank's markers are the target's mark
 * characters with spaces dropped, and one blank can hold several marks
 * (`-**` is a list item that starts in bold). Line-start marks are read off
 * the front first, then the inline marks in what is left. A closing `](…)`
 * belongs to a link or an image, so it reports both.
 */
export function marksInBlank(markers: string): Set<MarkId> {
  const found = new Set<MarkId>()
  let rest = markers
  const take = (pattern: RegExp, mark: MarkId) => {
    const match = pattern.exec(rest)
    if (!match) return
    found.add(mark)
    rest = rest.slice(match[0].length)
  }
  take(/^>+/, "blockquote")
  take(/^#{1,6}/, "heading")
  take(/^[-+*]\[[xX]?\]/, "task-list")
  if (!found.has("task-list")) take(/^[-+](?![-+])/, "unordered-list")
  take(/^\d+[.)]/, "ordered-list")

  if (rest.includes("```")) found.add("code-block")
  else if (rest.includes("`")) found.add("inline-code")
  if (/\*\*|__/.test(rest)) found.add("bold")
  else if (/[*_]/.test(rest)) found.add("italic")
  if (rest.includes("![")) found.add("image")
  else if (rest.includes("[")) found.add("link")
  if (rest.includes("]")) {
    found.add("link")
    found.add("image")
  }
  if (rest.includes("|")) found.add("table")
  return found
}

/**
 * Fill mode for one document: only the blanks of the marks it practises stay
 * open; the rest are written in. A blank no rule recognises stays open, and a
 * document where nothing would stay open falls back to every blank, so the
 * learner always has something to write.
 */
export function blankSourceForItem({ problem, marks }: PracticeItem): MarkdownBlankGuideSource {
  return focusBlanks(problem.target, problem.starterText, marks)
}

/** Callers supplying their own guides may also have a custom fallback starter. */
export function focusedBlankSource(
  target: string,
  starterText: string,
  marks: readonly MarkId[],
  allGuides: MarkdownBlankGuideSource["guides"],
): MarkdownBlankGuideSource {
  return focusBlanks(target, derivePlaintextStarter(target), marks, {
    guides: allGuides,
    starterText,
  })
}

function focusBlanks(
  target: string,
  starterText: string,
  marks: readonly MarkId[],
  fallback?: MarkdownBlankGuideSource,
): MarkdownBlankGuideSource {
  const focused = blankSourceFromStarter(target, starterText, (markers) => {
    const inBlank = marksInBlank(markers)
    return inBlank.size === 0 || marks.some((mark) => inBlank.has(mark))
  })
  const base =
    focused.guides.length > 0 ? focused : fallback ?? blankSourceFromStarter(target, starterText)
  const slots = alignMarkSlots(target, base)
  if (!slots) return base
  const guides: MarkdownBlankGuideSource["guides"][number][] = []
  let output = ""
  let cursor = 0
  for (const slot of slots) {
    output += target.slice(cursor, slot.from)
    const gap = target.slice(slot.from, slot.to)
    // Addresses and fence language tags are content. Leave their surrounding
    // punctuation editable, even when it shares a gap with another mark.
    for (const piece of gap.split(/((?<=\]\()(?:https?:\/\/|\/)[^)]+|(?<=`{3})[a-z]+$)/i)) {
      if (!piece) continue
      if (/^[a-z/]/i.test(piece) && !piece.startsWith("x")) output += piece
      else guides.push({ from: output.length, markers: piece, expected: piece })
    }
    cursor = slot.to
  }
  return { starterText: output + target.slice(cursor), guides }
}
