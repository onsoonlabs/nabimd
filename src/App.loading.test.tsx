import { fireEvent, render, screen, waitFor } from "@testing-library/react"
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

async function openClearConfirmation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("settings"))
  await user.click(screen.getByTestId("clear-progress"))
  const confirmation = screen.getByText("이 브라우저의 진도와 도감, 학습일을 모두 지운다.")
  expect(confirmation).toHaveFocus()
  return confirmation
}

it("keeps the clear confirmation focused when the practice import finishes", async () => {
  localStorage.setItem(LANG_STORAGE_KEY, "ko")
  history.replaceState(null, "", "/practice")
  const user = userEvent.setup()
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("pointer: fine"),
    addListener() {},
    removeListener() {},
  }))
  let finish!: () => void
  const pending = new Promise<void>((resolve) => { finish = resolve })
  vi.doMock("./components/PracticeScreen", async (importOriginal) => {
    await pending
    return importOriginal()
  })
  try {
    render(<App />)
    const confirmation = await openClearConfirmation(user)
    expect(screen.getByText("문서를 불러오는 중이다.")).toBeInTheDocument()
    finish()
    await screen.findByRole("textbox")
    expect(confirmation).toHaveFocus()
    expect(screen.getByTestId("clear-progress-confirm")).toBeInTheDocument()
  } finally {
    vi.doUnmock("./components/PracticeScreen")
    vi.unstubAllGlobals()
  }
})

it("keeps the clear confirmation focused when the minute runs out", async () => {
  localStorage.setItem(LANG_STORAGE_KEY, "ko")
  history.replaceState(null, "", "/test")
  const user = userEvent.setup()
  render(<App />)
  const start = await screen.findByRole("button", { name: "테스트 시작" })
  await waitFor(() => expect(start).toBeEnabled())
  await user.click(start)
  expect(screen.getByRole("timer")).toBeInTheDocument()
  const confirmation = await openClearConfirmation(user)
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000)
  try {
    fireEvent(document, new Event("visibilitychange"))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("5개 중 0개 맞힘")
    expect(confirmation).toHaveFocus()
    expect(document.querySelector("#quiz-question")).toHaveTextContent("5개 중 0개 맞힘")
  } finally {
    clock.mockRestore()
  }
})

it.each(["the language button", "the logo and back"])("types into the document opened by %s", async (trigger) => {
  localStorage.setItem(LANG_STORAGE_KEY, "ko")
  history.replaceState(null, "", "/practice")
  const user = userEvent.setup()
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("pointer: fine"),
    addListener() {},
    removeListener() {},
  }))
  try {
    render(<App />)
    await screen.findByRole("textbox")
    const before = screen.getByTestId("practice").dataset.problemId
    if (trigger === "the language button") {
      await user.click(screen.getByTestId("lang-toggle"))
      await waitFor(() => expect(screen.getByTestId("practice").dataset.problemId).not.toBe(before))
    } else {
      await user.click(document.querySelector(".rd-logo")!)
      await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull())
      history.back()
    }
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus())
  } finally {
    vi.unstubAllGlobals()
  }
})

it("keeps the header focused when the minute runs out after its test link is pressed", async () => {
  localStorage.setItem(LANG_STORAGE_KEY, "ko")
  history.replaceState(null, "", "/test")
  const user = userEvent.setup()
  render(<App />)
  const start = await screen.findByRole("button", { name: "테스트 시작" })
  await waitFor(() => expect(start).toBeEnabled())
  await user.click(start)
  const link = document.querySelector<HTMLElement>('.main-nav a[aria-current="page"]')!
  await user.click(link)
  expect(link).toHaveFocus()
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000)
  try {
    fireEvent(document, new Event("visibilitychange"))
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("5개 중 0개 맞힘")
    expect(link).toHaveFocus()
    expect(document.querySelector("#quiz-question")).toHaveTextContent("5개 중 0개 맞힘")
  } finally {
    clock.mockRestore()
  }
})
