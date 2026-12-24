import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it } from "vitest"
import { MARKS } from "../app/marks"
import { LanguageProvider } from "../i18n/useText"
import { GuideScreen } from "./GuideScreen"

const title = "조사 앞에서 별표가 그대로 보일 때"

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
