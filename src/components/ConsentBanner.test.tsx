import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import * as consent from "../consent/consent"
import { LanguageProvider } from "../i18n/useText"
import { ConsentBanner } from "./ConsentBanner"

function blocked() {
  throw new Error("Storage blocked")
}

function showBanner() {
  const onClose = vi.fn()
  render(
    <LanguageProvider initialLang="ko">
      <ConsentBanner onClose={onClose} />
    </LanguageProvider>,
  )
  return onClose
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it("keeps the banner open until retry succeeds and only then reloads", () => {
  consent.storeConsent(true)
  vi.spyOn(consent, "analyticsLoaded").mockReturnValue(true)
  const reload = vi.fn()
  vi.stubGlobal("window", Object.create(window, { location: { value: { reload } } }))
  const onClose = showBanner()
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(blocked)
  vi.spyOn(localStorage, "removeItem").mockImplementationOnce(blocked)
  const reject = screen.getByTestId("consent-reject")
  fireEvent.click(reject)
  expect(reload).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toHaveTextContent(/철회.*다시/)

  fireEvent.click(reject)
  expect(consent.readConsent()?.analytics).toBe(false)
  expect(screen.queryByRole("alert")).toBeNull()
  expect(reload).toHaveBeenCalledTimes(1)
})

it("closes on a first refusal even if both storage operations fail", () => {
  vi.spyOn(localStorage, "setItem").mockImplementation(blocked)
  vi.spyOn(localStorage, "removeItem").mockImplementation(blocked)
  const onClose = showBanner()
  fireEvent.click(screen.getByTestId("consent-reject"))
  expect(onClose).toHaveBeenCalledOnce()
  expect(screen.queryByRole("alert")).toBeNull()
})

it("only treats Escape inside the banner as a first refusal", () => {
  render(<textarea />)
  const editor = screen.getByRole("textbox")
  editor.focus()
  const onClose = showBanner()
  expect(editor).toHaveFocus()
  fireEvent.keyDown(editor, { key: "Escape" })
  expect(onClose).not.toHaveBeenCalled()
  expect(consent.readConsent()).toBeNull()
  const reject = screen.getByTestId("consent-reject")
  reject.focus()
  fireEvent.keyDown(reject, { key: "Escape" })
  expect(onClose).toHaveBeenCalledOnce()
  expect(consent.readConsent()?.analytics).toBe(false)
})

it("moves from the keyboard choice button to the first enabled checkbox", () => {
  showBanner()
  const choose = screen.getByRole("button", { name: "항목 고르기" })
  choose.focus()
  fireEvent.click(choose, { detail: 0 })
  expect(screen.getByTestId("consent-stats")).toHaveFocus()
})

it("preserves the saved choice on Escape", () => {
  consent.storeConsent(true)
  const onClose = showBanner()
  const reject = screen.getByTestId("consent-reject")
  reject.focus()
  fireEvent.keyDown(reject, { key: "Escape" })
  expect(onClose).toHaveBeenCalledOnce()
  expect(consent.readConsent()?.analytics).toBe(true)
})
