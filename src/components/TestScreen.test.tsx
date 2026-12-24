import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { englishItems } from "../app/bankEn"
import { koreanItems } from "../app/bankKo"
import { markNameKey } from "../app/marks"
import { quizMarks } from "../app/quiz"
import { type Lang, translator } from "../i18n/text"
import { LanguageProvider } from "../i18n/useText"
import { TestScreen } from "./TestScreen"

function button(name: string) {
  return screen.getByRole("button", { name })
}

async function begin(lang: Lang = "ko", detail = 0) {
  const items = lang === "ko" ? koreanItems() : englishItems()
  const start = translator(lang)("quiz.go")
  render(
    <LanguageProvider initialLang={lang}>
      <TestScreen bank={{ status: "ready", lang, items }} />
    </LanguageProvider>,
  )
  await waitFor(() => expect(button(start)).toBeEnabled())
  const live = document.querySelector('[aria-live="polite"]')
  fireEvent.click(button(start), { detail })
  return live
}

it.each([0, 1])("only takes typing focus on keyboard start and retry (detail %i)", async (detail) => {
  const user = userEvent.setup()
  await begin("ko", detail)
  for (const retry of [false, true]) {
    if (retry) {
      for (let i = 0; i < 5; i++) fireEvent.click(button("모르겠음"))
      fireEvent.click(button("재도전"), { detail })
    }
    const input = screen.getByRole("textbox")
    if (detail === 0) {
      expect(input).toHaveFocus()
      fireEvent.keyDown(input, { key: "Enter", repeat: true })
      await user.keyboard("#")
      expect(input).toHaveValue("#")
      expect(screen.getByRole("timer").parentElement).toHaveTextContent("1/5")
    } else {
      expect(input).not.toHaveFocus()
    }
    button("제출").focus()
    fireEvent.click(button("*"))
    expect(button("제출")).toHaveFocus()
  }
})

it("submits once per Enter press, ignoring composition and repeats", async () => {
  await begin()
  const input = screen.getByRole("textbox")
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })
  expect(screen.getByRole("heading", { name: /1분 테스트/ })).toHaveTextContent("1/5")
  fireEvent.keyDown(input, { key: "Enter" })
  fireEvent.keyDown(input, { key: "Enter", repeat: true })
  expect(screen.getByRole("heading", { name: /1분 테스트/ })).toHaveTextContent("2/5")
  fireEvent.keyUp(input, { key: "Enter" })
  fireEvent.keyDown(input, { key: "Enter" })
  expect(screen.getByRole("heading", { name: /1분 테스트/ })).toHaveTextContent("3/5")
})

it.each(["제출", "모르겠음"])("cancels only repeated Enter activation on %s", async (name) => {
  await begin()
  const action = button(name)
  action.focus()
  expect(fireEvent.keyDown(action, { key: "Enter" })).toBe(true)
  expect(fireEvent.keyDown(action, { key: "Enter", repeat: true })).toBe(false)
})

it.each(["제출", "모르겠음"])("advances once on double-click of %s and accepts keypad input immediately", async (name) => {
  const user = userEvent.setup()
  await begin()
  await user.dblClick(button(name))
  expect(screen.getByRole("heading", { name: /1분 테스트/ })).toHaveTextContent("2/5")
  await user.click(button("*"))
  await user.click(button("*"))
  expect(screen.getByRole("textbox")).toHaveValue("**")
  await user.click(button("제출"))
  expect(screen.getByRole("heading", { name: /1분 테스트/ })).toHaveTextContent("3/5")
})

for (const lang of ["ko", "en"] as const) {
  const t = translator(lang)
  const skip = () => fireEvent.click(button(t("quiz.skip")))

  it.each(["type", "paste", "compose"])("%s converts ₩ to a graded backtick in " + lang, async (method) => {
    const user = userEvent.setup()
    await begin(lang)
    for (let i = 0; i < 3; i++) skip()
    const input = screen.getByRole("textbox")
    input.focus()
    if (method === "compose") {
      fireEvent.compositionStart(input)
      fireEvent.input(input, { target: { value: "₩" }, isComposing: true })
      expect(input).toHaveValue("₩")
      fireEvent.keyDown(input, { key: "Enter", isComposing: true })
      expect(screen.getByRole("timer").parentElement).toHaveTextContent("4/5")
      fireEvent.compositionEnd(input, { data: "₩" })
    } else if (method === "paste") {
      await user.paste("₩")
    } else {
      await user.keyboard("₩")
    }
    expect(input).toHaveValue("`")
    expect(document.querySelector(".quiz-field i")).toHaveTextContent("`")
    fireEvent.keyDown(input, { key: "Enter" })
    skip()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(t("quiz.score", { count: 1 }))
  })

  it("announces each new goal once and describes the gap without giving away marks in " + lang, async () => {
    const live = (await begin(lang))!
    expect(live).toBeInTheDocument()
    expect(live).toHaveClass("visually-hidden")
    const input = screen.getByRole("textbox")
    const blank = lang === "ko" ? "빈칸" : "blank"
    for (const [index, mark] of quizMarks.entries()) {
      if (index) skip()
      const goal = document.querySelector(".rd-doc")!.textContent!.trim()
      expect(live).toHaveTextContent(lang === "ko" ? `${index + 1}번` : `Question ${index + 1}`)
      expect(live).toHaveTextContent(t(markNameKey(mark)))
      expect(live).toHaveTextContent(goal)
      expect(live.textContent).not.toMatch(/[#*`>]/)
      const prefix = mark === "inline-code" ? (lang === "ko" ? "터미널에서 " : "Set the color to ") : ""
      const context = prefix + blank + " " + goal.slice(prefix.length)
      expect(input).toHaveAccessibleDescription(live.textContent + " " + context)
    }
    const before = live.textContent
    const observer = new MutationObserver(() => {})
    observer.observe(live, { subtree: true, childList: true, characterData: true })
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2000)
    try {
      fireEvent(document, new Event("visibilitychange"))
      expect(screen.getByRole("timer")).toHaveTextContent(t("quiz.time", { seconds: 58 }))
      expect(live.textContent).toBe(before)
      expect(observer.takeRecords()).toHaveLength(0)
    } finally {
      clock.mockRestore()
      observer.disconnect()
    }
  })

  it("focuses the score and names each review button with its result and mark in " + lang, async () => {
    await begin(lang)
    skip()
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000)
    try {
      fireEvent(document, new Event("visibilitychange"))
    } finally {
      clock.mockRestore()
    }
    const score = screen.getByRole("heading", { level: 1 })
    expect(score).toHaveFocus()
    expect(score).toHaveAttribute("tabindex", "-1")
    const reviews = document.querySelectorAll(".result-line button")
    expect(reviews).toHaveLength(5)
    reviews.forEach((review, index) => {
      const result = t(index === 0 ? "quiz.no" : "quiz.late") + " →"
      expect(review).toHaveTextContent(result)
      expect(review).toHaveAccessibleName(`${result} · ${t(markNameKey(quizMarks[index]!))}`)
    })
  })
}
