import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { LanguageProvider } from "../i18n/useText"
import { CARVED_STORAGE_KEY, useCarvedLines } from "../signatures/carvedLines"
import { CarveForm, CarvedBoard } from "./CarvedLines"

function Done() {
  const { lines, carve } = useCarvedLines()
  return (
    <LanguageProvider initialLang="en">
      <CarveForm onCarve={carve} />
      <CarvedBoard lines={lines} />
    </LanguageProvider>
  )
}

afterEach(() => window.localStorage.clear())

describe("carving a line", () => {
  it("explains local-only storage before and after carving in development", async () => {
    const user = userEvent.setup()
    render(<Done />)
    const notice = "Development server: Your line stays in this browser and is never sent."
    expect(screen.getByText(notice)).toBeInTheDocument()
    await user.type(screen.getByRole("textbox", { name: "Initials (up to 3)" }), "JW")
    await user.type(screen.getByRole("textbox", { name: "Your line (up to 20 characters)" }), "Done")
    await user.click(screen.getByRole("button", { name: "Carve" }))
    expect(await screen.findByTestId("carve-done")).toHaveTextContent(notice)
  })

  it("shows my line at once, marked as mine, and keeps it in this browser", async () => {
    const user = userEvent.setup()
    render(<Done />)
    expect(screen.queryByTestId("carved-board")).toBeNull()

    await user.type(screen.getByRole("textbox", { name: "Initials (up to 3)" }), "jwxx")
    await user.type(screen.getByRole("textbox", { name: "Your line (up to 20 characters)" }), "nailed it!")
    await user.click(screen.getByRole("button", { name: "Carve" }))

    expect(await screen.findByTestId("carve-done")).toBeInTheDocument()
    const board = screen.getByTestId("carved-board")
    expect(board).toHaveTextContent("JWX")
    expect(board).toHaveTextContent("nailed it!")
    expect(board).toHaveTextContent("yours")
    expect(JSON.parse(window.localStorage.getItem(CARVED_STORAGE_KEY) ?? "[]")).toHaveLength(1)
  })

  it("explains a refused link and keeps what was typed", async () => {
    const user = userEvent.setup()
    render(<Done />)
    const line = screen.getByRole("textbox", { name: "Your line (up to 20 characters)" })
    await user.type(line, "go to nabi.com")
    await user.click(screen.getByRole("button", { name: "Carve" }))

    expect(await screen.findByText("Links, addresses and contact details can’t be carved.")).toBeInTheDocument()
    expect(line).toHaveValue("go to nabi.com")
    expect(screen.queryByTestId("carved-board")).toBeNull()
  })
})
