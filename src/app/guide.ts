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

const MORE_MARKS = [
  { id: "line-break", symbols: ["\\", "··"] },
  { id: "strikethrough", symbols: ["~~"] },
  { id: "nested-list", symbols: ["-"] },
  { id: "divider", symbols: ["---"] },
  { id: "literal", symbols: ["\\\\", "\\*", "\\#", "\\_", "\\[", "\\]"] },
] as const

export function moreGuideEntries(lang: Lang, filter = "") {
  const t = guideText(lang)
  return MORE_MARKS.filter(({ id, symbols }) =>
    [...symbols, ko[`guide.${id}`], en[`guide.${id}`], ko[`alias.${id}`], en[`alias.${id}`]]
      .some((term) => term.toLowerCase().includes(filter)),
  ).map(({ id }) => {
    const source = t(`source.${id}`)
    const examples = id === "line-break"
      ? [
          { label: t("guide.enter"), source },
          { label: t("guide.backslash"), source: source.replace("\n", "\\\n") },
          { label: t("guide.spaces"), source: source.replace("\n", "  \n") },
          { label: t("guide.paragraphs"), source: source.replace("\n", "\n\n") },
        ]
      : [{ label: undefined, source }]
    return { id, name: t(`guide.${id}`), role: t(`role.${id}`), examples }
  })
}

function particleTip(mark: "bold" | "italic") {
  const stars = symbols[mark]
  const word = `${stars}오늘${stars}은`
  const inclusive = `${stars}오늘(금)은${stars}`
  const pair = (before: string, after: string) =>
    [
      { label: "이렇게 쓰면", source: before },
      { label: "이렇게 고친다", source: after },
    ] as const
  const subject = mark === "bold" ? "굵게가" : "기울임이"
  return {
    title: "조사 앞에서 별표가 그대로 보일 때",
    explanation: `감싼 말이 괄호, 따옴표, % 같은 부호로 끝나고 바로 뒤에 조사가 붙으면 ${subject} 풀린다. 부호를 별표 밖으로 뺀다.`,
    word,
    inclusive,
    detail: `글자로 끝나면 ${word}처럼 조사를 붙여 써도 된다. 부호를 밖으로 빼면 강조 범위가 줄어 괄호 안은 강조되지 않는다. 괄호 안까지 강조하려면 ${inclusive}처럼 조사까지 함께 감싼다.`,
    pairs: [
      pair(`${stars}오늘(금)${stars}은 쉰다`, `${stars}오늘${stars}(금)은 쉰다`),
      pair(`${stars}"오늘"${stars}은`, `"${stars}오늘${stars}"은`),
    ],
  }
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
    alignment: mark === "table" ? t("guide.tableAlignment") : undefined,
    source: t(`source.${mark}`),
    particle: lang === "ko" && (mark === "bold" || mark === "italic") ? particleTip(mark) : undefined,
    mistake: t(`mistake.${mark}`),
  }
}
