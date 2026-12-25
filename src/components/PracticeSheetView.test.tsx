import { redo, undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, onTestFinished, vi } from "vitest"
import { App } from "../App"
import { koreanItems } from "../app/bankKo"
import { usePracticeSheet } from "../app/practiceSheet"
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

it("announces each group on the same line without numbering a lone group", async () => {
  await openSheet("ko", "ko-mixed-camping-groceries")
  // The editor reports its first position after mounting.
  const place = await waitFor(() => {
    const element = document.querySelector(".puzzle-feedback .visually-hidden[aria-live]")
    expect(element).not.toBeNull()
    return element!
  })
  expect(place.textContent).toBe("3번째 줄, 2칸 중 1번째")
  const next = screen.getByRole("button", { name: "다음 칸" })
  fireEvent.click(next)
  expect(place.textContent).toBe("4번째 줄, 1번째 묶음, 4칸 중 1번째")
  fireEvent.click(next)
  expect(place.textContent).toBe("4번째 줄, 2번째 묶음, 2칸 중 1번째")
})

it("announces only the currently highlighted key, including keypad switches", async () => {
  const { click, view } = await openSheet("ko", "ko-mixed-training-signup")
  const feedback = document.querySelector(".puzzle-feedback")!
  const place = await waitFor(() => {
    const element = feedback.querySelector(".visually-hidden[aria-live]")
    expect(element).not.toBeNull()
    return element!
  })
  function needed(name: string) {
    const key = document.querySelector<HTMLElement>("[data-needed]")!
    expect(key).toHaveAccessibleDescription(/필요한 키/)
    expect(place).toHaveTextContent("필요한 키 " + name)
    expect(feedback.textContent?.match(/필요한 키/g)).toHaveLength(1)
    return key
  }
  expect(feedback).not.toHaveTextContent("필요한 키")
  await click("check")
  expect(feedback.querySelectorAll("[aria-live]")).toHaveLength(2)
  fireEvent.click(needed("숫자판으로 전환"))
  fireEvent.click(needed("1"))
  fireEvent.click(needed("마침표"))
  fireEvent.click(needed("공백"))
  fireEvent.click(needed("기호판으로 전환"))
  needed("여는 대괄호")
  fireEvent.click(screen.getByRole("button", { name: "다음 칸" }))
  needed("닫는 대괄호")
  act(() => view.dispatch(view.state.replaceSelection("*")))
  needed("앞 글자 지우기")
  await click("hint")
  expect(document.querySelector("[data-needed]")).toBeNull()
  expect(feedback).not.toHaveTextContent("필요한 키")
})

it("names jump buttons by visible number, line, group and fill state", async () => {
  const { view } = await openSheet("en", "l1-emphasis-important-note")
  fireEvent.click(screen.getByRole("button", { name: "Full document" }))
  const buttons = document.querySelectorAll(".puzzle-jump button")
  expect(buttons[0]).toHaveAccessibleName("1, Line 1, group 1, empty")
  act(() => view.dispatch(view.state.replaceSelection("*")))
  expect(buttons[0]).toHaveAccessibleName("1, Line 1, group 1, partly filled")
  act(() => view.dispatch(view.state.replaceSelection("*")))
  expect(buttons[0]).toHaveAccessibleName("1, Line 1, group 1, filled")
  expect(buttons[1]).toHaveAccessibleName("2, Line 1, group 2, empty")
  expect(buttons[0]?.textContent).toBe("1")
})

it("counts only occupied tiles in a jump label while repairing a flagged group", async () => {
  const { click, view } = await openSheet("ko", "ko-heading-moa-memo-readme")
  fireEvent.click(screen.getByRole("button", { name: "전체 문서" }))
  const first = document.querySelector(".puzzle-jump button")
  act(() => view.dispatch(view.state.replaceSelection("#*")))
  expect(first).toHaveAccessibleName("1, 1번째 줄, 채움")
  await click("check")
  expect(first).toHaveAccessibleName("1, 1번째 줄, 일부 채움")
  act(() => view.dispatch({ changes: { from: 1, to: 2, insert: " " } }))
  expect(first).toHaveAccessibleName("1, 1번째 줄, 채움")
})

