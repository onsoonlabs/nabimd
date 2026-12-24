import { expect, test } from "@playwright/test"
import { useLanguage } from "./support/practice"

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test(`retry preview keeps the controls in place at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await useLanguage(page, "ko")
    await page.addInitScript(() =>
      localStorage.setItem("nabimd.consent.v1", JSON.stringify({ v: 1, analytics: false })),
    )
    await page.goto("./practice?doc=ko-heading-moa-memo-readme")
    const check = page.getByTestId("check")
    const editor = page.getByTestId("rd-editor")
    const preview = page.getByTestId("rd-mine")
    await expect(check).toBeInViewport({ ratio: 1 })
    await page.evaluate(() => document.fonts.ready)
    const layout = () => page.evaluate(() => ({
      x: window.scrollX,
      y: window.scrollY,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
    const before = await check.boundingBox()
    const editorBefore = await editor.boundingBox()
    const scroll = await layout()
    expect(scroll.overflow).toBe(0)
    await check.click()
    await expect(page.getByTestId("rd-bar")).toHaveAttribute("data-tone", "retry")
    await expect(preview).toBeVisible()
    await expect.poll(() => check.boundingBox()).toEqual(before)
    expect(await editor.boundingBox()).toMatchObject({ x: editorBefore!.x, y: editorBefore!.y })
    expect(await layout()).toEqual(scroll)

    const expand = page.getByRole("button", { name: "전체 문서", exact: true })
    const hint = preview.getByText(/전체 문서/)
    if (viewport.width === 375) {
      await expect(hint).toBeVisible()
      await expand.click()
      await expect(hint).toBeHidden()
    } else {
      await expect(hint).toBeHidden()
    }
  })
}
