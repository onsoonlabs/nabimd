import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { InlineCode } from "./InlineCode"

describe("InlineCode", () => {
  it("shows each fence as one mark and preserves the language name", () => {
    const { container } = render(
      <InlineCode text="코드 위아래 줄에 ``` 를 하나씩 쓴다. 위쪽 ```js 뒤, 예: `ls`" />,
    )
    const codes = [...container.querySelectorAll("code")].map((code) => code.textContent)
    expect(codes).toEqual(["```", "```js", "ls"])
    expect(container.textContent).toContain(" 를 하나씩 쓴다. 위쪽 ")
  })

  it("keeps literal backticks inside double and escaped single spans", () => {
    const { container } = render(
      <InlineCode text={'`` Open `notes.txt`. `` and `Use \\`x\\`` and `open'} />,
    )
    expect([...container.querySelectorAll("code")].map((code) => code.textContent))
      .toEqual(["Open `notes.txt`.", "Use `x`"])
    expect(container.textContent).toBe("Open `notes.txt`. and Use `x` and `open")
  })
})
