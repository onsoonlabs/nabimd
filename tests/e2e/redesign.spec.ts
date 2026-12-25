import AxeBuilder from "@axe-core/playwright"
import { devices, expect, test, type Page } from "@playwright/test"
import { focusedBlankSource } from "../../src/app/focusSlots"
import { MARKS, type MarkId } from "../../src/app/marks"
import { getCurriculumElements } from "../../src/content/curriculumElements"
import {
  deriveMarkdownBlankGuides,
  derivePlaintextStarter,
} from "../../src/content/plaintextStarter"
import {
  check,
  collectRuntimeErrors,
  currentProblemId,
  editorContent,
  passCurrent,
  readDraft,
  replaceDraft,
  runtime,
  targetById,
  useLanguage,
} from "./support/practice"

/** Fill mode's first draft: the goal with only these marks left blank. */
function fillStarter(target: string, marks: readonly MarkId[]): string {
  return focusedBlankSource(
    target,
    derivePlaintextStarter(target),
    marks,
    deriveMarkdownBlankGuides(target),
  ).starterText
}

/**
 * The redesigned Level 1 end to end (plan §6 G2). Each scenario is named by
 * the gate line it covers.
 */

async function expectNoCriticalAxe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze()
  const critical = results.violations.filter(
    (violation) => violation.impact === "critical",
  )
  expect(critical.map((violation) => violation.id)).toEqual([])
}

test.beforeEach(async ({ page }, testInfo) => {
  await useLanguage(page, "ko")
  // Every scenario but the consent one starts with "necessary only" chosen,
  // so the banner does not sit over the page.
  if (!testInfo.title.startsWith("⑦")) {
    await page.addInitScript(() => {
      if (window.localStorage.getItem("nabimd.consent.v1") === null) {
        window.localStorage.setItem(
          "nabimd.consent.v1",
          JSON.stringify({ v: 1, analytics: false }),
        )
      }
    })
  }
})

test("① a first visit lands on the map of twelve marks", async ({ page }) => {
  const errors = collectRuntimeErrors(page)
  await page.goto("./")
  await expect(
    page.getByRole("heading", { level: 1, name: "마크다운, 한 칸씩 맞추기" }),
  ).toBeVisible()
  const cells = page.getByTestId("mark-map").getByRole("button")
  await expect(cells).toHaveCount(12)
  await expect(page.getByTestId("start-run")).toBeEnabled()
  for (const mark of ["unordered-list", "ordered-list", "blockquote"]) {
    await expect(page.locator(`[data-mark="${mark}"]`)).toHaveAttribute(
      "data-state",
      "new",
    )
  }
  // Today's five opens on 제목, and the map says so on that one cell.
  await expect(page.getByTestId("start-here")).toHaveCount(1)
  await expect(page.locator('[data-mark="heading"]')).toContainText("여기부터 시작")
  await expectNoCriticalAxe(page)
  expect(errors).toEqual([])
})

test("② a map cell opens a document; a miss is fixed in place and passes", async ({
  page,
}) => {
  const errors = collectRuntimeErrors(page)
  await page.goto("./")
  await page.locator('[data-mark="unordered-list"]').click()
  await expect(page).toHaveURL(/\/practice\?mark=unordered-list$/)
  await expect(page.getByTestId("instruction")).toContainText("이번 기호: 목록")

  // Fill mode: the editor starts with the goal's words, list marks removed.
  const target = targetById.get(await currentProblemId(page))!
  await expect.poll(() => readDraft(page)).toBe(fillStarter(target, ["unordered-list"]))

  // The last item loses its marker and joins the item before it.
  await replaceDraft(page, target.replace(/\n- ([^\n]*)$/, "\n$1"))
  await check(page)
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
  await expect(page.getByTestId("rd-status")).toContainText(/\d+~\d+번째 줄:/)
  await expect(page.locator(".cm-flagged-line").first()).toBeVisible()
  await expectNoCriticalAxe(page)

  // Fixing the draft keeps the editor; the verdict waits for the next check.
  await replaceDraft(page, target)
  await check(page)
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  await expect(page.getByTestId("rd-mine")).toBeVisible()
  // What was written opens under the goal, so it does not push "next" off
  // the first screen.
  await expect(page.getByTestId("next")).toBeInViewport({ ratio: 1 })
  await expectNoCriticalAxe(page)
  expect(errors).toEqual([])
})

