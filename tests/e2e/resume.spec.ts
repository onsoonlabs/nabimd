import { expect, test } from "@playwright/test"
import {
  check,
  currentProblemId,
  passCurrent,
  readDraft,
  replaceDraft,
  targetById,
  useLanguage,
} from "./support/practice"

const key = "nabimd.run.v1"

test.beforeEach(async ({ page }) => {
  test.setTimeout(90000)
  await useLanguage(page, "ko")
  await page.addInitScript(() =>
    localStorage.setItem("nabimd.consent.v1", JSON.stringify({ v: 1, analytics: false })),
  )
  await page.goto("./practice")
  await expect(page.getByTestId("run-progress")).toContainText("1/5", { timeout: 30000 })
  await passCurrent(page)
  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
})

test("reload keeps the sheet and passes without storing answers", async ({ page }) => {
  await passCurrent(page)
  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  const id = await currentProblemId(page)
  await page.reload()
  await expect(page.getByTestId("run-progress")).toContainText("3/5", { timeout: 30000 })
  expect(await currentProblemId(page)).toBe(id)
  await passCurrent(page)
  const snapshot = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key))!)
  expect(snapshot).toEqual({
    day: expect.any(String),
    lang: "ko",
    ids: expect.any(Array),
    index: 2,
    passed: [true, true, true, false, false],
  })
  expect(snapshot.ids).toHaveLength(5)
  await page.reload()
  await expect(page.getByTestId("run-progress")).toContainText("3/5", { timeout: 30000 })
  expect(await currentProblemId(page)).toBe(id)
  await page.getByTestId("next").click()
  for (const n of [4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  await expect(page.locator('[data-testid="done-cards"] > li')).toHaveCount(5)
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull()
})

