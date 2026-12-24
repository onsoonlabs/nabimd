import AxeBuilder from "@axe-core/playwright"
import { test, expect } from "@playwright/test"
import { passCurrent, readDraft, useLanguage } from "./support/practice"

test.beforeEach(async ({ page }) => {
  await useLanguage(page, "ko")
  await page.addInitScript(() =>
    localStorage.setItem("nabimd.consent.v1", JSON.stringify({ v: 1, analytics: false })),
  )
})

test.describe("mobile focus", () => {
  test.use({ viewport: { width: 320, height: 568 } })

  test("keyboard entry focuses the first link and leaving the header dismisses the menu", async ({ page }) => {
    await page.goto("./guide")
    const menu = page.getByRole("button", { name: "메뉴" })
    await menu.press("Enter")
    await expect(page.locator(".main-nav a:visible").first()).toBeFocused()
    await menu.press("Tab")
    await expect(page.getByRole("searchbox")).toBeFocused()
    await expect(menu).toHaveAttribute("aria-expanded", "false")
  })

  test("Escape closes settings and then the menu, one at a time", async ({ page }) => {
    await page.goto("./")
    const menu = page.getByRole("button", { name: "메뉴" })
    const settings = page.getByTestId("settings")
    await menu.press("Enter")
    await settings.press("Enter")
    await expect(page.getByTestId("clear-progress")).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(settings).toBeFocused()
    await expect(settings).toHaveAttribute("aria-expanded", "false")
    await expect(menu).toHaveAttribute("aria-expanded", "true")
    await page.keyboard.press("Escape")
    await expect(menu).toHaveAttribute("aria-expanded", "false")
    await expect(menu).toBeFocused()
  })

  test("practice dialogs return to a visible header button", async ({ page }) => {
    await page.goto("./practice")
    await page.getByTestId("rd-editor").waitFor()
    const menu = page.getByRole("button", { name: "메뉴" })
    const album = page.locator(".mobile-collection")
    for (const opener of [menu, album]) {
      await menu.press("Enter")
      if (opener === menu) await page.locator(".main-nav").getByText("기호 사전").press("Enter")
      else await album.press("Enter")
      await expect(page.locator("dialog")).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(page.locator("dialog")).toBeHidden()
      await expect(opener).toBeFocused()
    }
  })

  test("settings scrolls only at double text size and reveals both focused actions", async ({ page }) => {
    await page.goto("./")
    await page.getByRole("button", { name: "메뉴" }).press("Enter")
    await page.getByTestId("settings").press("Enter")
    await page.getByTestId("clear-progress").press("Enter")
    const panel = page.locator(".rd-settings__panel")
    const overflow = () => panel.evaluate((el) => el.scrollHeight - el.clientHeight)
    await page.evaluate(() => document.fonts.ready)
    expect(await overflow()).toBe(0)
    await page.addStyleTag({ content: "html { font-size: 200% }" })
    await expect(panel).toBeInViewport({ ratio: 1 })
    expect(await overflow()).toBeGreaterThan(0)
    const confirm = page.getByTestId("clear-progress-confirm")
    await page.keyboard.press("Tab")
    await expect(confirm).toBeFocused()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await page.keyboard.press("Tab")
    const cancel = page.getByRole("button", { name: "그대로 둔다" })
    await expect(cancel).toBeFocused()
    await expect(cancel).toBeInViewport({ ratio: 1 })
    expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  })
})

