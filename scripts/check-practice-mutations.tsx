// Run with npx tsx scripts/check-practice-mutations.tsx.
import assert from "node:assert/strict"
import { renderToStaticMarkup } from "react-dom/server"
import React from "react"
import { koreanItems } from "../src/app/bankKo"
import { englishItems } from "../src/app/bankEn"
import { deriveMarkdownBlankGuides } from "../src/content/plaintextStarter"
import { focusedBlankSource } from "../src/app/focusSlots"
import { evaluateProblem } from "../src/engine/evaluateProblem"
import { RenderedDocumentBody } from "../src/components/RenderedDocument"

Object.assign(globalThis, { React })
const labels = { image: (alt: string) => `[img ${alt}]`, task: (checked: boolean) => checked ? "done" : "open" }
function render(source: string) {
  return renderToStaticMarkup(<RenderedDocumentBody source={source} labels={labels} />)
    .replace(/<\/?p>|\n|\s*start="1"| class="[^"]*"/g, "")
}

const edits: [RegExp, string[]][] = [
  [/#/g, ["##", "＃", ""]],
  [/^- (?!\[)/, ["* ", "+ ", "-", "1. ", "• "]],
  [/^- \[x\]/i, ["- [ ]", "* [X]", "- [v]", "- [✓]", "-[x]"]],
  [/^- \[ \]/, ["- [x]", "* [ ]", "- []", "-[ ]", "+ [ ]"]],
  [/^\d+\./, ["1.", "3.", "$&)", "5."]],
  [/\*\*/g, ["__", "*", "***"]],
  [/(?<!\*)\*(?!\*)/g, ["_", "**", "***"]],
  [/`+/g, ["``", "'", "~~~", "```", '"']],
  [/^> /, [">", ">> ", "＞ ", "< "]],
  [/^!\[/, ["["]], [/^\[/, ["!["]],
  [/\| /g, ["|", " | "]],
  [/---/g, ["-", ":---", "---:", "--", "===", "—"]],
  [/ /g, ["", "  "]],
]

// Each policy only applies to its own marker replacement.
function allowed(marker: string, replacement: string, id: string) {
  if (/^- \[[ x]\]/.test(marker) && /^- +\[[ x]\]/.test(replacement)) return "task state is optional"
  if (/^1\. /.test(marker) && /^[35]\. /.test(replacement)) return "first number is advisory"
  if (marker.includes("---") && replacement.replaceAll(":", "") === marker) return "table alignment is optional"
  if (replacement === "***" && /^\*{1,2}$/.test(marker)) return "balanced bold plus italic"
  if (marker === "> " && replacement === ">> ") return "recursive quotation is allowed"
  if (id.startsWith("l2-sectioned-checklist-") && marker === "- " && replacement === "")
    return "the exercise asks for at least two items"
  return null
}

const unexpected: string[] = []
for (const items of [koreanItems(), englishItems()]) {
  let checked = 0
  for (const { problem, marks } of items) {
    const { id, target, starterText } = problem
    const blanks = focusedBlankSource(target, starterText, marks, deriveMarkdownBlankGuides(target))
    const expected = blanks.guides.map((guide) => guide.expected!)
    function fill(values: string[]) {
      let offset = 0
      let result = ""
      for (const [i, guide] of blanks.guides.entries()) {
        result += blanks.starterText.slice(offset, guide.from) + values[i]
        offset = guide.from
      }
      return result + blanks.starterText.slice(offset)
    }
    assert.equal(fill(expected), target, id)
    assert.equal(evaluateProblem(problem, target).status, "matched", id)
    assert.equal(evaluateProblem(problem, blanks.starterText).status, "fail", id)
    const goal = render(target)
    const seen = new Set([target])
    for (const [i, marker] of expected.entries()) {
      const variants = new Set([""])
      for (const [pattern, options] of edits)
        for (const option of options) variants.add(marker.replace(pattern, option))
      for (const replacement of variants) {
        for (const all of [false, true]) {
          const draft = fill(expected.map((v, j) => (all ? v === marker : i === j) ? replacement : v))
          if (seen.has(draft)) continue
          seen.add(draft)
          checked++
          if (evaluateProblem(problem, draft).status !== "matched" || render(draft) === goal) continue
          if (!allowed(marker, replacement, id))
            unexpected.push(JSON.stringify({ id, marker, replacement, all }))
        }
      }
    }
  }
  console.log(items.length, "answers,", checked, "mutations")
}
assert.deepEqual(unexpected, [])
