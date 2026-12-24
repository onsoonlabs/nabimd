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