test("test results stay local, retries rotate, and the deadline beats a late submission", async ({
  page,
}) => {
  await page.clock.install()
  await page.goto("./test")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("테스트 시작").click()
  const id = await page.locator(".quiz").getAttribute("data-question")
  for (const keys of ["# ", "**", "- ", "`", "> "]) {
    for (const k of keys) await button(k === " " ? "공백" : k).click()
    await button("제출").click()
  }
  await expect(page.locator("h1")).toHaveText("5개 중 5개 맞힘")
  await page.locator("summary").click()
  await expect(page.locator("pre")).toHaveText(
    "Nabi Markdown · 5개 중 5개 맞힘\nhttps://onsoonlabs.com/nabimd/test",
  )
  await button("재도전").click()
  expect(await page.locator(".quiz").getAttribute("data-question")).not.toBe(id)
  for (let i = 0; i < 4; i++) await button("모르겠음").click()
  await page.clock.fastForward(60000)
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.locator("h1")).toHaveText("5개 중 0개 맞힘")
  await expect(page.getByText("시간 안에 못 푼 기호", { exact: false })).toHaveCount(1)
  expect(await page.evaluate(() => localStorage.getItem("nabimd.learning.v1"))).toBeNull()
  await button("틀린 기호 연습").click()
  await expect(page).toHaveURL(/practice\?mark=heading$/)
})

test("quiz questions and results are accessible and fit at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto("./test")
  await page.getByRole("button", { name: "테스트 시작" }).click()
  for (const phase of ["quiz", "score"]) {
    await page.locator("main." + phase).waitFor()
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
    expect(result.violations.map((v) => v.id), phase).toEqual([])
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      phase,
    ).toBe(0)
    if (phase === "quiz") {
      for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "모르겠음" }).click()
    }
  }
})

test("holding Enter advances only one quiz question per press", async ({ page }) => {
  await page.goto("./test")
  await page.getByRole("button", { name: "테스트 시작" }).click()
  for (const [index, target] of [
    page.getByRole("textbox"),
    page.getByRole("button", { name: "제출", exact: true }),
    page.getByRole("button", { name: "모르겠음" }),
  ].entries()) {
    await target.focus()
    await page.keyboard.down("Enter")
    await page.keyboard.down("Enter")
    await page.keyboard.up("Enter")
    await expect(page.locator("h1")).toContainText(`${index + 2}/5`)
  }
})

test("home starts with the tapped mark and dialogs preserve the cursor and draft", async ({
  page,
}) => {
  await page.goto("./")
  await page.locator(".demo").getByText("#", { exact: true }).click()
  await expect.poll(() => readDraft(page)).toMatch(/^#모아 메모/)
  for (const text of ["기호 사전", "나비 도감"]) {
    await page.locator(".main-nav").getByText(text).click()
    await expect(page.locator("dialog")).toBeVisible()
    if (text === "기호 사전") {
      await page.getByRole("searchbox").fill("헤딩")
      await page.locator(".guide-list a").click()
      await expect(page.locator("dialog pre")).toHaveText("## 설치")
    }
    await page.keyboard.press("Escape")
    await expect(page.locator("dialog")).toBeHidden()
  }
  await page.locator(".rd-keys").getByText("공백", { exact: true }).click()
  expect(await readDraft(page)).toMatch(/^# 모아 메모/)
})

test("a restored Korean guide opens Korean tasks across reload and history", async ({ page }) => {
  await page.goto("./guide/task-list")
  await page.getByTestId("lang-toggle").click()
  await expect(page).toHaveURL(/\/en\/guide\/task-list\/?$/)
  await page.goBack()
  const practice = page.getByRole("link", { name: "이 기호 연습" })
  await practice.click()
  const expectTask = async () => {
    await expect(page).toHaveURL(/\/practice\?mark=task-list$/)
    await expect(page.locator("html")).toHaveAttribute("lang", "ko")
    await expect(page.getByTestId("practice")).toHaveAttribute("data-problem-id", /^ko-task-list-/)
    expect(await page.evaluate(() => localStorage.getItem("onsoon-lang"))).toBe("en")
  }
  await expectTask()
  await page.reload()
  await expectTask()
  await page.goBack()
  await expect(practice).toBeVisible()
  await page.goForward()
  await expectTask()
})

test("converter input and guide searches never appear in requests, storage or errors", async ({
  page,
}) => {
  const secret = "nabi-test-unique-abc-9381"
  const events: string[] = []
  page.on("request", (request) => events.push(request.url() + " " + request.postData()))
  page.on("pageerror", (err) => events.push(err.message))
  await page.goto("./convert")
  await page.getByText("마크다운 → 글", { exact: true }).click()
  await page
    .locator("textarea:visible")
    .fill(
      "**" + secret + "** ![alt](https://example.org/" + secret + ")\n\n<img src=/" + secret + ">",
    )
  await expect(page.locator(".formatted strong")).toHaveText(secret)
  await expect(page.locator(".formatted img")).toHaveCount(0)
  await page.getByRole("button", { name: "지우기", exact: true }).click()
  await page.getByRole("button", { name: "되돌리기" }).click()
  await expect(page.locator(".formatted strong")).toHaveText(secret)
  await page.locator(".main-nav").getByText("기호 사전").click()
  await page.getByRole("searchbox").fill(secret)
  await page.getByRole("searchbox").fill("볼드")
  await page.locator(".guide-list a").click()
  await expect(page).toHaveURL(/guide\/bold\/?$/)
  const storage = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href]),
  )
  expect([storage, ...events].join(" ")).not.toContain(secret)
})

