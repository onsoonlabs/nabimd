import userEvent from "@testing-library/user-event"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { MARKS } from "../app/marks"
import { LanguageProvider } from "../i18n/useText"
import { GuideScreen } from "./GuideScreen"

const title = "조사 앞에서 별표가 그대로 보일 때"

it.each([false, true])("focuses only the selected entry, even after a search (embedded %s)", async (embedded) => {
  const user = userEvent.setup()
  const guide = (mark?: "bold" | "italic") => (
    <LanguageProvider initialLang="ko">
      <GuideScreen embedded={embedded} mark={mark} />
    </LanguageProvider>
  )
  const { rerender } = render(guide())
  const search = screen.getByRole("searchbox")
  await user.type(search, "bold")
  const link = screen.getByRole("link", { name: /굵게/ })
  link.focus()
  await user.keyboard("{Enter}")
  if (!embedded) rerender(guide("bold"))
  const heading = screen.getByRole("article").querySelector("h2")
  expect(heading).toHaveFocus()
  expect(heading).toHaveAttribute("tabindex", "-1")
  await user.type(search, "bold")
  await user.clear(search)
  if (!embedded) rerender(guide("italic"))
  expect(search).toHaveFocus()
})

it.each(["ko", "en"] as const)("shows particle guidance only for Korean bold and italic (%s)", (lang) => {
  const { rerender } = render(<></>)
  for (const mark of MARKS) {
    rerender(
      <LanguageProvider initialLang={lang}>
        <GuideScreen mark={mark} />
      </LanguageProvider>,
    )
    const heading = screen.queryByRole("heading", { name: title })
    if (lang === "ko" && (mark === "bold" || mark === "italic")) {
      expect(heading).toBeInTheDocument()
      const section = heading!.parentElement!
      const stars = mark === "bold" ? "**" : "*"
      const sources = ["@오늘(금)@은 쉰다", "@오늘@(금)은 쉰다", '@"오늘"@은', '"@오늘@"은']
        .map((s) => s.replaceAll("@", stars))
      expect(Array.from(section.querySelectorAll("pre"), (pre) => pre.textContent)).toEqual(sources)
      const docs = section.querySelectorAll(".rd-doc")
      expect(docs[0]).toHaveTextContent(sources[0]!)
      expect(docs[2]).toHaveTextContent(sources[2]!)
      for (const index of [1, 3]) {
        expect(docs.item(index).querySelector(mark === "bold" ? "strong" : "em")).toHaveTextContent("오늘")
      }
    } else {
      expect(heading).toBeNull()
    }
  }
})

it("shows the same guidance when selecting a mark in the practice dialog", () => {
  render(
    <LanguageProvider initialLang="ko">
      <GuideScreen embedded />
    </LanguageProvider>,
  )
  fireEvent.click(screen.getByRole("link", { name: /굵게/ }))
  expect(screen.getByRole("heading", { name: title })).toBeInTheDocument()
})

