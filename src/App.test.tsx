import { EditorView } from "@codemirror/view"
import { StrictMode } from "react"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { koreanItems } from "./app/bankKo"
import { emptyProgress, recordCheck, type LearningProgress } from "./progress/learning"
import { englishItems } from "./app/bankEn"
import { koCards, koCardsByMark } from "./content/ko"
import { LANG_STORAGE_KEY } from "./i18n/text"
import { reportUsage } from "./usage/reportUsage"
import { App } from "./App"
import { navigate } from "./app/routes"

vi.mock("./usage/reportUsage", () => ({ reportUsage: vi.fn() }))

const listCard = koCardsByMark.list[0]!.problem
const quoteCard = koCardsByMark.blockquote[0]!.problem

function goTo(path: string) {
  window.history.replaceState(null, "", path)
}

function editorView(): EditorView {
  const content = screen
    .getByTestId("rd-editor")
    .querySelector<HTMLElement>(".cm-content")
  const view = content ? EditorView.findFromDOM(content) : null
  if (!view) throw new Error("editor not mounted")
  return view
}

function replaceDraft(text: string) {
  const view = editorView()
  act(() => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  })
}

async function renderReady(path = "/") {
  goTo(path)
  render(<App />)
  await waitFor(() => {
    expect(screen.queryByText("문서를 불러오는 중이다.")).not.toBeInTheDocument()
  })
}

async function passCurrent(user: ReturnType<typeof userEvent.setup>) {
  // The editor mounts in an effect, after the sheet itself is on screen.
  await waitFor(editorView)
  const id = screen.getByTestId("practice").getAttribute("data-problem-id")
  replaceDraft(koCards.find(({ problem }) => problem.id === id)!.problem.target)
  await user.click(screen.getByTestId("check"))
  expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
}

beforeEach(() => {
  vi.mocked(reportUsage).mockClear()
  window.localStorage.setItem(LANG_STORAGE_KEY, "ko")
})

describe("home", () => {
  it("shows the twelve marks and the start button on a first visit", async () => {
    await renderReady("/")
    expect(
      screen.getByRole("heading", { level: 1, name: "마크다운, 한 칸씩 맞추기" }),
    ).toBeInTheDocument()
    const map = screen.getByTestId("mark-map")
    expect(within(map).getAllByRole("button")).toHaveLength(12)
    expect(within(map).getByRole("button", { name: /인용/ })).toHaveAttribute(
      "data-state",
      "new",
    )
    // The Korean bank covers all twelve marks.
    for (const cell of within(map).getAllByRole("button")) expect(cell).toBeEnabled()
    expect(screen.getByTestId("start-run")).toBeEnabled()
    expect(document.documentElement.lang).toBe("ko")
  })

  it("keeps the language of the guide a visitor first lands on", async () => {
    goTo("/en/guide/bold")
    render(<App />)
    act(() => navigate({ name: "home" }))
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Markdown, one tile at a time",
    )
    expect(document.documentElement.lang).toBe("en")
  })

  it("switches every word to English and remembers the choice", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    await user.click(screen.getByTestId("lang-toggle"))

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Markdown, one tile at a time",
      )
    })
    expect(document.documentElement.lang).toBe("en")
    expect(document.title).toBe("Nabi Markdown — write one document in Markdown")
    expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe("en")
    // No Korean left (the toggle names its target language, 한국어, on
    // purpose) and no dictionary key leaking through.
    await waitFor(() => expect(screen.getByTestId("start-run")).toBeEnabled())
    expect(screen.getByTestId("lang-toggle")).toHaveTextContent("한국어")
    const page = document.body.textContent?.replace("한국어", "") ?? ""
    expect(page).not.toMatch(/[가-힣]/)
    expect(page).not.toMatch(/\b(?:home|mark|practice|bar)\.[a-zA-Z-]+/)
  })
})

