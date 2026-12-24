import { redo, undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it } from "vitest"
import { App } from "../App"
import { koCardsByMark } from "../content/ko"
import { markSlotsOf } from "../editor/markSlots"
import { LANG_STORAGE_KEY } from "../i18n/text"
import { emptyProgress } from "../progress/learning"
import { LEARNING_STORAGE_KEY } from "../progress/learningStore"

const problem = koCardsByMark.list[0]!.problem
const guidance = "마지막으로 확인한 모습이다. 위의 목표와 비교한다."

async function openSheet(lang = "ko", doc?: string) {
  const user = userEvent.setup()
  localStorage.setItem(LANG_STORAGE_KEY, lang)
  const id = lang === "ko" ? problem.id : "l1-inline-code-blue-value"
  window.history.replaceState(null, "", `/practice?doc=${doc ?? id}`)
  render(<App />)
  const view = EditorView.findFromDOM(await screen.findByRole("textbox"))!
  return {
    view,
    write(text: string) {
      act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }))
    },
    click: (id: string) => user.click(screen.getByTestId(id)),
  }
}

it("keeps the fill text and slots editable after undo from a saved blank page", async () => {
  localStorage.setItem(LEARNING_STORAGE_KEY, JSON.stringify({ ...emptyProgress(), blankPage: true }))
  const { view, click } = await openSheet("ko", "ko-heading-moa-memo-readme")
  expect(view.state.doc.length).toBe(0)
  await click("blank-page-toggle")
  const starter = view.state.doc.toString()
  expect(starter).toContain("모아 메모")
  expect(markSlotsOf(view)).toHaveLength(3)
  act(() => {
    undo(view)
  })
  expect(view.state.doc.toString()).toBe(starter)
  expect(markSlotsOf(view)).toHaveLength(3)
  act(() => view.dispatch(view.state.replaceSelection("#")))
  expect(view.state.doc.toString()).toBe("#" + starter)
  act(() => {
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe(starter)
    expect(undo(view)).toBe(false)
    expect(redo(view)).toBe(true)
  })
  expect(view.state.doc.toString()).toBe("#" + starter)
})

