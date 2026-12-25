import { test, expect, type Page } from "@playwright/test"
import { withinRuntimeBudget } from "../../src/content/runtimeBudget"
import { koreanItems } from "../../src/app/bankKo"
import { getCurriculumElements } from "../../src/content/curriculumElements"
import { derivePlaintextStarter } from "../../src/content/plaintextStarter"
import { isMark } from "../../src/app/marks"
import { MARKS } from "../../src/app/marks"
import { focusedBlankSource } from "../../src/app/focusSlots"
import { deriveMarkdownBlankGuides } from "../../src/content/plaintextStarter"
import { translator } from "../../src/i18n/text"
import { editorContent, runtime, readDraft, replaceDraft, useLanguage } from "./support/practice"

const banks = {
  ko: koreanItems(),
  en: Object.values(runtime.levels)
    .flat()
    .filter(withinRuntimeBudget)
    .flatMap((problem) => {
      const marks = getCurriculumElements(problem)
      return problem.flavor === "standard" && marks.length && marks.every(isMark)
        ? [
            {
              problem: { ...problem, starterText: derivePlaintextStarter(problem.target) },
              marks,
              mixed: marks.length > 1,
            },
          ]
        : []
    }),
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("nabimd.consent.v1", JSON.stringify({ v: 1, analytics: false })),
  )
})

async function solve(page: Page, lang: "ko" | "en") {
  const t = translator(lang)
  await page.locator(".puzzle-cell").first().waitFor({ state: "attached" })
  const id = await page.getByTestId("practice").getAttribute("data-problem-id")
  const item = banks[lang].find((i) => i.problem.id === id)!
  const { target, starterText } = item.problem
  const { guides } = focusedBlankSource(
    target,
    starterText,
    item.marks,
    deriveMarkdownBlankGuides(target),
  )
  const group = page.locator(".rd-keys")
  for (const [index, guide] of guides.entries()) {
    const keys = [...guide.expected!].map((k) => (k === " " ? t("editor.space") : k))
    if (index) keys.unshift(t("editor.nextSlot"))
    for (const key of keys) {
      const button = group.getByRole("button", { name: key, exact: true })
      if (!(await button.count())) {
        await group
          .getByRole("button", { name: t(/[1-4.]/.test(key) ? "puzzle.num" : "puzzle.sym") })
          .click()
      }
      await button.click()
    }
  }
  expect(await readDraft(page), id!).toBe(target)
  await page.getByTestId("check").click()
  await expect(page.getByTestId("next")).toBeVisible()
}

test("repairs a missing tilde fence with the highlighted key", async ({ page }) => {
  await useLanguage(page, "ko")
  const id = "ko-code-block-moa-build"
  const target = banks.ko.find((item) => item.problem.id === id)!.problem.target.replaceAll("```", "~~~")
  await page.goto("./practice?doc=" + id)
  await replaceDraft(page, target.slice(0, -3))
  const tilde = page.locator(".rd-keys").getByRole("button", { name: "~", exact: true })
  await expect(tilde).toHaveCount(0)
  await page.getByTestId("check").click()
  await expect(page.getByTestId("rd-status")).toContainText("~~~")
  for (let i = 0; i < 3; i++) {
    await expect(tilde).toHaveAttribute("data-needed", "true")
    await tilde.click()
  }
  await expect(tilde).toHaveCount(0)
  await expect.poll(() => readDraft(page)).toBe(target)
  await page.getByTestId("check").click()
  await expect(page.getByTestId("next")).toBeVisible()
})

test("keeps the English PR tilde repair on two rows without an empty keypad", async ({ page }) => {
  await useLanguage(page, "en")
  const id = "l5-pr-guard-duplicate-export-description"
  const target = banks.en.find((item) => item.problem.id === id)!.problem.target.replaceAll("```", "~~~")
  await page.goto("./practice?doc=" + id)
  const draft = target.replace(/^~~~$/m, "")
  await editorContent(page).click()
  // Fill mode drops insertText over a document this long, so paste it for real.
  await page.evaluate((text) => {
    document.execCommand("selectAll")
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", text)
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    )
  }, draft)
  await expect.poll(() => readDraft(page)).toBe(draft)
  await page.setViewportSize({ width: 390, height: 844 })
  const group = page.locator(".rd-keys")
  const keys = group.getByRole("button")
  const before = await keys.allTextContents()
  await page.getByTestId("check").click()
  const tilde = group.getByRole("button", { name: "~", exact: true })
  await expect(tilde).toHaveAttribute("data-needed", "true")
  await expect(group.getByRole("button", { name: "123" })).toHaveCount(0)
  const boxes = await keys.evaluateAll((buttons) => buttons.map((button) => {
    const { left, right } = button.getBoundingClientRect()
    // offsetTop ignores the bounce of the highlighted key.
    return { left, right, top: (button as HTMLElement).offsetTop }
  }))
  expect(new Set(boxes.map(({ top }) => top)).size).toBe(2)
  expect(boxes.every(({ left, right }) => left >= 0 && right <= 390)).toBe(true)
  for (let i = 0; i < 3; i++) await tilde.click()
  await expect.poll(() => readDraft(page)).toBe(target)
  await expect.poll(() => keys.allTextContents()).toEqual(before)
  await page.getByTestId("check").click()
  await expect(page.getByTestId("next")).toBeVisible()
})