describe("practice", () => {
  it("opens Korean task sheets from a restored guide and keeps them across history and remount", async () => {
    const user = userEvent.setup()
    goTo("/guide/task-list")
    const app = render(<App />)
    await user.click(screen.getByTestId("lang-toggle"))
    expect(location.pathname).toBe("/en/guide/task-list")
    act(() => history.back())
    await user.click(await screen.findByRole("link", { name: "이 기호 연습" }))
    const expectTask = async () => {
      expect(location.pathname + location.search).toBe("/practice?mark=task-list")
      expect(document.documentElement.lang).toBe("ko")
      await screen.findByTestId("rd-editor")
      expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", expect.stringMatching(/^ko-task-list-/))
      expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("en")
    }
    await expectTask()
    act(() => history.back())
    await screen.findByRole("link", { name: "이 기호 연습" })
    act(() => history.forward())
    await screen.findByTestId("practice")
    await expectTask()
    app.unmount()
    render(<App />)
    await expectTask()
  })

  it("rotates the English closing sheet through known marks before repeating", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(LANG_STORAGE_KEY, "en")
    await renderReady("/")
    await user.click(await screen.findByTestId("start-run"))
    await screen.findByTestId("rd-editor")
    const items = englishItems()
    const current = () => items.find((item) =>
      item.problem.id === screen.getByTestId("practice").getAttribute("data-problem-id"),
    )!
    const met = new Set<string>()
    for (let i = 0; i < 4; i++) {
      const sheet = current()
      met.add(sheet.marks[0])
      replaceDraft(sheet.problem.target)
      await user.click(screen.getByTestId("check"))
      await user.click(await screen.findByTestId("next"))
    }
    const eligible = items.filter((item) =>
      item.mixed && !item.marks.includes("italic") && item.marks.every((mark) => met.has(mark)),
    )
    const ids = eligible.map((item) => item.problem.id)
    const seen = new Set<string>()
    const first = current().problem.id
    for (let i = 0; i < ids.length + 2; i++) {
      if (i > 0) await user.click(screen.getByTestId("another"))
      const sheet = current()
      expect(ids).toContain(sheet.problem.id)
      if (i < ids.length) expect(seen.has(sheet.problem.id)).toBe(false)
      if (i === ids.length) expect(sheet.problem.id).toBe(first)
      seen.add(sheet.problem.id)
    }
    expect(seen.size).toBe(ids.length)
  })

  it("starts today's five from home and counts the documents", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    await user.click(screen.getByTestId("start-run"))

    expect(window.location.pathname).toBe("/practice")
    await waitFor(() => {
      expect(screen.getByTestId("run-progress")).toHaveTextContent("오늘의 다섯 장 1/5")
    })
  })

  it("grades in place, offers the answer after two misses, and passes", async () => {
    const user = userEvent.setup()
    const grocery = listCard
    await renderReady(`/practice?doc=${grocery.id}`)

    expect(screen.getByTestId("instruction")).toHaveTextContent(
      `${grocery.prompt} 이번 기호: 목록`,
    )
    // The teaching line shows while the mark is untried, and a first
    // document also says how to enter marks.
    expect(screen.getByTestId("teaching")).toBeInTheDocument()
    expect(screen.getByTestId("slot-help")).toHaveTextContent("아래 버튼이나 키보드")

    // Only this document's mark is left blank: the title's # is already
    // written, so the first miss is about the list, not the title.
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-status")).toHaveTextContent(
      "목록으로 쓴다.",
    )
    expect(screen.getByTestId("rd-status")).not.toHaveTextContent("제목")
    expect(screen.queryByTestId("show-answer")).not.toBeInTheDocument()

    replaceDraft(grocery.target.replace(/^- /gm, "-"))
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-status")).toHaveTextContent(
      "목록 기호 뒤에는 공백 하나를 둔다.",
    )

    await user.click(screen.getByTestId("show-answer"))
    expect(screen.getByTestId("rd-answer")).toHaveTextContent("- 우유")

    replaceDraft(grocery.target)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    expect(screen.getByTestId("rd-status")).toHaveTextContent(
      "통과 — 목록 기호를 바르게 썼다.",
    )
    expect(screen.getByTestId("rd-mine")).toBeInTheDocument()
    expect(screen.getByTestId("next")).toBeInTheDocument()
  })

  it("names the line when the engine can place the miss", async () => {
    const user = userEvent.setup()
    const grocery = listCard
    await renderReady(`/practice?doc=${grocery.id}`)

    // The last item loses its marker and joins the item before it, so the
    // engine points at the whole list block.
    replaceDraft(grocery.target.replace(/\n- ([^\n]*)$/, "\n$1"))
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-status")).toHaveTextContent(
      /^3~6번째 줄: 항목 4개를/,
    )
  })

  it("shows the hint in two steps, the second one marking the blanks", async () => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${quoteCard.id}`)

    await user.click(screen.getByTestId("hint"))
    expect(screen.getByTestId("rd-status")).toHaveTextContent("쓸 기호: >")
    await user.click(screen.getByTestId("hint"))
    expect(screen.getByTestId("rd-status")).toHaveTextContent(quoteCard.hints[2])
    expect(document.querySelectorAll(".cm-markdown-blank-guide").length).toBeGreaterThan(0)
    await user.click(screen.getByTestId("hint"))
    expect(document.querySelectorAll(".cm-markdown-blank-guide")).toHaveLength(0)
  })

  it("shows code marks in the first hint as code, not wrapped in backticks", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(LANG_STORAGE_KEY, "en")
    await renderReady("/practice?doc=l1-inline-code-blue-value")
    await waitFor(() => screen.getByTestId("rd-editor"))
    await user.click(screen.getByTestId("hint"))
    const status = screen.getByTestId("rd-status")
    expect(status).toHaveTextContent("Marks to use: `")
    expect(status.querySelectorAll("code")).toHaveLength(1)
    expect(status.querySelector("code")).toHaveTextContent(/^`$/)
  })

  it("starts from a blank page on request, keeping typed work", async () => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)

    await user.click(screen.getByTestId("blank-page-toggle"))
    expect(editorView().state.doc.toString()).toBe("")

    replaceDraft("# 장")
    await user.click(screen.getByTestId("blank-page-toggle"))
    expect(editorView().state.doc.toString()).toBe("# 장")
  })

  it("opens a map cell's mark and moves on within it", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    await user.click(screen.getByRole("button", { name: /번호 목록/ }))

    expect(window.location.search).toBe("?mark=ordered-list")
    await waitFor(() => {
      expect(screen.getByTestId("instruction")).toHaveTextContent("이번 기호: 번호 목록")
    })
  })

  it("credits both passes when reopening the same mark from home", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    const openHeading = async () => {
      const map = within(screen.getByTestId("mark-map"))
      await user.click(map.getByRole("button", { name: /제목/ }))
      await waitFor(editorView)
      return screen.getByTestId("practice").getAttribute("data-problem-id")
    }
    const first = await openHeading()
    await passCurrent(user)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    const second = await openHeading()
    await passCurrent(user)

    expect(JSON.parse(localStorage.getItem("nabimd.learning.v1")!)).toMatchObject({
      ko: { marks: { heading: { tries: 2, passes: 2 } } },
      collection: { docs: [`ko:${first}`, `ko:${second}`] },
    })
    expect(second).not.toBe(first)
  })

  it("credits the same linked document again on browser Back from home", async () => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)
    await passCurrent(user)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    expect(screen.getByTestId("mark-map")).toBeInTheDocument()
    act(() => window.history.back())
    await waitFor(editorView)
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", listCard.id)
    await passCurrent(user)

    expect(JSON.parse(localStorage.getItem("nabimd.learning.v1")!)).toMatchObject({
      ko: { marks: { "unordered-list": { tries: 2, passes: 2 } } },
    })
  })

  it("keeps one credited editor across guide and collection dialogs", async ({ onTestFinished }) => {
    // jsdom lacks the modal dialog methods.
    const proto = HTMLDialogElement.prototype
    if (!proto.showModal) {
      proto.showModal = function () { this.open = true }
      proto.close = function () {
        this.open = false
        this.dispatchEvent(new Event("close"))
      }
      onTestFinished(() => {
        Reflect.deleteProperty(proto, "showModal")
        Reflect.deleteProperty(proto, "close")
      })
    }
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)
    await passCurrent(user)
    const editor = editorView()
    for (const name of ["기호 사전", "나비 도감"]) {
      await user.click(screen.getByRole("link", { name }))
      const dialog = screen.getByRole("dialog", { name })
      await user.click(within(dialog).getByRole("button", { name: "닫기" }))
      expect(dialog).not.toBeInTheDocument()
      expect(editorView()).toBe(editor)
    }
    replaceDraft("")
    await passCurrent(user)
    expect(JSON.parse(localStorage.getItem("nabimd.learning.v1")!)).toMatchObject({
      ko: { marks: { "unordered-list": { tries: 1, passes: 1 } } },
    })
  })

  it("goes back home with the browser's back button", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    await user.click(screen.getByTestId("start-run"))
    await waitFor(() => screen.getByTestId("practice"))

    act(() => {
      window.history.back()
    })
    await waitFor(() => {
      expect(screen.getByTestId("mark-map")).toBeInTheDocument()
    })
  })

  it("reopens a retried mixed document fresh and credits each pass once", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    for (let i = 0; i < 4; i++) {
      await passCurrent(user)
      await user.click(screen.getByTestId("next"))
    }
    const id = screen.getByTestId("practice").getAttribute("data-problem-id")
    const items = koreanItems()
    const item = items.find(({ problem }) => problem.id === id)!
    expect(item.mixed).toBe(true)
    const starter = (await waitFor(editorView)).state.doc.toString()
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
    await passCurrent(user)
    await user.click(screen.getByTestId("next"))

    const cards = screen.getByTestId("done-cards").textContent
    const facts = screen.getByTestId("done-facts").textContent
    const learning = (): LearningProgress => JSON.parse(localStorage.getItem("nabimd.learning.v1")!)
    const initial = learning()
    for (const round of [1, 2]) {
      await user.click(screen.getByRole("button", { name: item.problem.title + " 다시 쓰기" }))
      expect(await screen.findByTestId("practice")).toHaveAttribute("data-problem-id", id)
      expect((await waitFor(editorView)).state.doc.toString()).toBe(starter)
      expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "idle")
      await passCurrent(user)
      const current = learning()
      for (const mark of item.marks) {
        expect(current.ko.marks[mark]!.passes).toBe(initial.ko.marks[mark]!.passes + round)
      }
      expect(current.collection!.docs).toEqual(initial.collection!.docs)
      if (round === 1) {
        act(() => window.history.back())
        expect((await screen.findByTestId("done-cards")).textContent).toBe(cards)
        expect(screen.getByTestId("done-facts").textContent).toBe(facts)
      }
    }
    await user.click(screen.getByTestId("next"))
    const nextId = screen.getByTestId("practice").getAttribute("data-problem-id")
    expect(items.find(({ problem }) => problem.id === nextId)?.marks).toEqual([item.marks[0]])
  })

  it("keeps the completed five on Forward after starting another set with Back", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    for (let i = 0; i < 5; i++) {
      await passCurrent(user)
      await user.click(screen.getByTestId("next"))
    }
    const cards = screen.getByTestId("done-cards").textContent
    const facts = screen.getByTestId("done-facts").textContent

    act(() => window.history.back())
    expect(await screen.findByTestId("run-progress")).toHaveTextContent("1/5")
    await passCurrent(user)
    act(() => window.history.forward())
    expect((await screen.findByTestId("done-cards")).textContent).toBe(cards)
    expect(screen.getByTestId("done-facts").textContent).toBe(facts)
    expect(screen.getByTestId("carve-form")).toBeInTheDocument()

    act(() => window.history.back())
    expect(await screen.findByTestId("next")).toBeEnabled()
    act(() => window.history.forward())
    expect((await screen.findByTestId("done-cards")).textContent).toBe(cards)
    expect(vi.mocked(reportUsage).mock.calls).toEqual([
      ["run_start"], ["run_complete"], ["run_start"],
    ])

    await user.click(screen.getByTestId("settings"))
    await user.click(screen.getByTestId("clear-progress"))
    await user.click(screen.getByTestId("clear-progress-confirm"))
    expect(screen.queryByTestId("done-cards")).not.toBeInTheDocument()
    expect(screen.queryByTestId("carve-form")).not.toBeInTheDocument()
  })

  it("offers Next on Back and Forward to a passed sheet without restarting", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    await user.click(screen.getByTestId("start-run"))
    await screen.findByTestId("rd-editor")
    await passCurrent(user)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    act(() => window.history.back())
    expect(await screen.findByTestId("run-progress")).toHaveTextContent("1/5")
    expect(screen.getByTestId("next")).toBeEnabled()

    act(() => window.history.back())
    await screen.findByTestId("mark-map")
    act(() => window.history.forward())
    await user.click(await screen.findByTestId("next"))
    expect(screen.getByTestId("run-progress")).toHaveTextContent("2/5")
    await passCurrent(user)
    await user.click(screen.getByTestId("another"))
    expect(screen.getByTestId("run-progress")).toHaveTextContent("2/5")
    expect(screen.queryByTestId("next")).not.toBeInTheDocument()
    expect(screen.getByTestId("check")).toBeEnabled()
    expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"]])
  })
})

describe("practice session transitions", () => {
  const runKey = "nabimd.run.v1"
  const learningKey = "nabimd.learning.v1"
  const fifthSheet =
    '{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":4,"passed":[true,true,true,true,false]}'

  beforeEach(() => {
    vi.stubEnv("TZ", "UTC")
    vi.setSystemTime(new Date("2026-01-15T10:00:00Z"))
    const random = vi.spyOn(Math, "random").mockReturnValue(0.01)
    return () => {
      random.mockRestore()
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it("resumes the same fifth sheet after a single opening read error", async () => {
    localStorage.setItem(runKey, fifthSheet)
    const read = localStorage.getItem.bind(localStorage)
    let failed = false
    const spy = vi.spyOn(localStorage, "getItem").mockImplementation((key) => {
      if (key === runKey && !failed) {
        failed = true
        throw new Error("busy")
      }
      return read(key)
    })
    try {
      await renderReady("/practice")
      await waitFor(editorView)
      expect(screen.getByTestId("run-progress")).toHaveTextContent("5/5")
      expect(screen.queryByRole("alert")).toBeNull()
      expect(read(runKey)).toBe(fifthSheet)
    } finally {
      spy.mockRestore()
    }
  })

  it("keeps a passing deep draft on the sheet and its summary card", async () => {
    const user = userEvent.setup()
    const problem = koCardsByMark.heading[0]!.problem
    const saved = JSON.parse(fifthSheet)
    saved.ids[4] = problem.id
    localStorage.setItem(runKey, JSON.stringify(saved))
    await renderReady("/practice")
    await waitFor(editorView)
    await user.click(screen.getByTestId("blank-page-toggle"))
    const source = problem.target + "\n\n" + ">".repeat(3000) + " a"
    replaceDraft(source)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    const message = "중첩이 너무 깊어 미리보기를 생략한다."
    expect(screen.getByTestId("rd-mine")).toHaveTextContent(message)
    await user.click(screen.getByTestId("next"))
    const cards = await screen.findByTestId("done-cards")
    expect(cards.querySelector("li:last-child code")?.textContent).toBe(source)
    expect(cards).toHaveTextContent(message)
  })

  it("preserves the five on guide history changes and honors the practice language toggle", async () => {
    const user = userEvent.setup()
    await renderReady("/en/guide/task-list")
    await user.click(screen.getByTestId("lang-toggle"))
    localStorage.setItem(runKey, fifthSheet)
    act(() => history.back())
    await user.click(await screen.findByRole("link", { name: "Practice bullet lists" }))
    expect(location.search).toBe("?mark=unordered-list")
    await screen.findByTestId("rd-editor")
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", "l1-list-art-box")
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("ko")
    expect(localStorage.getItem(runKey)).toBe(fifthSheet)

    await user.click(screen.getByTestId("lang-toggle"))
    await screen.findByTestId("rd-editor")
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", expect.stringMatching(/^ko-list-/))
    expect(localStorage.getItem(runKey)).toBe(fifthSheet)
    act(() => history.back())
    await screen.findByRole("link", { name: "Practice bullet lists" })
    act(() => history.forward())
    await screen.findByTestId("rd-editor")
    expect(document.documentElement.lang).toBe("ko")
    expect(localStorage.getItem(runKey)).toBe(fifthSheet)
    await user.click(screen.getByTestId("lang-toggle"))
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe("en")
    expect(localStorage.getItem(runKey)).toBeNull()
  })

  it("records each check and advance through the five, including focus and the summary", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"]])
    const steps = []
    for (let i = 0; i < 5; i++) {
      const editor = await waitFor(editorView)
      const id = screen.getByTestId("practice").dataset.problemId
      await passCurrent(user)
      expect(editorView()).toBe(editor)
      expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"]])
      const checked = localStorage.getItem(runKey)
      const learning = localStorage.getItem(learningKey)
      const reward = screen.queryByText(/도감에 추가됨/)?.textContent
      const next = screen.getByTestId("next")
      if (i === 0) {
        next.focus()
        await user.keyboard("{Enter}")
      } else {
        await user.click(next)
      }
      expect(localStorage.getItem(learningKey)).toBe(learning)
      steps.push({ id, checked, learning, reward, advanced: localStorage.getItem(runKey) })
      if (i < 4) {
        const opened = await waitFor(editorView)
        expect(opened).not.toBe(editor)
        // With desktop autofocus off, only Enter on Next transfers focus.
        expect(opened.hasFocus).toBe(i === 0)
      }
    }
    expect(steps).toMatchInlineSnapshot(`
      [
        {
          "advanced": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":1,"passed":[true,false,false,false,false]}",
          "checked": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":0,"passed":[true,false,false,false,false]}",
          "id": "ko-heading-moa-memo-readme",
          "learning": "{"v":1,"ko":{"marks":{"heading":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-heading-moa-memo-readme"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-heading-moa-memo-readme"],"days":["2026-01-15"]}}",
          "reward": "도감에 추가됨 · 새싹나비",
        },
        {
          "advanced": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":2,"passed":[true,true,false,false,false]}",
          "checked": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":1,"passed":[true,true,false,false,false]}",
          "id": "ko-bold-elevator-check",
          "learning": "{"v":1,"ko":{"marks":{"heading":{"tries":1,"passes":1,"lastAt":1768471200000},"bold":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-bold-elevator-check","ko-heading-moa-memo-readme"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-heading-moa-memo-readme","ko:ko-bold-elevator-check"],"days":["2026-01-15"]}}",
          "reward": undefined,
        },
        {
          "advanced": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":3,"passed":[true,true,true,false,false]}",
          "checked": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":2,"passed":[true,true,true,false,false]}",
          "id": "ko-list-weekend-groceries",
          "learning": "{"v":1,"ko":{"marks":{"heading":{"tries":1,"passes":1,"lastAt":1768471200000},"bold":{"tries":1,"passes":1,"lastAt":1768471200000},"unordered-list":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-list-weekend-groceries","ko-bold-elevator-check","ko-heading-moa-memo-readme"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-heading-moa-memo-readme","ko:ko-bold-elevator-check","ko:ko-list-weekend-groceries"],"days":["2026-01-15"]}}",
          "reward": undefined,
        },
        {
          "advanced": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":4,"passed":[true,true,true,true,false]}",
          "checked": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":3,"passed":[true,true,true,true,false]}",
          "id": "ko-italic-monthly-books",
          "learning": "{"v":1,"ko":{"marks":{"heading":{"tries":1,"passes":1,"lastAt":1768471200000},"bold":{"tries":1,"passes":1,"lastAt":1768471200000},"unordered-list":{"tries":1,"passes":1,"lastAt":1768471200000},"italic":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-italic-monthly-books","ko-list-weekend-groceries","ko-bold-elevator-check","ko-heading-moa-memo-readme"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-heading-moa-memo-readme","ko:ko-bold-elevator-check","ko:ko-list-weekend-groceries","ko:ko-italic-monthly-books"],"days":["2026-01-15"]}}",
          "reward": undefined,
        },
        {
          "advanced": null,
          "checked": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":4,"passed":[true,true,true,true,true]}",
          "id": "ko-mixed-camping-groceries",
          "learning": "{"v":1,"ko":{"marks":{"heading":{"tries":1,"passes":1,"lastAt":1768471200000},"bold":{"tries":2,"passes":2,"lastAt":1768471200000},"unordered-list":{"tries":2,"passes":2,"lastAt":1768471200000},"italic":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-mixed-camping-groceries","ko-italic-monthly-books","ko-list-weekend-groceries","ko-bold-elevator-check","ko-heading-moa-memo-readme"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-heading-moa-memo-readme","ko:ko-bold-elevator-check","ko:ko-list-weekend-groceries","ko:ko-italic-monthly-books","ko:ko-mixed-camping-groceries"],"days":["2026-01-15"]}}",
          "reward": undefined,
        },
      ]
    `)
    expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"], ["run_complete"]])
    expect(window.location.pathname).toBe("/done")
    const texts = (id: string) =>
      Array.from(screen.getByTestId(id).children, (child) => child.textContent)
    expect(texts("done-cards")).toMatchInlineSnapshot(`
      [
        "모아 메모 안내# 모아 메모

      ## 설치
      내려받은 파일을 풀고 앱 폴더로 옮긴다.

      ## 사용
      메모를 쓰고 저장 단추를 누른다.모아 메모
      설치
      내려받은 파일을 풀고 앱 폴더로 옮긴다.
      사용
      메모를 쓰고 저장 단추를 누른다.",
        "엘리베이터 점검# 엘리베이터 점검

      **목요일 오전 10시부터** 두 시간 동안 멈춘다.
      계단을 이용한다.엘리베이터 점검
      목요일 오전 10시부터 두 시간 동안 멈춘다.
      계단을 이용한다.",
        "주말 장보기# 주말 장보기

      - 우유
      - 달걀 한 판
      - 식빵
      - 사과주말 장보기

      우유
      달걀 한 판
      식빵
      사과
      ",
        "이번 달 책# 이번 달 책

      다 읽은 책: *작은 숲*.
      읽을 책: *먼 바다의 편지*.이번 달 책
      다 읽은 책: 작은 숲.
      읽을 책: 먼 바다의 편지.",
        "캠핑 장보기# 캠핑 장보기

      - 고기 600g
      - **숯 한 포대**
      - 생수 여섯 병
      - 컵라면캠핑 장보기

      고기 600g
      숯 한 포대
      생수 여섯 병
      컵라면
      ",
      ]
    `)
    expect(texts("done-facts")).toMatchInlineSnapshot(`
      [
        "한 번에 통과한 장: 5장",
        "새로 해본 기호: 제목 · 굵게 · 기울임 · 목록",
      ]
    `)
  })

  it("writes learning once before the run on one check, without removing either", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    // setup.ts installs MemoryStorage in place of jsdom's Storage.
    const prototype = Object.getPrototypeOf(localStorage) as Storage
    const set = vi.spyOn(prototype, "setItem")
    const remove = vi.spyOn(prototype, "removeItem")
    try {
      await passCurrent(user)
      const sessionKey = (key: string) => key === learningKey || key === runKey
      expect(set.mock.calls.map(([key]) => key).filter(sessionKey)).toEqual([learningKey, runKey])
      expect(remove.mock.calls.filter(([key]) => sessionKey(key))).toEqual([])
    } finally {
      set.mockRestore()
      remove.mockRestore()
    }
  })

  it("keeps the editor on blank-page changes and remounts it on a trip home", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    const editor = await waitFor(editorView)
    await user.click(screen.getByTestId("blank-page-toggle"))
    expect(editorView()).toBe(editor)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    await user.click(screen.getByTestId("start-run"))
    const resumed = await waitFor(editorView)
    expect(resumed).not.toBe(editor)
    expect(resumed.state.doc.toString()).toBe("")
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", "ko-heading-moa-memo-readme")
  })

  it("replaces a passed heading in the run without taking back its credit", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    const editor = await waitFor(editorView)
    await passCurrent(user)
    const learning = localStorage.getItem(learningKey)
    await user.click(screen.getByTestId("another"))
    expect(await waitFor(editorView)).not.toBe(editor)
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", "ko-heading-weekly-meeting")
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "idle")
    expect(localStorage.getItem(learningKey)).toBe(learning)
    expect(localStorage.getItem(runKey)).toMatchInlineSnapshot(`"{"day":"2026-01-15","lang":"ko","ids":["ko-heading-weekly-meeting","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":0,"passed":[false,false,false,false,false]}"`)
  })

  it.each([
    ["another", "ko-list-today-errands"],
    ["lang-toggle", "l1-list-art-box"],
  ])("replaces a linked address and editor on %s", async (action, id) => {
    const user = userEvent.setup()
    localStorage.setItem(runKey, fifthSheet)
    await renderReady("/practice?doc=ko-list-weekend-groceries")
    const editor = await waitFor(editorView)
    const length = window.history.length
    await user.click(screen.getByTestId(action))
    expect(await waitFor(editorView)).not.toBe(editor)
    expect(window.location.pathname + window.location.search).toBe("/practice?mark=unordered-list")
    expect(window.history.length).toBe(length)
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", id)
    expect(localStorage.getItem(runKey)).toBe(action === "lang-toggle" ? null : fifthSheet)
  })

  it.each(["/practice?mark=heading", "/practice"])("cycles all eight passed headings at %s", async (path) => {
    const user = userEvent.setup()
    const ids = koCardsByMark.heading.map(({ problem }) => problem.id).reverse()
    let progress = emptyProgress()
    for (const problemId of ids) {
      progress = recordCheck(progress, "ko", { problemId, marks: ["heading"], passed: true, at: Date.now() })
    }
    const learning = JSON.stringify(progress)
    localStorage.setItem(learningKey, learning)
    if (path === "/practice") {
      const saved = JSON.parse(fifthSheet)
      saved.ids[0] = ids[0]
      localStorage.setItem(runKey, JSON.stringify({ ...saved, index: 0, passed: Array(5).fill(false) }))
    }
    await renderReady(path)
    const shown = [screen.getByTestId("practice").dataset.problemId]
    for (let i = 0; i < 8; i++) {
      await user.click(screen.getByTestId("another"))
      shown.push(screen.getByTestId("practice").dataset.problemId)
    }
    expect(shown).toEqual([...ids, ids[0]])
    expect(localStorage.getItem(learningKey)).toBe(learning)
  })

  it("cycles skipped mixed sheets in order and clears only the replaced result", async () => {
    const user = userEvent.setup()
    localStorage.setItem(runKey, fifthSheet)
    await renderReady("/practice")
    const replacements = []
    for (let i = 0; i < 5; i++) {
      const editor = await waitFor(editorView)
      // Exhaust the three eligible sheets before passing the first one on its return.
      if (i === 3) {
        await passCurrent(user)
        expect(JSON.parse(localStorage.getItem(runKey)!).passed).toEqual([true, true, true, true, true])
      }
      const learning = localStorage.getItem(learningKey)
      await user.click(screen.getByTestId("another"))
      expect(await waitFor(editorView)).not.toBe(editor)
      expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "idle")
      expect(localStorage.getItem(learningKey)).toBe(learning)
      replacements.push({
        id: screen.getByTestId("practice").dataset.problemId,
        run: localStorage.getItem(runKey),
      })
    }
    expect(replacements).toMatchInlineSnapshot(`
      [
        {
          "id": "ko-mixed-ai-trip-plan",
          "run": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-ai-trip-plan"],"index":4,"passed":[true,true,true,true,false]}",
        },
        {
          "id": "ko-mixed-team-weekly",
          "run": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-team-weekly"],"index":4,"passed":[true,true,true,true,false]}",
        },
        {
          "id": "ko-mixed-camping-groceries",
          "run": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-camping-groceries"],"index":4,"passed":[true,true,true,true,false]}",
        },
        {
          "id": "ko-mixed-ai-trip-plan",
          "run": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-ai-trip-plan"],"index":4,"passed":[true,true,true,true,false]}",
        },
        {
          "id": "ko-mixed-team-weekly",
          "run": "{"day":"2026-01-15","lang":"ko","ids":["ko-heading-moa-memo-readme","ko-bold-elevator-check","ko-list-weekend-groceries","ko-italic-monthly-books","ko-mixed-team-weekly"],"index":4,"passed":[true,true,true,true,false]}",
        },
      ]
    `)
    expect(localStorage.getItem(learningKey)).toMatchInlineSnapshot(`"{"v":1,"ko":{"marks":{"unordered-list":{"tries":1,"passes":1,"lastAt":1768471200000},"bold":{"tries":1,"passes":1,"lastAt":1768471200000}},"recentIds":["ko-mixed-camping-groceries"]},"en":{"marks":{},"recentIds":[]},"collection":{"ids":["sprout"],"docs":["ko:ko-mixed-camping-groceries"],"days":["2026-01-15"]}}"`)
  })

  async function clearHere(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId("settings"))
    await user.click(screen.getByTestId("clear-progress"))
    await user.click(screen.getByTestId("clear-progress-confirm"))
  }

  function changeLearningElsewhere(newValue: string | null) {
    const oldValue = localStorage.getItem(learningKey)
    if (newValue === null) localStorage.removeItem(learningKey)
    else localStorage.setItem(learningKey, newValue)
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: learningKey, oldValue, newValue }))
    })
  }

  it.each(["this", "another"])("discards the open run when %s tab clears progress", async (tab) => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await passCurrent(user)
    await user.click(screen.getByTestId("next"))
    await waitFor(editorView)
    if (tab === "this") {
      await clearHere(user)
      expect(screen.getByText("진도를 지웠다.")).toBeInTheDocument()
    } else {
      localStorage.removeItem(runKey)
      changeLearningElsewhere(null)
    }
    expect(window.location.pathname).toBe("/")
    expect(screen.queryByTestId("rd-editor")).not.toBeInTheDocument()
    expect(screen.getByTestId("mark-map").querySelector('[data-state="tried"]')).toBeNull()
    expect(localStorage.getItem(runKey)).toBeNull()
    expect(localStorage.getItem(learningKey)).toBeNull()
    await user.click(screen.getByTestId("start-run"))
    await waitFor(editorView)
    expect(screen.getByTestId("run-progress")).toHaveTextContent("1/5")
    expect(screen.getByTestId("teaching")).toBeInTheDocument()
    expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"], ["run_start"]])
  })

  it.each(["before", "after"])("keeps the draft when another tab saves the mode %s a failed choice", async (timing) => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)
    await waitFor(editorView)
    const blank = JSON.stringify({ v: 1, blankPage: true })
    if (timing === "before") localStorage.setItem(learningKey, blank)
    const write = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("full")
    })
    try {
      await user.click(screen.getByTestId("blank-page-toggle"))
    } finally {
      write.mockRestore()
    }
    replaceDraft(listCard.target)
    if (timing === "after") {
      expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없어")
      changeLearningElsewhere(blank)
    }
    expect.soft(screen.queryByRole("alert")).not.toBeInTheDocument()
    changeLearningElsewhere(JSON.stringify({ v: 1, blankPage: false }))
    expect(editorView().state.doc.toString()).toBe(listCard.target)
    await user.click(screen.getByTestId("check"))
    expect(JSON.parse(localStorage.getItem(learningKey)!)).toMatchObject({
      blankPage: false, collection: { docs: [`ko:${listCard.id}`] },
    })
  })

  it("keeps the single editor on another tab's save, but renews credit only on deletion", async () => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)
    const editor = await waitFor(editorView)
    await passCurrent(user)
    expect(screen.getByText(/도감에 추가됨/)).toBeInTheDocument()
    const saved = localStorage.getItem(learningKey)!
    const changed = JSON.stringify({ ...JSON.parse(saved), blankPage: true })
    changeLearningElsewhere(changed)
    expect(editorView()).toBe(editor)
    expect(screen.getByTestId("blank-page-toggle")).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByText(/도감에 추가됨/)).not.toBeInTheDocument()
    await waitFor(editorView)
    replaceDraft("")
    await passCurrent(user)
    expect(localStorage.getItem(learningKey)).toBe(changed)

    changeLearningElsewhere(null)
    expect(await waitFor(editorView)).toBe(editor)
    expect(screen.getByTestId("blank-page-toggle")).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByTestId("next")).toBeEnabled()
    replaceDraft("")
    await passCurrent(user)
    expect(localStorage.getItem(learningKey)).toBe(saved)
    expect(screen.getByText(/도감에 추가됨/)).toBeInTheDocument()
  })

  it.each([runKey, learningKey])("ties single credit to learning when only %s survives clearing", async (kept) => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const run = localStorage.getItem(runKey)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    await user.click(within(screen.getByTestId("mark-map")).getByRole("button", { name: /^목록/ }))
    const editor = await waitFor(editorView)
    await passCurrent(user)
    const learning = localStorage.getItem(learningKey)
    const remove = localStorage.removeItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, "removeItem").mockImplementation((key) => {
      if (key !== kept) remove(key)
    })
    try {
      await clearHere(user)
    } finally {
      spy.mockRestore()
    }
    expect(await waitFor(editorView)).toBe(editor)
    expect(screen.getByTestId("next")).toBeEnabled()
    expect(window.location.search).toBe("?mark=unordered-list")
    expect(localStorage.getItem(runKey)).toBe(kept === runKey ? run : null)
    expect(localStorage.getItem(learningKey)).toBe(kept === learningKey ? learning : null)
    expect(!!screen.queryByText(/도감에 추가됨/)).toBe(kept === learningKey)
    replaceDraft("")
    await passCurrent(user)
    const after = JSON.parse(localStorage.getItem(learningKey)!)
    expect(after.ko.marks["unordered-list"]).toMatchObject({ tries: 1, passes: 1 })
    expect(screen.getByText(/도감에 추가됨/)).toBeInTheDocument()
  })
})

describe("resuming today's five", () => {
  const key = "nabimd.run.v1"
  const warning = "다섯 장의 진행을 저장하지 못했다. 새로고침하면 이전 상태가 열릴 수 있다."

  it("warns while opening reads keep failing and saves after recovery", async () => {
    const user = userEvent.setup()
    const read = localStorage.getItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, "getItem").mockImplementation((k) => {
      if (k === key) throw new Error("blocked")
      return read(k)
    })
    try {
      await renderReady("/practice")
      await waitFor(editorView)
      expect(screen.getByRole("alert")).toHaveTextContent(warning)
      await passCurrent(user)
      expect(screen.getByRole("alert")).toHaveTextContent(warning)
      expect(read(key)).toBeNull()
    } finally {
      spy.mockRestore()
    }
    await user.click(screen.getByTestId("next"))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(JSON.parse(read(key)!)).toMatchObject({ index: 1 })
  })

  async function passFive(user: ReturnType<typeof userEvent.setup>) {
    for (let i = 0; i < 4; i++) {
      await passCurrent(user)
      await user.click(screen.getByTestId("next"))
    }
    await passCurrent(user)
  }

  async function finishFive(user: ReturnType<typeof userEvent.setup>) {
    await passFive(user)
    await user.click(screen.getByTestId("next"))
  }

  async function missAndReturn(user: ReturnType<typeof userEvent.setup>) {
    await renderReady("/practice")
    await waitFor(editorView)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    await user.click(screen.getByTestId("start-run"))
    await waitFor(editorView)
  }

  it.each(["getItem", "removeItem"] as const)("starts fresh when %s fails on completion", async (method) => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await passFive(user)
    const original = localStorage[method].bind(localStorage)
    let blocked = false
    const spy = vi.spyOn(localStorage, method).mockImplementation((k) => {
      if (k === key && !blocked) {
        blocked = true
        throw new Error("blocked")
      }
      return original(k)
    })
    try {
      await user.click(screen.getByTestId("next"))
    } finally {
      spy.mockRestore()
    }
    expect(blocked).toBe(true)
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ index: 4, passed: Array(5).fill(true) })
    expect.soft(screen.queryByRole("alert")).toHaveTextContent(warning)
    await user.click(screen.getByTestId("again"))
    expect.soft(await screen.findByTestId("run-progress")).toHaveTextContent("1/5")
    const finishAgain = screen.queryByTestId("next")
    if (finishAgain) await user.click(finishAgain)
    expect(vi.mocked(reportUsage).mock.calls).toEqual([["run_start"], ["run_complete"], ["run_start"]])
    await waitFor(editorView)
    expect(screen.queryByTestId("next")).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ index: 0, passed: Array(5).fill(false) })
  })

  it.each(["saved", "skipped"])("clears the run warning when the next save is %s", async (status) => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const write = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation((k, value) => {
      if (k === key) throw new Error("full")
      write(k, value)
    })
    try {
      await user.click(screen.getByTestId("check"))
    } finally {
      spy.mockRestore()
    }
    expect(screen.getByRole("alert")).toHaveTextContent(warning)
    if (status === "skipped") {
      const initial = JSON.parse(localStorage.getItem(key)!)
      localStorage.setItem(key, JSON.stringify({ ...initial, index: 1, passed: [true, false, false, false, false] }))
    }
    await passCurrent(user)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("clears the probe warning after saving learning progress on a resumed run", async () => {
    const user = userEvent.setup()
    goTo("/practice")
    const first = render(<App />)
    await waitFor(editorView)
    first.unmount()
    expect(localStorage.getItem(key)).not.toBeNull()
    expect(localStorage.getItem("nabimd.learning.v1")).toBeNull()
    const write = localStorage.setItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation((k, value) => {
      if (k === "__nabimd_learning_probe__") throw new Error("full")
      write(k, value)
    })
    try {
      await renderReady("/practice")
      await waitFor(editorView)
      expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없어")
      await passCurrent(user)
      expect(localStorage.getItem("nabimd.learning.v1")).not.toBeNull()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    } finally {
      spy.mockRestore()
    }
  })

  it("shows only the learning warning when both writes fail", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("full") })
    try {
      await user.click(screen.getByTestId("check"))
    } finally {
      spy.mockRestore()
    }
    expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없어")
  })

  it("counts a miss before visiting home in the summary and offers one rewrite", async () => {
    const user = userEvent.setup()
    await missAndReturn(user)
    await finishFive(user)
    expect(screen.getByTestId("done-facts")).toHaveTextContent("한 번에 통과한 장: 4장")
    expect(screen.getAllByRole("button", { name: / 다시 쓰기$/ })).toHaveLength(1)
  })

  it("offers the answer on the second miss across home and resets on replacement", async () => {
    const user = userEvent.setup()
    await missAndReturn(user)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("show-answer")).toBeEnabled()
    await user.click(screen.getByTestId("another"))
    await waitFor(editorView)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
    expect(screen.queryByTestId("show-answer")).not.toBeInTheDocument()
  })

  it("omits first tries when reloaded on the unpassed first sheet", async () => {
    const user = userEvent.setup()
    goTo("/practice")
    const first = render(<App />)
    await waitFor(editorView)
    await user.click(screen.getByTestId("check"))
    first.unmount()
    await renderReady("/practice")
    await finishFive(user)
    expect(screen.getByTestId("done-facts")).not.toHaveTextContent("한 번에 통과한 장")
  })
})

describe("progress and consent", () => {
  it.each([
    { learningFails: true, runFails: true },
    { learningFails: true, runFails: false },
    { learningFails: false, runFails: true },
  ])("reports only a verified clear and allows retry: %o", async ({ learningFails, runFails }) => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    await passCurrent(user)
    const learningKey = "nabimd.learning.v1"
    const runKey = "nabimd.run.v1"
    const learning = localStorage.getItem(learningKey)
    const run = localStorage.getItem(runKey)
    const remove = localStorage.removeItem.bind(localStorage)
    const spy = vi.spyOn(localStorage, "removeItem").mockImplementation((key) => {
      if (learningFails && (key === learningKey || runFails)) throw new Error("blocked")
      if (key === runKey && runFails) return
      remove(key)
    })
    try {
      await user.click(screen.getByTestId("settings"))
      await user.click(screen.getByTestId("clear-progress"))
      await user.click(screen.getByTestId("clear-progress-confirm"))
    } finally {
      spy.mockRestore()
    }
    expect(screen.queryByText("진도를 지웠다.")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("진도를 다 지우지 못했다.")
    expect(localStorage.getItem(learningKey)).toBe(learningFails ? learning : null)
    expect(localStorage.getItem(runKey)).toBe(runFails ? run : null)
    if (runFails) {
      expect(screen.getByTestId("next")).toBeEnabled()
    } else {
      expect(screen.getByTestId("mark-map").querySelector('[data-state="tried"]')).toBeTruthy()
    }

    await user.click(screen.getByTestId("clear-progress-confirm"))
    expect(screen.getByText("진도를 지웠다.")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByTestId("mark-map").querySelector('[data-state="tried"]')).toBeNull()
    expect(localStorage.getItem(learningKey)).toBeNull()
    expect(localStorage.getItem(runKey)).toBeNull()
  })

  it("still checks a remaining run after reload when removal is blocked", async () => {
    const user = userEvent.setup()
    localStorage.setItem("nabimd.run.v1", "{}")
    const spy = vi.spyOn(localStorage, "removeItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    try {
      await renderReady("/")
      await user.click(screen.getByTestId("settings"))
      await user.click(screen.getByTestId("clear-progress"))
      await user.click(screen.getByTestId("clear-progress-confirm"))
      expect(screen.queryByText("진도를 지웠다.")).not.toBeInTheDocument()
      const panelId = screen.getByTestId("settings").getAttribute("aria-controls")!
      const settings = within(document.getElementById(panelId)!)
      expect(settings.getByRole("alert")).toHaveTextContent("진도를 다 지우지 못했다.")
    } finally {
      spy.mockRestore()
    }
  })

  it("keeps the map across a reload and clears it from settings", async () => {
    const user = userEvent.setup()
    const grocery = listCard
    const first = await (async () => {
      goTo(`/practice?doc=${grocery.id}`)
      const view = render(<App />)
      await waitFor(editorView)
      return view
    })()
    replaceDraft(grocery.target)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    first.unmount()

    const stored = JSON.parse(window.localStorage.getItem("nabimd.learning.v1") ?? "null")
    expect(stored).toMatchObject({
      v: 1,
      ko: { marks: { "unordered-list": { tries: 1, passes: 1 } }, recentIds: [grocery.id] },
    })

    await renderReady("/")
    const cell = within(screen.getByTestId("mark-map")).getByRole("button", { name: /^목록/ })
    expect(cell).toHaveAttribute("data-state", "tried")

    await user.click(screen.getByTestId("settings"))
    await user.click(screen.getByTestId("clear-progress"))
    await user.click(screen.getByTestId("clear-progress-confirm"))
    expect(cell).toHaveAttribute("data-state", "new")
    expect(window.localStorage.getItem("nabimd.learning.v1")).toBeNull()
  })

  it("removes the retired drill's session progress unread", async () => {
    const { removeRetiredProgress } = await import("./progress/learningStore")
    window.sessionStorage.setItem("nabimd.progress.v5", "{}")
    window.sessionStorage.setItem("nabimd.session-seed.v1", "3")
    removeRetiredProgress()
    expect(window.sessionStorage.getItem("nabimd.progress.v5")).toBeNull()
    expect(window.sessionStorage.getItem("nabimd.session-seed.v1")).toBeNull()
  })

  it("returns to the footer after reopening cookie settings and closing by Escape or choice", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    const cookies = screen.getByTestId("open-cookies")
    cookies.focus()
    await user.click(screen.getByTestId("consent-reject"))
    expect(cookies).toHaveFocus()
    for (const escape of [true, false]) {
      await user.keyboard("{Enter}")
      expect(within(screen.getByTestId("consent")).getByRole("heading")).toHaveFocus()
      if (escape) await user.keyboard("{Escape}")
      else await user.click(screen.getByTestId("consent-reject"))
      expect(screen.queryByTestId("consent")).toBeNull()
      expect(cookies).toHaveFocus()
    }
  })

  it("asks about statistics once and loads the beacon only after consent", async () => {
    const user = userEvent.setup()
    await renderReady("/")
    expect(screen.getByTestId("consent")).toBeInTheDocument()
    expect(document.querySelector('script[src*="cloudflareinsights"]')).toBeNull()

    await user.click(screen.getByTestId("consent-reject"))
    expect(screen.queryByTestId("consent")).not.toBeInTheDocument()
    expect(JSON.parse(window.localStorage.getItem("nabimd.consent.v1")!)).toEqual({
      v: 1,
      analytics: false,
    })
    expect(document.querySelector('script[src*="cloudflareinsights"]')).toBeNull()

    await user.click(screen.getByTestId("open-cookies"))
    await user.click(screen.getByTestId("consent-accept"))
    const beacon = document.querySelector<HTMLScriptElement>('script[src*="cloudflareinsights"]')
    expect(beacon).not.toBeNull()
    expect(JSON.parse(beacon!.dataset.cfBeacon!)).toMatchObject({ spa: true })
  })
})

describe("several tabs and a withdrawn consent", () => {
  const key = "nabimd.learning.v1"
  const otherTab = JSON.stringify({
    v: 1,
    ko: { marks: {}, recentIds: [] },
    en: { marks: { heading: { tries: 1, passes: 1, lastAt: 1 } }, recentIds: ["other"] },
    collection: { ids: ["sprout"], docs: ["en:other"], days: ["2025-01-01"] },
    blankPage: true,
  })

  it("keeps an unseen English pass and setting without announcing its butterfly", async () => {
    const user = userEvent.setup()
    goTo(`/practice?doc=${listCard.id}`)
    render(<StrictMode><App /></StrictMode>)
    await waitFor(editorView)
    expect(localStorage.getItem(key)).toBeNull()
    localStorage.setItem(key, otherTab)
    await passCurrent(user)

    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      en: JSON.parse(otherTab).en,
      ko: { marks: { "unordered-list": { tries: 1, passes: 1 } } },
      collection: { ids: ["sprout"], docs: ["en:other", `ko:${listCard.id}`] },
      blankPage: true,
    })
    expect(screen.queryByText(/도감에 추가됨/)).not.toBeInTheDocument()

    const other = JSON.parse(localStorage.getItem(key)!)
    other.collection.ids.push("yellow")
    localStorage.setItem(key, JSON.stringify(other))
    await user.click(screen.getByTestId("blank-page-toggle"))
    expect(screen.queryByText(/도감에 추가됨/)).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      blankPage: false, collection: { ids: ["sprout", "yellow"] },
    })
  })

  it("warns until a failed setting change is saved along with the next pass", async () => {
    const user = userEvent.setup()
    await renderReady(`/practice?doc=${listCard.id}`)
    await waitFor(editorView)
    const write = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("full")
    })
    try {
      await user.click(screen.getByTestId("blank-page-toggle"))
    } finally {
      write.mockRestore()
    }
    expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없어")
    await passCurrent(user)
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      blankPage: true,
      collection: { docs: [`ko:${listCard.id}`] },
    })
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it.each([
    ["removeItem", "before"], ["removeItem", "after"],
    ["clear", "before"], ["clear", "after"],
  ])("retries a failed pass only if earned after the reset (%s, pass %s)", async (method, timing) => {
    const user = userEvent.setup()
    const oldValue = JSON.stringify({ v: 1, blankPage: false })
    localStorage.setItem(key, oldValue)
    await renderReady(`/practice?doc=${listCard.id}`)
    await waitFor(editorView)
    const reset = () => method === "clear" ? localStorage.clear() : localStorage.removeItem(key)
    if (timing === "after") reset()
    const write = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("full")
    })
    try {
      await passCurrent(user)
    } finally {
      write.mockRestore()
    }
    expect(screen.getByRole("alert")).toHaveTextContent("저장할 수 없어")
    if (timing === "before") reset()
    localStorage.setItem(key, otherTab)
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", method === "clear" ? {} : { key, oldValue }))
    })
    expect.soft(!!screen.queryByRole("alert")).toBe(timing === "after")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: otherTab }))
    })
    await user.click(screen.getByTestId("blank-page-toggle"))
    const saved = JSON.parse(localStorage.getItem(key)!)
    expect(saved.en).toEqual(JSON.parse(otherTab).en)
    expect.soft(saved.ko.marks).toEqual(timing === "before" ? {} : {
      "unordered-list": { tries: 1, passes: 1, lastAt: expect.any(Number) },
    })
    expect.soft(saved.collection.docs).toEqual(timing === "before" ? ["en:other"] : ["en:other", `ko:${listCard.id}`])
    expect.soft(saved.collection.days).toHaveLength(timing === "before" ? 1 : 2)
    replaceDraft("")
    await passCurrent(user)
    expect(JSON.parse(localStorage.getItem(key)!).ko.marks["unordered-list"]).toMatchObject({ tries: 1, passes: 1 })
  })

  it.each([true, false])("credits the sheet again when a deletion undid its pass (pass saved: %s)", async (passSaved) => {
    const user = userEvent.setup()
    localStorage.setItem(key, JSON.stringify({ v: 1, blankPage: false }))
    await renderReady(`/practice?doc=${listCard.id}`)
    await waitFor(editorView)
    const block = () => { throw new Error("full") }
    const write = vi.spyOn(localStorage, "setItem")
    try {
      if (!passSaved) write.mockImplementationOnce(block)
      await passCurrent(user)
      const oldValue = localStorage.getItem(key)
      localStorage.removeItem(key)
      if (!passSaved) {
        localStorage.setItem(key, otherTab)
        write.mockImplementationOnce(block)
      }
      // The setting changes after the deletion, before its event arrives.
      await user.click(screen.getByTestId("blank-page-toggle"))
      act(() => {
        window.dispatchEvent(new StorageEvent("storage", { key, oldValue }))
      })
    } finally {
      write.mockRestore()
    }
    replaceDraft("")
    await passCurrent(user)
    const saved = JSON.parse(localStorage.getItem(key)!)
    expect(saved.blankPage).toBe(true)
    expect(saved.ko.marks["unordered-list"]).toMatchObject({ tries: 1, passes: 1 })
  })

  it("keeps only the new pass before and after a delayed deletion event", async () => {
    const user = userEvent.setup()
    localStorage.setItem(key, otherTab)
    await renderReady(`/practice?doc=${listCard.id}`)
    await waitFor(editorView)
    localStorage.removeItem(key)
    await passCurrent(user)

    const saved = localStorage.getItem(key)!
    expect(JSON.parse(saved)).toMatchObject({
      en: { marks: {}, recentIds: [] },
      ko: { marks: { "unordered-list": { tries: 1, passes: 1 } } },
      collection: { docs: [`ko:${listCard.id}`] },
    })
    expect(JSON.parse(saved)).not.toHaveProperty("blankPage")
    expect(screen.getByText(/도감에 추가됨/)).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue: otherTab, newValue: null }))
    })
    expect(localStorage.getItem(key)).toBe(saved)
    expect(screen.getByText(/도감에 추가됨/)).toBeInTheDocument()
    await waitFor(editorView)
    replaceDraft("")
    await passCurrent(user)
    expect(localStorage.getItem(key)).toBe(saved)
  })

  it("keeps the draft in place and follows the other tab's progress on Start", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const key = "nabimd.run.v1"
    const initial = JSON.parse(localStorage.getItem(key)!)
    const answer = koCards.find(({ problem }) => problem.id === initial.ids[0])!.problem.target
    replaceDraft(answer)
    const ahead = JSON.stringify({ ...initial, index: 2, passed: [true, true, false, false, false] })
    localStorage.setItem(key, ahead)
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: ahead }))
    })
    expect(editorView().state.doc.toString()).toBe(answer)
    await user.click(screen.getByTestId("check"))
    expect(screen.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    expect(screen.getByTestId("run-progress")).toHaveTextContent("1/5")
    expect(localStorage.getItem(key)).toBe(ahead)

    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    await user.click(screen.getByTestId("start-run"))
    await waitFor(() => expect(screen.getByTestId("run-progress")).toHaveTextContent("3/5"))
    expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", initial.ids[2])
  })

  it("does not recreate a completed set and starts fresh from home", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const key = "nabimd.run.v1"
    const { ids } = JSON.parse(localStorage.getItem(key)!)
    const first = koCards.find(({ problem }) => problem.id === ids[0])!
    localStorage.removeItem(key)
    replaceDraft(first.problem.target)
    await user.click(screen.getByTestId("check"))
    await user.click(screen.getByTestId("next"))
    expect(screen.getByTestId("run-progress")).toHaveTextContent("2/5")
    expect(localStorage.getItem(key)).toBeNull()

    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    await user.click(screen.getByTestId("start-run"))
    await waitFor(() => expect(screen.getByTestId("run-progress")).toHaveTextContent("1/5"))
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ index: 0 })
  })

  it("opens a different set saved while home and leaves it intact on a delayed reset event", async () => {
    const user = userEvent.setup()
    await renderReady("/practice")
    await waitFor(editorView)
    const key = "nabimd.run.v1"
    const initial = JSON.parse(localStorage.getItem(key)!)
    await user.click(screen.getByRole("link", { name: "Nabi Markdown 홈" }))
    const ids = [...initial.ids].reverse()
    const replacement = JSON.stringify({ ...initial, ids })
    localStorage.setItem(key, replacement)
    await user.click(screen.getByTestId("start-run"))
    await waitFor(() => expect(screen.getByTestId("practice")).toHaveAttribute("data-problem-id", ids[0]))
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "nabimd.learning.v1", newValue: null }))
    })
    expect(localStorage.getItem(key)).toBe(replacement)
  })

  it("takes over progress another tab saved instead of overwriting it", async () => {
    await renderReady("/")
    const other = {
      v: 1,
      ko: { marks: { blockquote: { tries: 1, passes: 1, lastAt: 1 } }, recentIds: ["x"] },
      en: { marks: {}, recentIds: [] },
    }
    window.localStorage.setItem("nabimd.learning.v1", JSON.stringify(other))
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "nabimd.learning.v1" }))
    })
    const map = screen.getByTestId("mark-map")
    await waitFor(() => {
      expect(within(map).getByRole("button", { name: /인용/ })).toHaveAttribute("data-state", "tried")
    })
    // Taking it over does not write this tab's copy back.
    expect(JSON.parse(window.localStorage.getItem("nabimd.learning.v1")!)).toEqual(other)
  })

  it("reloads without the beacon when consent is withdrawn after it loaded", async () => {
    const user = userEvent.setup()
    const reload = vi.fn()
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    })
    await renderReady("/")
    await user.click(screen.getByTestId("consent-accept"))
    await user.click(screen.getByTestId("open-cookies"))
    await user.click(screen.getByTestId("consent-reject"))
    expect(JSON.parse(window.localStorage.getItem("nabimd.consent.v1")!)).toMatchObject({
      analytics: false,
    })
    expect(reload).toHaveBeenCalledOnce()
  })
})