it("starts fresh on a fill–blank–fill round trip and keeps the next edited draft", async () => {
  const { view, click, write } = await openSheet("ko", "ko-heading-moa-memo-readme")
  const starter = view.state.doc.toString()
  await click("blank-page-toggle")
  expect(view.state.doc.toString()).toBe("")
  act(() => {
    expect(undo(view)).toBe(false)
  })
  write("draft")
  act(() => {
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("")
    expect(redo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("draft")
    expect(undo(view)).toBe(true)
  })
  await click("blank-page-toggle")
  expect(view.state.doc.toString()).toBe(starter)
  act(() => {
    expect(redo(view)).toBe(false)
    expect(undo(view)).toBe(false)
  })
  act(() => view.dispatch(view.state.replaceSelection("#")))
  await click("blank-page-toggle")
  expect(view.state.doc.toString()).toBe("#" + starter)
  act(() => {
    expect(undo(view)).toBe(true)
  })
  expect(view.state.doc.toString()).toBe(starter)
})

it("renders only the last check outside live feedback and removes retry guidance on pass", async () => {
  const { click, write } = await openSheet()
  await click("blank-page-toggle")
  write("**private-first**")
  expect(screen.queryByTestId("rd-mine")).toBeNull()
  await click("check")
  const panel = screen.getByRole("region", { name: "내가 쓴 것" })
  expect(panel.previousElementSibling).toBe(screen.getByTestId("rd-bar"))
  expect(panel.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull()
  expect(panel.querySelector("strong")).toHaveTextContent("private-first")
  expect(panel).toHaveTextContent(guidance)
  expect(screen.getByTestId("rd-status")).toHaveAttribute("aria-live", "polite")
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    expect(key + localStorage.getItem(key)).not.toContain("private-first")
  }

  write("    private-second")
  expect(panel.querySelector("strong")).toHaveTextContent("private-first")
  expect(panel).not.toHaveTextContent("private-second")
  await click("check")
  expect(screen.getByTestId("rd-mine").querySelector("pre")).toHaveTextContent("private-second")
  write(problem.target)
  await click("check")
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  const passed = screen.getByTestId("rd-mine")
  expect(within(passed).getByRole("list")).toBeInTheDocument()
  expect(passed).not.toHaveTextContent(guidance)
})

it.each([
  ["ko", "표의 셀이 10,000개를 넘어 미리보기를 생략한다."],
  ["en", "Preview omitted because the tables contain more than 10,000 cells."],
] as const)("limits the total expanded table cells in a retry preview (%s)", async (lang, message) => {
  const { click, write, view } = await openSheet(lang)
  await click("blank-page-toggle")
  const table = "|a".repeat(100) + "|\n" + "|-".repeat(100) + "|\n" + "|x|\n".repeat(99)
  const draft = table + "\n> |b|\n> |-|"
  write(draft)
  await click("check")
  const panel = screen.getByTestId("rd-mine")
  expect(panel.querySelectorAll("th, td")).toHaveLength(0)
  expect(panel).toHaveTextContent(message)
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
  expect(view.state.doc.toString()).toBe(draft)
  write(table)
  await click("check")
  expect(screen.getByTestId("rd-mine").querySelectorAll("th, td")).toHaveLength(10000)
})

it("clears the preview on a fresh draft, an undo, or a whitespace-only check", async () => {
  const { click, write, view } = await openSheet()
  await click("check")
  expect(screen.getByTestId("rd-mine")).toBeInTheDocument()
  await click("blank-page-toggle")
  expect(screen.queryByTestId("rd-mine")).toBeNull()
  write("wrong")
  await click("check")
  expect(screen.getByTestId("rd-mine")).toHaveTextContent("wrong")
  act(() => {
    expect(undo(view)).toBe(true)
  })
  expect(screen.queryByTestId("rd-mine")).toBeNull()
  write("still wrong")
  await click("check")
  write("  \n\t ")
  expect(screen.getByTestId("rd-mine")).toHaveTextContent("still wrong")
  await click("check")
  expect(screen.queryByTestId("rd-mine")).toBeNull()
})

it("drops the last check when another document opens", async () => {
  const { click } = await openSheet("en")
  await click("check")
  expect(screen.getByRole("region", { name: "What you wrote" })).toHaveTextContent(
    "This is how your last check renders. Compare it with the goal above.",
  )
  await click("another")
  expect(screen.queryByTestId("rd-mine")).toBeNull()
})

it("counts the opening fence as correct and names only the empty eighth line", async () => {
  const { click, view } = await openSheet("ko", "ko-code-block-moa-build")
  act(() => view.dispatch(view.state.replaceSelection("```")))
  await click("check")
  expect(screen.getByTestId("rd-status")).toHaveTextContent("8번째 줄")
  expect(screen.getByText("맞은 자리 1")).toBeInTheDocument()
  expect(screen.getByText("다시 쓸 자리 1")).toBeInTheDocument()
  expect(view.state.doc.line(5).text).toBe("```")
  expect(view.state.selection.main.head).toBe(view.state.doc.line(8).from)
})

it.each([
  ["ko", "ko-code-block-moa-build"],
  ["en", "l1-code-block-book-label"],
])("shows a tilde key only while repairing the closing fence (%s)", async (lang, id) => {
  const { click, view } = await openSheet(lang, id)
  act(() => view.dispatch(view.state.replaceSelection("~~~")))
  const key = () => screen.queryByRole("button", { name: "~" })
  expect(key()).toBeNull()
  await click("check")
  expect(screen.getByTestId("rd-status")).toHaveTextContent("~~~")
  for (let i = 0; i < 3; i++) {
    expect(key()).toHaveAttribute("data-needed")
    fireEvent.click(key()!)
  }
  expect(key()).toBeNull()
  await click("check")
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
})

it.each([
  ["ko", "ko-heading-moa-memo-readme", ">".repeat(3000) + " a", "중첩이 너무 깊어 미리보기를 생략한다."],
  ["en", "l1-list-art-box", "+ ".repeat(200) + "a", "Preview omitted because the nesting is too deep."],
] as const)("keeps a deeply nested wrong answer editable (%s)", async (lang, id, draft, message) => {
  const { click, write, view } = await openSheet(lang, id)
  await click("blank-page-toggle")
  write(draft)
  await click("check")
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
  expect(screen.getByTestId("rd-mine")).toHaveTextContent(message)
  expect(view.dom).toBeInTheDocument()
  expect(view.state.doc.toString()).toBe(draft)
  write("> short")
  await click("check")
  expect(screen.getByTestId("rd-mine").querySelector("blockquote")).toHaveTextContent("short")
})
