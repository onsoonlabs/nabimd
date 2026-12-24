import userEvent from "@testing-library/user-event"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, onTestFinished, vi } from "vitest"
import { LanguageProvider } from "../i18n/useText"
import { ConvertScreen } from "./ConvertScreen"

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