test("③ today's five end on the summary", async ({ page }) => {
  await page.goto("./")
  await page.getByTestId("start-run").click()
  for (let index = 1; index <= 5; index += 1) {
    await expect(page.getByTestId("run-progress")).toHaveText(
      `오늘의 다섯 장 ${index}/5`,
    )
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  await expect(page).toHaveURL(/\/done$/)
  await expect(page.getByTestId("done")).toContainText("다섯 장을 썼다.")
  await expect(page.getByTestId("done-facts")).toContainText("한 번에 통과한 장: 5장")
  await expect(page.getByTestId("done-facts")).toContainText("새로 해본 기호:")
  await expect(page.locator('[data-testid="done-cards"] > li')).toHaveCount(5)
  await expectNoCriticalAxe(page)

  await page.getByTestId("again").click()
  await expect(page).toHaveURL(/\/practice$/)
  await expect(page.getByTestId("run-progress")).toHaveText("오늘의 다섯 장 1/5")
})

test("④ the map survives a reload", async ({ page }) => {
  await page.goto("./practice?mark=blockquote")
  await passCurrent(page)
  await page.reload()
  await page.goto("./")
  await expect(page.locator('[data-mark="blockquote"]')).toHaveAttribute(
    "data-state",
    "tried",
  )
  await expect(page.locator('[data-mark="unordered-list"]')).toHaveAttribute(
    "data-state",
    "new",
  )
})

test("⑤ clearing progress empties the map at once", async ({ page }) => {
  await page.goto("./practice?mark=ordered-list")
  await passCurrent(page)
  await page.goto("./")
  const cell = page.locator('[data-mark="ordered-list"]')
  await expect(cell).toHaveAttribute("data-state", "tried")

  await page.getByTestId("settings").click()
  await page.getByTestId("clear-progress").click()
  await page.getByTestId("clear-progress-confirm").click()
  await expect(cell).toHaveAttribute("data-state", "new")
  await page.reload()
  await expect(cell).toHaveAttribute("data-state", "new")
})

test("⑦ no beacon request before consent, one after", async ({ page }) => {
  const beaconRequests: string[] = []
  await page.route("https://static.cloudflareinsights.com/**", async (route) => {
    beaconRequests.push(route.request().url())
    await route.fulfill({ contentType: "text/javascript", body: "" })
  })
  await page.route("https://cloudflareinsights.com/**", (route) => {
    beaconRequests.push(route.request().url())
    return route.fulfill({ status: 204, body: "" })
  })

  await page.goto("./")
  await expect(page.getByTestId("consent")).toBeVisible()
  await page.getByTestId("start-run").click()
  await page.goto("./")
  expect(beaconRequests).toEqual([])
  // Before consent the page leaves the "already loaded" marker for any
  // beacon the edge injects.
  expect(await page.evaluate(() => (window as { __cfBeacon?: unknown }).__cfBeacon)).toEqual({
    load: "single",
  })

  await page.getByTestId("consent-accept").click()
  await expect.poll(() => beaconRequests.length).toBe(1)
  expect(beaconRequests[0]).toContain("beacon.min.js")

  // A later visit with consent loads it again, once.
  beaconRequests.length = 0
  await page.reload()
  await expect.poll(() => beaconRequests.length).toBe(1)
  await expect(page.getByTestId("consent")).toHaveCount(0)
})

test("⑥ the language switch changes every word, both ways", async ({ page }) => {
  await page.goto("./practice?doc=ko-list-weekend-groceries")
  await expect(page.getByTestId("instruction")).toContainText("이번 기호")

  await page.getByTestId("lang-toggle").click()
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
  await expect(page.getByTestId("instruction")).toContainText("This time:")
  await expect(page).toHaveURL(/\?mark=unordered-list$/)
  const english = await page.locator("body").innerText()
  expect(english.replace("한국어", "")).not.toMatch(/[가-힣]/)
  expect(english).not.toMatch(/\b(?:home|mark|practice|bar|editor|verdict)\.[a-zA-Z-]+/)

  await page.goto("./")
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
  await page.getByTestId("lang-toggle").click()
  await expect(page.locator("html")).toHaveAttribute("lang", "ko")
  const korean = await page.locator("body").innerText()
  expect(korean).not.toMatch(/\b(?:home|mark|practice|bar|editor|verdict)\.[a-zA-Z-]+/)
  await expect(page.getByTestId("start-run")).toHaveText("오늘의 다섯 장 시작")
})

test("⑧ a document can be opened, written and passed with the keyboard alone", async ({
  page,
}) => {
  await page.goto("./")
  const focusedMark = () =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.mark)
  for (let step = 0; step < 32 && (await focusedMark()) !== "blockquote"; step += 1) {
    await page.keyboard.press("Tab")
  }
  expect(await focusedMark()).toBe("blockquote")
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("instruction")).toContainText("이번 기호: 인용")

  // Start from a blank page, then write the whole document by keys.
  const focusedTestId = () =>
    page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid)
  // On a desktop the editor takes focus when the document opens; Escape
  // then Shift+Tab leaves it backwards, toward the editor options.
  await expect(editorContent(page)).toBeFocused()
  await page.keyboard.press("Escape")
  for (let step = 0; step < 6 && (await focusedTestId()) !== "blank-page-toggle"; step += 1) {
    await page.keyboard.press("Shift+Tab")
  }
  expect(await focusedTestId()).toBe("blank-page-toggle")
  await page.keyboard.press("Space")
  await expect.poll(() => readDraft(page)).toBe("")
  const editorFocused = () =>
    page.evaluate(() => document.activeElement?.classList.contains("cm-content") ?? false)
  for (let step = 0; step < 5 && !(await editorFocused()); step += 1) {
    await page.keyboard.press("Tab")
  }
  await expect(editorContent(page)).toBeFocused()

  const quoteTarget = targetById.get(await currentProblemId(page))!
  const lines = quoteTarget.split("\n")
  for (const [index, line] of lines.entries()) {
    if (line) await page.keyboard.type(line)
    if (index < lines.length - 1) await page.keyboard.press("Enter")
  }
  await expect.poll(() => readDraft(page)).toBe(quoteTarget)
  await page.keyboard.press("Control+Enter")
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")

  // The same shortcut moves on after a pass, and typing carries on in the
  // next document's editor.
  await page.keyboard.press("Control+Enter")
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "idle")
  await expect(editorContent(page)).toBeFocused()
})

