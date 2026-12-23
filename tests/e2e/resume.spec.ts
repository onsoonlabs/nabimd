import { expect, test } from "@playwright/test"
import { currentProblemId, passCurrent, useLanguage } from "./support/practice"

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
