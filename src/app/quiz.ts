import { deriveMarkdownBlankGuides } from "../content/plaintextStarter"
import { alignMarkSlots } from "../editor/markSlots"
import { evaluateProblem } from "../engine/evaluateProblem"
import { focusedBlankSource } from "./focusSlots"
import type { PracticeItem } from "./practiceItem"

export const quizMarks = ["heading", "bold", "unordered-list", "inline-code", "blockquote"] as const

export function questions(items: readonly PracticeItem[]) {
  return quizMarks.map((mark) => {
    const choices = []
    for (const item of items) {
      if (item.mixed || item.marks[0] !== mark) continue
      const { problem } = item
      const { target, starterText } = problem
      const base = focusedBlankSource(
        target,
        starterText,
        item.marks,
        deriveMarkdownBlankGuides(target),
      )
      const gap = alignMarkSlots(target, base)?.[0]
      if (!gap || gap.to - gap.from > 3 || gap.to === gap.from) continue
      const before = target.slice(0, gap.from)
      const after = target.slice(gap.to)
      const grade = (input: string) =>
        evaluateProblem(problem, before + input + after).status === "matched"
      if (grade("") || !grade(target.slice(gap.from, gap.to))) continue
      const prefix = before.split("\n").at(-1)!
      const suffix = after.split("\n")[0]!
      choices.push({
        mark,
        id: problem.id,
        prefix,
        suffix,
        grade,
        size: gap.to - gap.from,
        line: prefix + target.slice(gap.from, gap.to) + suffix,
      })
      if (choices.length === 3) break
    }
    return choices
  })
}

export function remaining(end: number, now: number) {
  return Math.max(0, Math.ceil((end - now) / 1000))
}