test("English mode opens 20 random Level 1 documents in fill mode and passes their answers", async ({
  page,
}) => {
  test.setTimeout(120_000)
  const marks = new Set<string>(MARKS)
  const levelOne = Object.values(runtime.levels)
    .flat()
    .filter((problem) => {
      const elements = getCurriculumElements(problem)
      return (
        problem.level === 1 &&
        problem.flavor === "standard" &&
        elements.length > 0 &&
        elements.every((element) => marks.has(element))
      )
    })
  // A fixed seed keeps a failure reproducible while still sampling widely.
  let seed = 20_261_104
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  const sample = [...levelOne].sort(() => random() - 0.5).slice(0, 20)
  expect(sample).toHaveLength(20)

  // The shared setup seeds Korean; this test needs English on every load.
  await page.addInitScript(() => window.localStorage.setItem("onsoon-lang", "en"))
  for (const problem of sample) {
    await test.step(problem.id, async () => {
      await page.goto(`./practice?doc=${problem.id}`)
      // The first visit waits for the English bank chunk.
      await expect(page.getByTestId("practice")).toHaveAttribute(
        "data-problem-id",
        problem.id,
        { timeout: 30_000 },
      )
      await expect
        .poll(() => readDraft(page))
        .toBe(fillStarter(problem.target, getCurriculumElements(problem) as MarkId[]))
      await replaceDraft(page, problem.target)
      await check(page)
      await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
    })
  }
})

test("axe finds no critical problem on any Korean mark's document, before and after a pass", async ({
  page,
}) => {
  test.setTimeout(120_000)
  for (const mark of MARKS) {
    await test.step(mark, async () => {
      await page.goto(`./practice?mark=${mark}`)
      await expect(page.getByTestId("rd-editor")).toBeVisible()
      await expectNoCriticalAxe(page)
      await passCurrent(page)
      await expectNoCriticalAxe(page)
    })
  }
})

test("wrapped lines keep the check and answer buttons steady on a tablet", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  await page.getByTestId("check").click()
  await page.getByTestId("check").click()
  await page.getByTestId("show-answer").click()
  await expect(page.getByTestId("rd-answer")).toBeVisible()
})

