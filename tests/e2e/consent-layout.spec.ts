import { expect, test } from "@playwright/test"
import { useLanguage } from "./support/practice"

for (const lang of ["ko", "en"] as const) {
  test(`practice controls stay clear of consent in ${lang}`, async ({ page }) => {
    test.setTimeout(90000)
    await useLanguage(page, lang)
    const id = lang === "ko" ? "ko-heading-weekly-meeting" : "l1-heading-school-bus"
    await page.goto("./practice?doc=" + id)
    await expect(page.getByTestId("consent")).toBeVisible()
    await expect(page.getByTestId("check")).toBeVisible({ timeout: 30000 })
    await expect(page.locator(".puzzle-cell").first()).toBeVisible()
    for (const [width, height] of [[1280, 800], [390, 844], [360, 640]] as const) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => document.fonts.ready)
      const overlaps = await page.getByTestId("consent").evaluate((element) => {
        const box = element.getBoundingClientRect()
        const controls = document.querySelectorAll(".puzzle-cell, .rd-keys button, [data-testid=check], [data-testid=hint]")
        return [...controls].filter((control) => {
          const rect = control.getBoundingClientRect()
          return Math.min(box.right, rect.right) > Math.max(box.left, rect.left) &&
            Math.min(box.bottom, rect.bottom) > Math.max(box.top, rect.top)
        }).map((control) => control.getAttribute("aria-label") ?? control.className)
      })
      expect.soft(overlaps, String(width)).toEqual([])
    }
  })
}