test("another five starts at an unpassed first sheet after a failed deletion", async ({ page }) => {
  await page.evaluate((key) => {
    const remove = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (k) {
      if (k === key) throw new Error("blocked")
      remove.call(this, k)
    }
  }, key)
  for (const n of [2, 3, 4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  await expect(page.getByRole("alert")).toContainText("다섯 장의 진행을 저장하지 못했다.")
  await page.getByTestId("again").click()
  await expect(page.getByTestId("run-progress")).toContainText("1/5")
  await expect(page.getByTestId("check")).toBeEnabled()
  await expect(page.getByTestId("next")).toHaveCount(0)
  await expect(page.getByRole("alert")).toHaveCount(0)
})

test("returning home after a miss keeps the rewrite and four first tries", async ({ page }) => {
  await check(page)
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.getByTestId("start-run").click()
  for (const n of [2, 3, 4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  await expect(page.getByTestId("done-facts")).toContainText("한 번에 통과한 장: 4장")
  await expect(page.getByTestId("done-cards").getByRole("button", { name: / 다시 쓰기$/ })).toHaveCount(1)
})

test("returning home after a pass keeps all five answers and first tries", async ({ page }) => {
  const { ids } = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key))!)
  await passCurrent(page)
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.getByTestId("start-run").click()
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
  await page.getByTestId("next").click()
  for (const n of [3, 4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  await expect(page.getByTestId("done-cards").locator(".rd-done__source > code")).toHaveText(
    ids.map((id: string) => targetById.get(id)!),
  )
  await expect(page.getByTestId("done-facts")).toContainText("한 번에 통과한 장: 5장")
})

test("the carving form fits the completed sheet at 360px", async ({ page }) => {
  for (const n of [2, 3, 4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }

  await page.setViewportSize({ width: 360, height: 800 })
  const submit = page.getByTestId("carve-submit")
  await expect(submit).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  const sheetRight = await page.getByTestId("done").evaluate((el) => el.getBoundingClientRect().right)
  expect(await submit.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThan(sheetRight)
})

test("Forward shows the same completed five after Back and a new pass", async ({ page }) => {
  for (const n of [2, 3, 4, 5]) {
    await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
    await passCurrent(page)
    await page.getByTestId("next").click()
  }
  const sources = page.getByTestId("done-cards").locator(".rd-done__source > code")
  await expect(sources).toHaveCount(5)
  const answers = await sources.allTextContents()
  const facts = await page.getByTestId("done-facts").innerText()

  await page.goBack()
  await expect(page.getByTestId("run-progress")).toContainText("1/5")
  await passCurrent(page)
  await page.goForward()
  await expect(sources).toHaveText(answers)
  await expect(page.getByTestId("done-facts")).toHaveText(facts, { useInnerText: true })
  await expect(page.getByTestId("carve-form")).toBeVisible()

  await page.reload()
  await expect(page.getByTestId("done")).toContainText("오늘의 다섯 장을 끝내면 여기에 정리된다.")
  await expect(page.getByTestId("carve-form")).toHaveCount(0)
})

test("Back from home offers Next for the sheet just passed", async ({ page }) => {
  await passCurrent(page)
  const id = await currentProblemId(page)
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.goBack()
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
  expect(await currentProblemId(page)).toBe(id)
  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  await expect(page.getByTestId("rd-editor")).toBeVisible()
})

test("checking in a lagging tab keeps the third sheet and resumes it from home", async ({ page, context }) => {
  const other = await context.newPage()
  await other.goto("./practice")
  await expect(other.getByTestId("run-progress")).toContainText("2/5", { timeout: 30000 })
  const answer = targetById.get(await currentProblemId(page))!
  await replaceDraft(page, answer)
  await passCurrent(other)
  await other.getByTestId("next").click()
  await expect(other.getByTestId("run-progress")).toContainText("3/5")
  const ahead = await other.evaluate((k) => localStorage.getItem(k), key)
  expect(JSON.parse(ahead!)).toMatchObject({ index: 2, passed: [true, true, false, false, false] })

  expect(await readDraft(page)).toBe(answer)
  await check(page)
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(ahead)
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.getByTestId("start-run").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  expect(await currentProblemId(page)).toBe(await currentProblemId(other))
})

test("a lagging tab cannot revive a completed set", async ({ page, context }) => {
  const other = await context.newPage()
  await other.goto("./practice")
  for (const n of [2, 3, 4, 5]) {
    await expect(other.getByTestId("run-progress")).toContainText(n + "/5", { timeout: 30000 })
    await passCurrent(other)
    await other.getByTestId("next").click()
  }
  await expect(other.getByTestId("done-cards")).toBeVisible()
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull()

  await passCurrent(page)
  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull()
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.getByTestId("start-run").click()
  await expect(page.getByTestId("run-progress")).toContainText("1/5")
})

test("another tab can save progress and then clear the open set", async ({ page, context }) => {
  const id = await currentProblemId(page)
  const other = await context.newPage()
  await other.goto("./practice")
  await expect(other.getByTestId("run-progress")).toContainText("2/5", { timeout: 30000 })
  await passCurrent(other)
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
  expect(await currentProblemId(page)).toBe(id)

  await other.getByTestId("settings").click()
  await other.getByTestId("clear-progress").click()
  await other.getByTestId("clear-progress-confirm").click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull()
  await page.reload()
  await page.getByTestId("start-run").click()
  await expect(page.getByTestId("run-progress")).toContainText("1/5", { timeout: 30000 })
})

test("checking and advancing after midnight keep the open set until reload", async ({ page }) => {
  const { ids } = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key))!)
  const answer = targetById.get(ids[1])!
  await replaceDraft(page, answer)
  await page.clock.setFixedTime(await page.evaluate(() => new Date().setHours(24, 0, 1, 0)))

  await check(page)
  await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "pass")
  await expect(page.getByTestId("run-progress")).toContainText("2/5")
  expect(await currentProblemId(page)).toBe(ids[1])
  expect(await readDraft(page)).toBe(answer)

  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  expect(await currentProblemId(page)).toBe(ids[2])

  await passCurrent(page)
  await page.getByRole("link", { name: "Nabi Markdown 홈" }).click()
  await page.getByTestId("start-run").click()
  await expect(page.getByTestId("run-progress")).toContainText("3/5")
  expect(await currentProblemId(page)).toBe(ids[2])
  await page.getByTestId("next").click()
  await expect(page.getByTestId("run-progress")).toContainText("4/5")
  expect(await currentProblemId(page)).toBe(ids[3])

  await page.reload()
  await expect(page.getByTestId("run-progress")).toContainText("1/5", { timeout: 30000 })
})

for (const scenario of ["expired", "broken", "language", "clear"]) {
  test(scenario + " starts a fresh set", async ({ page }) => {
    if (scenario === "language") {
      await page.getByTestId("lang-toggle").click()
    } else if (scenario === "clear") {
      await page.getByTestId("settings").click()
      await page.getByTestId("clear-progress").click()
      await page.getByTestId("clear-progress-confirm").click()
      await expect(page).toHaveURL(/\/$/)
      expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull()
      await page.goto("./practice")
    } else {
      await page.evaluate(({ key, scenario }) => {
        const old = JSON.parse(localStorage.getItem(key)!)
        const expired = JSON.stringify({ ...old, day: "2000-01-01" })
        localStorage.setItem(key, scenario === "expired" ? expired : "{")
      }, { key, scenario })
      await page.reload()
    }
    await expect(page.getByTestId("run-progress")).toContainText("1/5", { timeout: 30000 })
  })
}

for (const width of [375, 1280]) {
  test(`rewrite a retried document and return to the summary at ${width}px`, async ({ page }) => {
    // replaceDraft needs the whole draft on screen; a phone shows one line at a time.
    const wide = { width: 1280, height: 812 }
    await page.setViewportSize(wide)
    const id = await currentProblemId(page)
    const starter = await readDraft(page)
    await check(page)
    await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
    for (const n of [2, 3, 4, 5]) {
      await expect(page.getByTestId("run-progress")).toContainText(n + "/5")
      await passCurrent(page)
      await page.getByTestId("next").click()
    }

    await page.setViewportSize({ width, height: 812 })
    const cards = page.getByTestId("done-cards")
    const rewrite = cards.getByRole("button", { name: / 다시 쓰기$/ })
    await expect(rewrite).toHaveText("다시 쓰기")
    const summary = await cards.innerText()
    const facts = await page.getByTestId("done-facts").innerText()
    const heading = cards.locator(":scope > li").nth(1).locator(".rd-panel__title")
    const title = await heading.innerText()
    await heading.evaluate((el) => { el.textContent = "긴제목".repeat(30) })
    const bounds = await rewrite.evaluate((button) => {
      const card = button.closest("li")!
      const title = card.querySelector("h3")!.getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      return {
        fits: card.scrollWidth <= card.clientWidth && title.right <= rect.left && rect.right <= innerWidth,
        height: rect.height,
      }
    })
    expect(bounds.fits).toBe(true)
    expect(bounds.height).toBeGreaterThanOrEqual(44)
    await heading.evaluate((el, text) => { el.textContent = text }, title)

    await rewrite.click()
    expect(await currentProblemId(page)).toBe(id)
    expect(await readDraft(page)).toBe(starter)
    await page.setViewportSize(wide)
    await passCurrent(page)
    await page.setViewportSize({ width, height: 812 })
    await page.goBack()
    await expect(cards).toHaveText(summary, { useInnerText: true })
    await expect(page.getByTestId("done-facts")).toHaveText(facts, { useInnerText: true })
  })
}