it.each(["ko", "en"] as const)("searches the reference section in %s", (lang) => {
  const { container } = render(
    <LanguageProvider initialLang={lang}>
      <GuideScreen embedded={lang === "en"} />
    </LanguageProvider>,
  )
  const search = (value: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value } })
  const names = () => Array.from(container.querySelectorAll("summary"), (item) => item.textContent)
  const heading = lang === "ko" ? "더 알아 둘 기호" : "More marks"
  const all = lang === "ko"
    ? ["줄바꿈", "취소선", "목록 안의 목록", "가로줄", "기호 그대로 쓰기"]
    : ["Line break", "Strikethrough", "Nested list", "Divider", "Literal marks"]
  expect(MARKS).toHaveLength(12)
  expect(screen.getAllByRole("link")).toHaveLength(12)
  expect(names()).toEqual(all)
  for (const [index, terms] of [
    ["줄바꿈", "엔터", " Line BREAK "],
    ["취소선", "~~"],
    ["밑에 목록 하나 더", "nested list"],
    ["---", "가로줄"],
    ["\\\\", "escape"],
  ].entries()) {
    for (const term of terms) {
      search(term)
      expect(names()).toEqual([all[index]])
      expect(screen.queryByRole("status")).toBeNull()
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument()
      expect(screen.queryByRole("link")).toBeNull()
      if (lang === "ko") {
        expect(screen.getByText("이 기호들은 예시로만 살펴본다. 따로 연습하는 장은 없다.")).toBeInTheDocument()
      }
    }
  }
  search("\\")
  expect(names()).toEqual([all[0], all[4]])
  search("-")
  expect(names()).toEqual([all[2], all[3]])
  expect(screen.getAllByRole("link").length).toBeGreaterThan(0)
  search("bold")
  expect(screen.getAllByRole("link")).toHaveLength(1)
  expect(screen.queryByText(heading)).toBeNull()
  expect(screen.queryByRole("status")).toBeNull()
  search("???")
  expect(screen.getByRole("status")).toHaveTextContent(lang === "ko" ? "일치하는 기호가 없다." : "No marks found.")
  expect(screen.queryByText(heading)).toBeNull()
})

it("keeps the native disclosure keyboard accessible and copies the two real spaces", async () => {
  const user = userEvent.setup()
  render(<LanguageProvider initialLang="ko"><GuideScreen /></LanguageProvider>)
  await user.type(screen.getByRole("searchbox"), "엔터")
  await user.tab()
  const summary = screen.getByText("줄바꿈", { selector: "summary" })
  expect(summary).toHaveFocus()
  const details = summary.closest("details")!
  expect(details.open).toBe(false)
  // jsdom leaves the browser's Enter activation click to the test.
  expect(fireEvent.keyDown(summary, { key: "Enter" })).toBe(true)
  fireEvent.click(summary, { detail: 0 })
  expect(details.open).toBe(true)
  const copy = (await screen.findAllByRole("button", { name: "원문 복사" }))[2]!
  const source = details.querySelectorAll("pre")[2]!
  expect(details.querySelectorAll(".rd-doc br")).toHaveLength(2)
  expect(source.querySelector(".guide-spaces")?.textContent).toBe("  ")
  expect(source.textContent).toMatch(/\S  \n/)
  const selection = window.getSelection()!
  selection.selectAllChildren(source)
  expect(selection.toString()).toBe("하나  \n둘")
  await user.click(copy)
  expect(await navigator.clipboard.readText()).toBe(source.textContent)
  const write = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"))
  await user.click(copy)
  write.mockRestore()
  expect(screen.getByLabelText("직접 선택해 복사")).toHaveValue(source.textContent)
})

it("shows success only beside the last example copied in the guide", async () => {
  const user = userEvent.setup()
  render(<LanguageProvider initialLang="ko"><GuideScreen mark="heading" /></LanguageProvider>)
  await user.click(screen.getByRole("button", { name: "원문 복사" }))
  await user.click(screen.getByText("줄바꿈", { selector: "summary" }))
  await screen.findByText("빈 줄을 넣으면 문단이 나뉜다.")
  const buttons = screen.getAllByRole("button", { name: "원문 복사" })
  for (const [button, source] of [[buttons[3]!, "하나  \n둘"], [buttons[4]!, "하나\n\n둘"]] as const) {
    await user.click(button)
    expect(await navigator.clipboard.readText()).toBe(source)
    expect(screen.getByText("복사됨").parentElement).toBe(button.parentElement)
  }
})

it("keeps the practice mark's space toggle separate from the copied source", async () => {
  const user = userEvent.setup()
  const { container } = render(<LanguageProvider initialLang="ko"><GuideScreen mark="heading" /></LanguageProvider>)
  expect(container.querySelectorAll("pre")).toHaveLength(1)
  await user.click(screen.getByRole("checkbox", { name: "공백·줄바꿈 표시" }))
  expect(screen.getByText("##·설치")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "원문 복사" }))
  expect(await navigator.clipboard.readText()).toBe("## 설치")
})
