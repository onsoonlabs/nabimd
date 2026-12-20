import { guideText } from "./guide.ts"

export const siteUrl = "https://onsoonlabs.com/nabimd/"
export const staticPaths = ["convert", "test", "guide", "en/guide"] as const

export function staticPage(path: string, lang: "ko" | "en") {
  const t = guideText(lang)
  const key = path.replace(/^en\//, "")
  if (key !== "convert" && key !== "test" && key !== "guide") return undefined
  const name = t(key === "convert" ? "nav.convert" : key === "test" ? "nav.test" : "nav.guide")
  const description = key === "convert" ? t("convert.paste") + " " + t("convert.here")
    : key === "test" ? t("quiz.intro") : t("guide.find")
  return { name, title: name + " · Nabi Markdown", description, url: siteUrl + path + "/" }
}
