import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { App } from "./App"
import { RUN_STORAGE_KEY } from "./progress/learningStore"
import { LANG_STORAGE_KEY } from "./i18n/text"

it("retries a failed practice import without leaving today's five", async () => {
  localStorage.setItem(LANG_STORAGE_KEY, "ko")
  history.replaceState(null, "", "/practice")
  const user = userEvent.setup()
  let firstId: string
  vi.doMock("./components/PracticeScreen", () => {
    throw new Error("Failed to fetch dynamically imported module")
  })
  try {
    render(<App />)
    expect(screen.getByText("문서를 불러오는 중이다.")).toBeInTheDocument()
    expect(await screen.findByRole("alert")).toHaveTextContent("문서를 불러오지 못했다.")
    await waitFor(() => expect(localStorage.getItem(RUN_STORAGE_KEY)).not.toBeNull())
    firstId = JSON.parse(localStorage.getItem(RUN_STORAGE_KEY)!).ids[0]
    expect(screen.getByRole("banner")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "새로고침" })).toBeInTheDocument()
  } finally {
    vi.doUnmock("./components/PracticeScreen")
  }

  await user.click(screen.getByRole("button", { name: "다시 시도" }))
  expect(await screen.findByTestId("rd-editor")).toBeInTheDocument()
  expect(screen.getByTestId("run-progress")).toHaveTextContent("1/5")
  expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", firstId)
  expect(location.pathname).toBe("/practice")
})