it("names every group filled when a retry passes with another valid marker", async () => {
  const doc = koCardsByMark.bold[0]!.problem
  const { click, view } = await openSheet("ko", doc.id)
  fireEvent.click(screen.getByRole("button", { name: "전체 문서" }))
  await click("check")
  act(() => view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: doc.target.replaceAll("**", "__") },
  }))
  await click("check")
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  const buttons = [...document.querySelectorAll(".puzzle-jump button")]
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) expect(button.getAttribute("aria-label")).toMatch(/, 채움$/)
})

it("observes retry feedback once across edits and disconnects on leaving the sheet", async () => {
  const { click, view } = await openSheet("ko", "ko-heading-moa-memo-readme")
  const feedback = document.querySelector(".puzzle-feedback")!
  const registrations: Array<() => void> = []
  vi.stubGlobal("ResizeObserver", class {
    disconnect = vi.fn()
    observe(node: Element) {
      if (node === feedback) registrations.push(this.disconnect)
    }
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  await click("check")
  for (const char of "# ") act(() => view.dispatch(view.state.replaceSelection(char)))
  expect(registrations).toHaveLength(1)
  expect(registrations[0]).not.toHaveBeenCalled()
  expect(feedback).toHaveStyle({ position: "sticky" })
  await click("another")
  expect(registrations[0]).toHaveBeenCalledOnce()
  expect(feedback).not.toHaveAttribute("style")
})

it("focuses the named answer once and leaves the editor next in tab order", async () => {
  const user = userEvent.setup()
  const { click, view, write } = await openSheet()
  await click("check")
  await click("check")
  screen.getByTestId("show-answer").focus()
  await user.keyboard("{Enter}")
  const answer = screen.getByTestId("rd-answer")
  expect(answer).toHaveFocus()
  expect(answer).toHaveAccessibleName("정답 소스")
  expect(answer.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull()
  await user.tab()
  expect(view.contentDOM).toHaveFocus()
  write("draft")
  expect(view.contentDOM).toHaveFocus()
})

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

it("keeps both empty sections in repair while naming the first one", async () => {
  const { click, view } = await openSheet("ko", "ko-heading-moa-memo-readme")
  act(() => view.dispatch(view.state.replaceSelection("# ")))
  await click("check")
  expect(screen.getByTestId("rd-status")).toHaveTextContent("3번째 줄")
  act(() => view.dispatch(view.state.replaceSelection("## ")))
  expect(screen.getByTestId("rd-status")).not.toHaveTextContent("다시 확인해 보자.")
  await click("check")
  expect(screen.getByTestId("rd-status")).toHaveTextContent("6번째 줄")
})

it("marks every subset of missing sections in Korean fill documents", () => {
  for (const item of koreanItems()) {
    const lines = item.problem.target.split("\n")
    const sections = lines.flatMap((line, i) => line.startsWith("## ") ? [i + 1] : [])
    if (sections.length < 2) continue
    const { result, unmount } = renderHook(() => usePracticeSheet(item, {
      blankPage: false, onBlankPageChange: () => {}, onChecked: () => {},
    }))
    for (let mask = 0; mask < 2 ** sections.length; mask++) {
      const missing = sections.filter((_, i) => mask & (1 << i))
      const draft = lines.map((line, i) => missing.includes(i + 1)
        ? line.slice(3) : line.replace(/^## /, "##  ")).join("\n")
      act(() => {
        result.current.changeDraft(draft)
        result.current.check()
      })
      const verdict = result.current.verdict
      const label = item.problem.id + " " + missing.join(",")
      expect(verdict?.kind, label).toBe(missing.length ? "retry" : "pass")
      if (verdict?.kind === "retry") {
        expect.soft(verdict.failedLines, label).toEqual(missing.map((from) => ({ from, to: from })))
      }
    }
    unmount()
  }
})

it("keeps the opening fence and names only the empty eighth line", async () => {
  const { click, view } = await openSheet("ko", "ko-code-block-moa-build")
  act(() => view.dispatch(view.state.replaceSelection("```")))
  await click("check")
  expect(screen.getByTestId("rd-status")).toHaveTextContent("8번째 줄")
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