test.describe("on a touch phone", () => {
  const { viewport, userAgent, deviceScaleFactor } = devices["Pixel 7"]
  test.use({ viewport, userAgent, deviceScaleFactor, hasTouch: true, isMobile: true })

  function tapKey(page: Page, name: string) {
    return page.getByRole("group", { name: "마크다운 기호 입력" })
      .getByRole("button", { name, exact: true }).tap()
  }

  async function fillHeadings(page: Page) {
    for (const depth of [1, 2, 2]) {
      if (depth === 2) await tapKey(page, "다음 칸")
      for (let i = 0; i < depth; i++) await tapKey(page, "#")
      await tapKey(page, "공백")
    }
  }

  test("fills and corrects a document with the on-screen keys alone", async ({ page }) => {
    await page.goto("./practice?doc=ko-heading-moa-memo-readme")
    await tapKey(page, "*")
    await tapKey(page, "앞 글자 지우기")
    await fillHeadings(page)
    await expect(editorContent(page)).not.toBeFocused()
    await expect.poll(() => page.evaluate(() => {
      const slot = document.querySelector(".cm-mark-slot--active")!.getBoundingClientRect()
      const bar = document.querySelector(".rd-bar")!.getBoundingClientRect()
      return slot.bottom <= bar.top && slot.top >= 0
    })).toBe(true)
    await page.getByTestId("check").tap()
    await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  })

  for (const how of ["language", "back"] as const)
    test(`a keyboard step to the next document leaves later touches alone: ${how}`, async ({ page }) => {
      await page.goto("./practice?doc=ko-heading-moa-memo-readme")
      const practice = page.getByTestId("practice")
      await fillHeadings(page)
      await page.getByTestId("check").tap()
      await page.getByTestId("next").press("Enter")
      await expect(practice).not.toHaveAttribute("data-problem-id", "ko-heading-moa-memo-readme")
      await expect(editorContent(page)).toBeFocused()
      if (how === "language") {
        const korean = await practice.getAttribute("data-problem-id")
        await page.locator(".mobile-menu").tap()
        await page.getByTestId("lang-toggle").tap()
        await expect(practice).not.toHaveAttribute("data-problem-id", korean!)
      } else {
        await page.locator(".rd-logo").tap()
        await expect(practice).toBeHidden()
        await page.goBack()
      }
      await expect(editorContent(page)).toBeVisible()
      await page.waitForTimeout(300)
      await expect(editorContent(page)).not.toBeFocused()
    })

  test("⑨ hides Ctrl+↵ and gives the editor chips a finger's height", async ({ page }) => {
    await page.goto("./")
    await page.locator('[data-mark="bold"]').click()
    await expect(page.getByTestId("check")).toBeVisible()
    await expect(page.getByTestId("check").locator("kbd")).toBeHidden()
    for (const chip of ["blank-page-toggle", "invisibles-toggle"]) {
      const box = await page.getByTestId(chip).boundingBox()
      expect(box?.height, chip).toBeGreaterThanOrEqual(44)
    }
  })
})

test("⑦ withdrawing in another tab stops visits and keeps the practice draft", async ({ page, context }) => {
  const settings = await context.newPage()
  for (const tab of [page, settings]) {
    await tab.route("https://static.cloudflareinsights.com/**", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `(() => {
          if (window.__cfBeacon?.load === "single") return
          window.__cfBeacon = { load: "single" }
          window.visits = 0
          const push = history.pushState
          history.pushState = function (...args) {
            push.apply(this, args)
            if (window.__cfBeacon) window.visits++
          }
        })()`,
      }),
    )
  }

  await page.goto("./")
  await page.getByTestId("consent-accept").click()
  const visits = () => page.evaluate(() => (window as Window & { visits: number }).visits)
  await expect.poll(visits).toBe(0)
  await page.locator('[data-mark="unordered-list"]').click()
  await expect.poll(visits).toBe(1)
  const target = targetById.get(await currentProblemId(page))!
  const draft = target.replace(/\n- ([^\n]*)$/, "\n$1")
  await replaceDraft(page, draft)

  await settings.goto("./")
  await settings.getByTestId("open-cookies").click()
  await settings.getByTestId("consent-reject").click()
  await page.waitForFunction(() => !("__cfBeacon" in window))
  await page.evaluate(() => history.pushState(null, "", "#next"))
  expect(await visits()).toBe(1)
  expect(await readDraft(page)).toBe(draft)
})