test("cross-tab reset clears the collection, even when returning to a passed sheet", async ({
  page,
  context,
}) => {
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  await passCurrent(page)
  await page.locator(".reward").click()
  await expect(page.locator(".album h1")).toContainText("1 / 5")
  const other = await context.newPage()
  await other.goto("./collection")
  await expect(other.locator(".album h1")).toContainText("1 / 5")
  for (const key of ["settings", "clear-progress", "clear-progress-confirm"])
    await other.getByTestId(key).click()
  await expect(page.locator(".album h1")).toContainText("0 / 5")
  await page.keyboard.press("Escape")
  await page.getByTestId("blank-page-toggle").click()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("nabimd.learning.v1")))
    .not.toContain("sprout")
  await other.close()
})

test("storage failure shows a warning and allows collecting in memory", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === "nabimd.learning.v1") throw new DOMException("quota", "QuotaExceededError")
      return original.call(this, key, value)
    }
  })
  await page.goto("./practice?doc=ko-heading-moa-memo-readme")
  await passCurrent(page)
  await expect(page.locator(".notice")).toContainText("저장할 수 없어")
  await page.locator(".reward").click()
  await expect(page.locator(".album h1")).toContainText("1 / 5")
})

test("no critical accessibility issues across the new screens", async ({ page }) => {
  test.setTimeout(60000)
  for (const path of ["", "test", "guide/link", "convert", "collection", "en/guide/task-list"]) {
    await page.goto("./" + path)
    await page.locator("main h1").waitFor()
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
    expect(
      result.violations.filter((v) => v.impact === "critical").map((v) => v.id),
      path,
    ).toEqual([])
  }
})

test("converter right-aligns numeric preview cells", async ({ page }) => {
  await page.goto("./convert")
  await page.getByRole("textbox").fill("항목\t금액\n사과\t1,200")
  const amount = page.getByRole("cell", { name: "1,200" })
  await expect(amount).toHaveCSS("text-align", "left")
  await page.getByRole("checkbox", { name: "숫자 열은 오른쪽 맞춤" }).check()
  await expect(amount).toHaveCSS("text-align", "right")
  await expect(page.getByRole("cell", { name: "사과" })).toHaveCSS("text-align", "left")
})

test("the converter keeps deeply nested Markdown and explains the limit", async ({ page }) => {
  await page.goto("./convert")
  await page.getByText("마크다운 → 글", { exact: true }).click()
  const input = page.getByRole("textbox")
  const draft = ">".repeat(3000) + " a"
  await input.fill(draft)
  const output = page.getByRole("button", { name: "결과", exact: true })
  if (await output.isVisible()) await output.click()
  await expect(page.getByRole("alert")).toHaveText("중첩이 너무 깊어 변환할 수 없다.")
  if (await output.isVisible()) await page.getByRole("button", { name: "입력", exact: true }).click()
  await expect(input).toHaveValue(draft)
})