for (const lang of ["ko", "en"] as const) {
  test(lang + " repairs a missing closing fence with three backticks", async ({ page }) => {
    await useLanguage(page, lang)
    const id = lang === "ko" ? "ko-code-block-moa-build" : "l1-code-block-book-label"
    const { target } = banks[lang].find((item) => item.problem.id === id)!.problem
    await page.goto("./practice?doc=" + id)
    const draft = target.slice(0, -3)
    await replaceDraft(page, draft)
    await page.getByTestId("check").click()
    await expect(page.getByTestId("rd-status")).toContainText(
      translator(lang)("verdict.lineOne", { line: target.split("\n").length }),
    )
    expect(await readDraft(page)).toBe(draft)
    const key = page.locator(".rd-keys").getByRole("button", { name: "`", exact: true })
    for (let i = 0; i < 3; i++) await key.click()
    await expect.poll(() => readDraft(page)).toBe(target)
    await page.getByTestId("check").click()
    await expect(page.getByTestId("next")).toBeVisible()
  })

  test(lang + " single marks and mixed documents via the keypad", async ({ page }) => {
    test.setTimeout(180000)
    await useLanguage(page, lang)
    const bank = banks[lang]
    const items = MARKS.map((mark) => bank.find((i) => !i.mixed && i.marks[0] === mark)).filter(
      (i) => !!i,
    )
    expect(items.length).toBe(lang === "ko" ? 12 : 11)
    const extra =
      lang === "ko"
        ? [
            "ko-ordered-list-day-trip",
            "ko-code-block-ai-explain-code",
            "ko-task-list-moving-prep",
            "ko-mixed-camping-groceries",
          ]
        : [
            "l1-heading-depth-dog-leash",
            "l5-pr-guard-duplicate-export-description",
            "l5-bug-duplicate-webhook-retry-report",
          ]
    for (const id of new Set([...items.map((i) => i.problem.id), ...extra]))
      await test.step(id, async () => {
        await page.goto("./practice?doc=" + id)
        await solve(page, lang)
      })
  })
}
for (const width of [390, 1366]) {
  test.describe(String(width), () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: width < 500, isMobile: width < 500 })
    test("five keypad-only documents from home to summary", async ({ page }) => {
      test.setTimeout(120000)
      await useLanguage(page, "ko")
      await page.goto("./")
      await page.getByTestId("start-run").click()
      for (let i = 0; i < 5; i++) {
        await expect(page.getByTestId("run-progress")).toContainText(i + 1 + "/5")
        await solve(page, "ko")
        if (!i) await expect(page.locator(".reward")).toBeVisible()
        await page.getByTestId("next").click()
      }
      await expect(page.getByTestId("done")).toBeVisible()
    })
  })
}

test("undo after switching from a saved blank page keeps the memo editable", async ({ page }) => {
  await useLanguage(page, "ko")
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  const toggle = page.getByTestId("blank-page-toggle")
  const rows = editorContent(page).locator(".puzzle-row")
  await expect(rows).toHaveCount(3)
  const starter = await readDraft(page)
  await toggle.click()
  await page.reload()
  await expect(toggle).toHaveAttribute("aria-pressed", "true")
  expect(await readDraft(page)).toBe("")

  await toggle.click()
  await expect(rows).toHaveCount(3)
  await editorContent(page).focus()
  await page.keyboard.press("ControlOrMeta+z")
  expect(await readDraft(page)).toBe(starter)
  await expect(rows).toHaveCount(3)
  await page.keyboard.press("#")
  await expect.poll(() => readDraft(page)).toBe("#" + starter)
})

