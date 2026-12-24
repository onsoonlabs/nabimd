import userEvent from "@testing-library/user-event"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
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
