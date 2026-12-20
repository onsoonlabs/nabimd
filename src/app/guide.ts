import { en } from "../i18n/en.ts"
import { ko, type TextKey } from "../i18n/ko.ts"
import { type MarkId, markNameKey } from "./marks.ts"

type Lang = "ko" | "en"

export function guideText(lang: Lang) {
  return (key: TextKey) => (lang === "ko" ? ko : en)[key]
}

export const symbols: Record<MarkId, string> = {
  heading: "#",
  bold: "**",
  italic: "*",
  "unordered-list": "-",
  "ordered-list": "1.",
  link: "[]()",
  "inline-code": "`",
  "code-block": "```",
  blockquote: ">",
  image: "![]()",
  table: "|",
  "task-list": "- [ ]",
}

export function guideEntry(lang: Lang, mark: MarkId) {
  const t = guideText(lang)
  const name = t(markNameKey(mark))
  const path = (locale: Lang) => (locale === "en" ? "en/" : "") + "guide/" + mark
  const url = (locale: Lang) => "https://onsoonlabs.com/nabimd/" + path(locale) + "/"
  const related = mark === "task-list" && lang === "en" ? "unordered-list" : mark
  return {
    name,
    path,
    url,
    related,
    title: name + "(" + symbols[mark] + ") — " + t("nav.guide") + " · Nabi Markdown",
    role: t(`role.${mark}`),
    source: t(`source.${mark}`),
    mistake: t(`mistake.${mark}`),
  }
}
