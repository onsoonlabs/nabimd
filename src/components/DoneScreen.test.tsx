import { render, screen, within } from "@testing-library/react"
import { expect, it } from "vitest"
import { koreanItems } from "../app/bankKo"
import { LanguageProvider } from "../i18n/useText"
import { emptyLangProgress } from "../progress/learning"
import { DoneScreen } from "./DoneScreen"

it.each(["ko", "en"] as const)("offers another try only for a known retry in %s", (lang) => {
  const items = koreanItems().slice(0, 3)
  const progress = emptyLangProgress()
  const results = items.map(({ problem }, index) =>
    index === 2
      ? { passed: true as const }
      : { passed: true, problemId: problem.id, source: "sample", retriesBefore: index },
  )
  render(
    <LanguageProvider initialLang={lang}>
      <DoneScreen
        summary={{ items, results, before: progress }}
        progress={progress}
        onAgain={() => {}}
        onHome={() => {}}
      />
    </LanguageProvider>,
  )
  const cards = within(screen.getByTestId("done-cards")).getAllByRole("listitem")
  const title = items[1]!.problem.title
  expect(within(cards[0]!).queryByRole("button")).toBeNull()
  expect(within(cards[2]!).queryByRole("button")).toBeNull()
  const restored = items[2]!.problem
  const label = lang === "ko" ? "목표 문서" : "Target document"
  expect(cards[2]!).toHaveAccessibleName(`${restored.title} · ${label}`)
  expect(cards[2]!.querySelector("pre")?.textContent).toBe(restored.target)
  expect(within(cards[2]!).getByRole("group")).not.toBeEmptyDOMElement()
  const button = within(cards[1]!).getByRole("button")
  expect(button).toHaveAccessibleName(lang === "ko" ? `${title} 다시 쓰기` : `Write it again: ${title}`)
  expect(button.textContent).toBe(lang === "ko" ? "다시 쓰기" : "Write it again")
  expect(cards[1]!.textContent?.replace(title, "")).not.toMatch(/\d|틀림|wrong/i)
})
