import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import projections from "../../curriculum/problem-bank/runtime-projections.generated.json"
import { RenderedDocumentBody } from "./RenderedDocument"

const englishLabels = {
  image: (alt: string) => `[Image: ${alt || "image"}]`,
  task: (checked: boolean) => (checked ? "Done task" : "Open task"),
}

/** A labelled region around the body, the way the screens place it. */
function RenderedDocument({
  label,
  source,
  emptyMessage,
}: {
  label: string
  source: string
  emptyMessage?: string
}) {
  return (
    <section aria-label={label} className="rendered-document">
      <RenderedDocumentBody
        emptyMessage={emptyMessage}
        labels={englishLabels}
        source={source}
      />
    </section>
  )
}

describe("RenderedDocument", () => {
  it("anchors every published goal to its source", () => {
    const { container, rerender } = render(<></>)
    for (const { id, target } of Object.values(projections.levels).flat()) {
      rerender(<RenderedDocumentBody labels={englishLabels} lineAnchors source={target} />)
      expect(container.querySelector("[data-line]"), id).not.toBeNull()
    }
  })

  it("renders Setext and closed or empty ATX headings", () => {
    const source = "Primary\n=======\n\nSecondary\n   ---\n\n# Release notes #\n\n###\n\n# #"
    render(<RenderedDocument label="Goal" source={source} />)
    expect(screen.getAllByRole("heading").map((h) => [h.tagName, h.textContent])).toEqual([
      ["H1", "Primary"],
      ["H2", "Secondary"],
      ["H1", "Release notes"],
      ["H3", ""],
      ["H1", ""],
    ])
  })

  it("starts an ordered list at its first number and keeps task checkboxes", () => {
    const source = "3) Alpha\n9) [x] Beta\n1) Gamma"
    render(<RenderedDocument label="Goal" source={source} />)
    expect(screen.getByRole("list")).toHaveAttribute("start", "3")
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(items[1]?.querySelector("input")).toBeChecked()
    expect(items[1]).toHaveTextContent("Beta")
  })

  it("keeps escaped pipes and delimiter-like rows in the table body", () => {
    const source = "| Text | Owner |\n| --- | --- |\n| A \\| B | Nabi |\n| --- | --- |"
    render(<RenderedDocument label="Goal" source={source} />)
    expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "A | B", "Nabi", "---", "---",
    ])
  })

  it.each(["hello", "1. ```"])("keeps the last line of an unclosed fence: %s", (line) => {
    const { container } = render(<RenderedDocument label="Goal" source={"```\n" + line} />)
    expect(container.querySelector("pre code")?.textContent).toBe(line + "\n")
  })

  it.each([
    [" ```\n\t```", "div", "   ```"],
    ["> - ```\n>       ```", "blockquote li", "    ```"],
    ["> ```\n>code\n> ```", "blockquote", "code"],
    ["> ```\n>\tcode\n> ```", "blockquote", "  code"],
    ["> ```ts\n> const answer = 42\n> ```", "blockquote", "const answer = 42"],
    ["- ~~~js\n  answer()\n  ~~~", "li", "answer()"],
    [">     first\n>     second", "blockquote", "first\nsecond"],
    ["- item\n\n      first\n      second", "li", "first\nsecond"],
  ])("preserves code content for %s", (source, parent, code) => {
    const { container } = render(<RenderedDocument label="Goal" source={source} />)
    expect(container.querySelector(`${parent} pre code`)?.textContent).toBe(code + "\n")
  })

  it("renders inline formatting in a nested list and a following rule", () => {
    const source = "- outer\n  - *inner* and `code`\n\n---"
    const { container } = render(<RenderedDocument label="Goal" source={source} />)
    expect(container.querySelector("ul ul em")).toHaveTextContent("inner")
    expect(container.querySelector("ul ul code")).toHaveTextContent("code")
    expect(screen.getByRole("separator")).toBeInTheDocument()
  })

  it("keeps a lazy continuation inside a quoted list item", () => {
    const { container } = render(<RenderedDocument label="Goal" source={"- > first\n  second"} />)
    expect(container.querySelector("li blockquote")).toHaveTextContent("first second")
  })

  it("shows inline and block HTML literally", () => {
    const source = "before <span>inside</span> after\n\n<div>\ninside\n</div>"
    render(<RenderedDocument label="Goal" source={source} />)
    expect(screen.getByRole("region")).toHaveTextContent(
      "before <span>inside</span> after <div> inside </div>",
    )
  })

  it.each([" ", "  ", "   "])("keeps a multiline footnote indented by %j", (indent) => {
    const source = `Note[^note]\n\n${indent}[^note]: First line\n${indent}    continued`
    const { container } = render(<RenderedDocument label="Goal" source={source} />)
    expect(container.querySelector("sup")).toHaveTextContent("1")
    expect(container.querySelector("[data-footnotes]")).toHaveTextContent("First line continued")
  })

  it("names task-list checkboxes", () => {
    render(<RenderedDocument label="Goal" source={"- [x] Pack\n- [ ] Lock"} />)
    expect(screen.getByRole("checkbox", { name: "Done task" })).toBeChecked()
    expect(screen.getByRole("checkbox", { name: "Open task" })).not.toBeChecked()
  })

  it("shows a quiet empty state without turning it into Markdown", () => {
    render(
      <RenderedDocument
        emptyMessage="Your preview will appear here."
        label="Live preview"
        source=""
      />,
    )

    expect(
      screen.getByText("Your preview will appear here."),
    ).toHaveClass("rendered-document__empty")
    expect(
      screen.getByRole("region", { name: "Live preview" }),
    ).not.toContainHTML("<p>Your preview will appear here.</p>")
  })

  it("exposes image alt text without loading remote media", () => {
    render(
      <RenderedDocument
        label="Live preview"
        source="![tracking pixel](https://example.com/pixel.png)"
      />,
    )

    expect(screen.queryByRole("img")).not.toBeInTheDocument()
    const placeholder = screen.getByText("[Image: tracking pixel]")
    expect(placeholder).toBeVisible()
    expect(placeholder).not.toHaveAttribute("aria-hidden")
    expect(
      screen.getByRole("region", { name: "Live preview" }),
    ).toHaveTextContent("[Image: tracking pixel]")
  })

  it.each([
    { label: "Multiline", source: "[Multiline](\n/docs\n)" },
    { label: "Safe", source: "[Safe](https://example.com/guide)" },
    {
      label: "Reference",
      source: "[Reference][guide]\n\n[guide]: https://example.com/guide",
    },
    { label: "Unsafe", source: "[Unsafe](javascript:alert(1))" },
  ])("renders Markdown links without navigable destinations", ({ label, source }) => {
    render(
      <RenderedDocument
        label="Live preview"
        source={source}
      />,
    )

    expect(screen.queryByRole("link", { name: label })).not.toBeInTheDocument()
    const renderedLabel = screen.getByText(label)
    expect(renderedLabel).toHaveClass("rendered-document__link")
    expect(renderedLabel.tagName).toBe("SPAN")
    expect(renderedLabel).not.toHaveAttribute("href")
  })

  it("keeps blockquotes visibly addressable across nested quote structures", () => {
    const { container, rerender } = render(
      <RenderedDocument
        label="Goal"
        source={"> A quoted note.\n>\n> > A nested quote.\n>\n> # Quoted heading"}
      />,
    )

    const goalQuotes = container.querySelectorAll("blockquote")
    expect(goalQuotes).toHaveLength(2)
    expect(goalQuotes[0]).toHaveClass("rendered-document__quote")
    expect(goalQuotes[1]).toHaveClass("rendered-document__quote")
    expect(
      screen.getByRole("heading", { level: 1, name: "Quoted heading" }),
    ).toBeInTheDocument()

    rerender(
      <RenderedDocument
        label="My answer"
        source={"> A quoted note.\n>\n> > A nested quote.\n>\n> # Quoted heading"}
      />,
    )

    expect(container.querySelectorAll("blockquote.rendered-document__quote"))
      .toHaveLength(2)
  })

  it("renders the Devpost extended Markdown used in Preview", () => {
    const { container } = render(
      <RenderedDocument
        label="My answer"
        source={[
          "~~Archived~~",
          "",
          "- [x] Verified",
          "",
          "| Item | Owner |",
          "| --- | --- |",
          "| Release | Nabi |",
          "",
          "A note.[^1]",
          "",
          "[^1]: Kept with the document.",
        ].join("\n")}
      />,
    )

    expect(container.querySelector("del")).toHaveTextContent("Archived")
    expect(container.querySelector('input[type="checkbox"]')).toBeChecked()
    expect(container.querySelector("table")).toHaveTextContent("Release")
    expect(container.querySelector("[data-footnotes]")).toHaveTextContent(
      "Kept with the document.",
    )
  })
})