test("repair only the missing or extra character on the installation line", async ({ page }) => {
  await useLanguage(page, "ko")
  const item = banks.ko.find((i) => i.problem.id === "ko-heading-moa-memo-readme")!
  for (const [typed, needed] of [
    ["", "#"],
    ["# ", "#"],
    ["##", "공백"],
    ["### ", "앞 글자 지우기"],
    ["##** ", "앞 글자 지우기"],
    ["##  ", ""],
  ] as const) {
    await page.goto("./practice?doc=" + item.problem.id)
    await replaceDraft(page, item.problem.target.replace("## 설치", typed + "설치"))
    const cue = page.locator(".rd-key[data-needed]")
    await expect(cue).toHaveCount(0)
    await page.getByTestId("check").click()
    if (needed) {
      await expect(cue).toHaveAccessibleName(needed)
      if (!typed) {
        await page.getByTestId("check").click()
        await expect(page.getByTestId("show-answer")).toBeVisible()
        await cue.click()
        await cue.click()
      } else if (typed === "##** ") {
        await cue.click()
        const afterFirstDelete = item.problem.target.replace("## 설치", "##* 설치")
        await expect.poll(() => readDraft(page)).toBe(afterFirstDelete)
        await expect(cue).toHaveAccessibleName(needed)
      }
      await cue.click()
      await expect.poll(() => readDraft(page)).toBe(item.problem.target)
      await page.getByTestId("check").click()
    }
    await expect(page.getByTestId("next")).toBeVisible()
    await expect(cue).toHaveCount(0)
  }
})

for (const lang of ["ko", "en"] as const) {
  for (const { problem, marks } of banks[lang]) {
    const { target, starterText, id } = problem
    const { guides } = focusedBlankSource(target, starterText, marks, deriveMarkdownBlankGuides(target))
    if (!process.env.NABI_ALL_KEYS && !guides.some(({ expected }) => /.+ .+/.test(expected!))) continue

    test(`keyboard ${lang} ${id}`, async ({ page }) => {
      await useLanguage(page, lang)
      await page.goto("/practice?doc=" + id)
      await page.locator(".puzzle-cell").first().waitFor({ state: "attached" })
      await editorContent(page).focus()
      for (const [index, guide] of guides.entries()) {
        if (index) await page.keyboard.press("Tab")
        for (const key of guide.expected!) {
          await page.keyboard.press(key === " " ? "Space" : key === "\n" ? "Enter" : key)
        }
      }
      expect(await readDraft(page)).toBe(target)
      await page.keyboard.press("Control+Enter")
      await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    })
  }
}

test("checking a deeply nested quote keeps the draft editable", async ({ page }) => {
  await useLanguage(page, "ko")
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  await page.getByTestId("blank-page-toggle").click()
  const draft = ">".repeat(3000) + " a"
  await replaceDraft(page, draft)
  await page.getByTestId("check").click()
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
  await expect(page.getByTestId("rd-mine")).toContainText("중첩이 너무 깊어 미리보기를 생략한다.")
  expect(await readDraft(page)).toBe(draft)
  await replaceDraft(page, "> 짧은 인용")
  await page.getByTestId("check").click()
  await expect(page.getByTestId("rd-mine").locator("blockquote")).toHaveText("짧은 인용")
})

test("keeps the failed slot and feedback above the keypad", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await useLanguage(page, "ko")
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  for (const key of ["#", "공백"]) {
    await page.locator(".rd-keys").getByRole("button", { name: key, exact: true }).click()
  }
  await page.getByTestId("check").click()
  await expect(page.getByTestId("rd-status")).toContainText("3번째 줄")
  await expectVisibleFeedback(page)

  await page.goto("./practice?doc=ko-mixed-stay-options")
  await page.getByTestId("check").click()
  await expect(page.getByTestId("rd-status")).not.toBeEmpty()
  await expectVisibleFeedback(page)
})

async function expectVisibleFeedback(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    const slot = rect(".cm-mark-slot--active")
    const feedback = rect(".rd-bar__status")
    const top = rect(".rd-header").bottom
    const bottom = Math.min(innerHeight, rect(".rd-bar").top)
    return slot.top >= top && slot.bottom < feedback.top && feedback.top >= top && feedback.bottom <= bottom
  })).toBe(true)
}

test("the retry message covers text that grows under it without a scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await useLanguage(page, "ko")
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  await page.getByTestId("blank-page-toggle").click()
  await replaceDraft(page, "a")
  await page.getByTestId("check").click()
  await editorContent(page).click()
  await page.keyboard.press("ControlOrMeta+Home")
  const feedback = page.locator(".puzzle-feedback")
  await expect(feedback).toHaveCSS("position", "sticky")
  expect(await feedback.evaluate((node) => node.style.backgroundColor)).toBe("")
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+Home")
  }
  await expect.poll(() => feedback.evaluate((node) => node.style.backgroundColor)).toBe("var(--card)")
})
