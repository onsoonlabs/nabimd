import { fireEvent, render } from "@testing-library/react"
import { expect, it } from "vitest"
import { englishItems } from "../app/bankEn"
import { koreanItems } from "../app/bankKo"
import { blankSourceForItem } from "../app/focusSlots"
import type { PracticeItem } from "../app/practiceItem"
import { puzzleKeys } from "../editor/puzzle"
import { translator } from "../i18n/text"
import { LanguageProvider } from "../i18n/useText"
import { MarkdownKeys } from "./MarkdownKeys"

it.each(["ko", "en"] as const)("keeps every keypad usable during tilde repair (%s)", (lang) => {
  const t = translator(lang)
  const { container, rerender } = render(<></>)
  const buttons = () => Array.from(container.querySelectorAll("button"))
  const toggle = (label: string) => buttons().find((button) => button.textContent === label)
  function pressKeys(item: PracticeItem) {
    const pressed = new Set<string>()
    rerender(
      <LanguageProvider initialLang={lang}>
        <MarkdownKeys fill marks={item.marks} highlight="~" onKey={(key) => pressed.add(key)} />
      </LanguageProvider>,
    )
    function pressPage() {
      const keys = buttons().filter((button) => button.textContent?.length === 1)
      expect(keys.length, item.problem.id).toBeGreaterThan(0)
      for (const key of keys) fireEvent.click(key)
    }
    pressPage()
    const numbers = toggle(t("puzzle.num"))
    const keys = puzzleKeys(item.marks, "~")
    expect(!!numbers, item.problem.id).toBe(keys.length > 8 && item.marks.includes("ordered-list"))
    if (numbers) {
      fireEvent.click(numbers)
      pressPage()
      fireEvent.click(toggle(t("puzzle.sym"))!)
    }
    fireEvent.click(toggle(t("editor.space"))!)
    return pressed
  }

  // Documents with the same marks render the same buttons.
  const layouts = new Map<string, Set<string>>()
  for (const item of lang === "ko" ? koreanItems() : englishItems()) {
    const layout = item.marks.join(",")
    const pressed = layouts.get(layout) ?? pressKeys(item)
    layouts.set(layout, pressed)
    const needed = blankSourceForItem(item).guides.map((guide) => guide.expected).join("")
    for (const key of new Set(needed + "~")) expect(pressed, item.problem.id).toContain(key)
  }
})
