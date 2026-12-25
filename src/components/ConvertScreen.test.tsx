import { readFileSync } from "node:fs"
import userEvent from "@testing-library/user-event"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, onTestFinished, vi } from "vitest"
import { LanguageProvider } from "../i18n/useText"
import { ConvertScreen } from "./ConvertScreen"

it("renders the latest table only when the narrow output opens or the screen widens", () => {
  const media = Object.assign(new EventTarget(), { matches: true })
  const matchMedia = vi.fn(() => media)
  vi.stubGlobal("matchMedia", matchMedia)
  onTestFinished(() => { vi.unstubAllGlobals() })
  const { container } = render(<LanguageProvider initialLang="en"><ConvertScreen /></LanguageProvider>)
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value: "Name\nFirst" } })
  fireEvent.change(input, { target: { value: "Name\nLast" } })
  expect(container.querySelector("table")).toBeNull()
  expect(container.querySelector("pre")).toHaveTextContent("Last")
  const workbook = readFileSync("src/styles/workbook.css", "utf8")
  const outputRule = workbook.split("@media").find((rule) =>
    rule.includes('.convert[data-output="false"] > :last-child'),
  )
  expect(matchMedia).toHaveBeenCalledWith(outputRule?.split("{")[0]?.trim())
  fireEvent.click(screen.getByRole("button", { name: "Output" }))
  expect(screen.getByRole("cell")).toHaveTextContent("Last")
  fireEvent.click(screen.getByRole("button", { name: "Input" }))
  fireEvent.change(input, { target: { value: "Name\nWide" } })
  media.matches = false
  act(() => { media.dispatchEvent(new Event("change")) })
  expect(screen.getByRole("cell")).toHaveTextContent("Wide")
})

it("updates the wide preview and skips it while the Markdown tool is active", async () => {
  const { container } = render(<LanguageProvider initialLang="en"><ConvertScreen /></LanguageProvider>)
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value: "Qty\n12" } })
  expect(screen.getByRole("cell")).toHaveTextContent("12")
  fireEvent.change(input, { target: { value: "Qty\n13" } })
  expect(container.querySelector("pre")).toHaveTextContent("13")
  expect(await screen.findByRole("cell", { name: "13" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Markdown → Text" }))
  expect(container.querySelector("table")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Table → Markdown" }))
  expect(screen.getByRole("cell")).toHaveTextContent("13")
})

it("draws a large table once typing pauses while the source stays current", () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const { container } = render(<LanguageProvider initialLang="en"><ConvertScreen /></LanguageProvider>)
  const input = screen.getByRole("textbox")
  const rows = "Name\n" + "Alice\n".repeat(1000)
  fireEvent.change(input, { target: { value: rows + "First" } })
  act(() => { vi.advanceTimersByTime(399) })
  fireEvent.change(input, { target: { value: rows + "Last" } })
  act(() => { vi.advanceTimersByTime(399) })
  expect(container.querySelector("table")).toBeNull()
  expect(container.querySelector("pre")).toHaveTextContent("Last")
  act(() => { vi.advanceTimersByTime(1) })
  expect([...container.querySelectorAll("td")].at(-1)).toHaveTextContent("Last")
})

it("copies numeric alignment and recalculates it when the header changes", async () => {
  const user = userEvent.setup()
  const { container } = render(
    <LanguageProvider initialLang="en">
      <ConvertScreen />
    </LanguageProvider>,
  )
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Qty\n12" } })
  const align = screen.getByRole("checkbox", { name: "Right-align number columns" })
  const header = screen.getByRole("checkbox", { name: "Use first row as header" })
  const source = container.querySelector("pre")!
  expect(align).not.toBeChecked()
  expect(source).not.toHaveTextContent("---:")
  await user.click(align)
  await user.click(screen.getByRole("button", { name: "Copy source" }))
  expect(await navigator.clipboard.readText()).toBe("| Qty |\n| ---: |\n| 12 |")
  await user.click(header)
  expect(source).not.toHaveTextContent("---:")
  expect(screen.queryByRole("status")).toBeNull()
  await user.click(header)
  expect(source).toHaveTextContent("---:")
  await user.click(align)
  expect(source).not.toHaveTextContent("---:")
})

async function openMarkdown() {
  const user = userEvent.setup()
  render(<LanguageProvider initialLang="en"><ConvertScreen /></LanguageProvider>)
  await user.click(screen.getByRole("button", { name: "Markdown → Text" }))
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value: "**Nabi**" } })
  return { user, input }
}

it("keeps the plain copy result when only formatting changes", async () => {
  const { user, input } = await openMarkdown()
  await user.click(screen.getByRole("button", { name: "Copy plain text" }))
  expect(await navigator.clipboard.readText()).toBe("Nabi")
  fireEvent.change(input, { target: { value: "*Nabi*" } })
  expect(screen.getByRole("status")).toHaveTextContent("Copied")
})

it.each(["success", "manual", "late"] as const)(
  "hides a formatted copy result after only the formatting changes (%s)",
  async (outcome) => {
    const { user, input } = await openMarkdown()
    vi.stubGlobal("ClipboardItem", class {})
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue(undefined)
    onTestFinished(() => {
      write.mockRestore()
      vi.unstubAllGlobals()
    })
    let finish!: () => void
    if (outcome === "late") {
      write.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    }
    if (outcome === "manual") write.mockRejectedValueOnce(new Error("denied"))
    await user.click(screen.getByRole("button", { name: "Copy formatted" }))
    expect(write).toHaveBeenCalledOnce()
    if (outcome === "success") expect(screen.getByRole("status")).toHaveTextContent("Copied")
    if (outcome === "manual") {
      expect(screen.getByLabelText("Select and copy manually")).toHaveValue("Nabi")
    }

    fireEvent.change(input, { target: { value: "*Nabi*" } })
    if (outcome === "late") await act(async () => finish())
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.queryByLabelText("Select and copy manually")).toBeNull()
  },
)

it("keeps deeply nested Markdown and explains why it cannot be converted", async () => {
  const { input } = await openMarkdown()
  const value = ">".repeat(3000) + " a"
  fireEvent.change(input, { target: { value } })
  expect(input).toHaveValue(value)
  expect(screen.getByRole("alert")).toHaveTextContent("The nesting is too deep to convert.")
  fireEvent.change(input, { target: { value: "> short" } })
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByText("short").closest("blockquote")).toBeInTheDocument()
})
