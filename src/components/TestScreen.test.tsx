import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it } from "vitest"
import { koreanItems } from "../app/bankKo"
import { LanguageProvider } from "../i18n/useText"
import { TestScreen } from "./TestScreen"

function button(name: string) {
  return screen.getByRole("button", { name })
}

async function begin() {
  render(
    <LanguageProvider initialLang="ko">
      <TestScreen bank={{ status: "ready", lang: "ko", items: koreanItems() }} />
    </LanguageProvider>,
  )
  await waitFor(() => expect(button("테스트 시작")).toBeEnabled())
  fireEvent.click(button("테스트 시작"))
}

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
