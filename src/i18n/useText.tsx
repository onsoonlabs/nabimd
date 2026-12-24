import { staticPage, siteUrl } from "../app/staticPages"
import { guideEntry } from "../app/guide"
import type { MarkId } from "../app/marks"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"
import { type Lang, readBrowserLang, storeLang, type Translate, translator } from "./text"

type LanguageContextValue = {
  lang: Lang
  savedLang: Lang
  setLang: (lang: Lang) => void
  t: Translate
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

function setMeta(selector: string, content: string) {
  document.head.querySelector(selector)?.setAttribute("content", content)
}

/**
 * Owns the screen language. A change is saved to the hub-wide key and moves
 * `<html lang>`, the title and the description meta with it (plan §4.4).
 */
export function LanguageProvider({
  children,
  initialLang,
  routeLang,
  guide,
  screenPath,
}: {
  children: ReactNode
  initialLang?: Lang
  routeLang?: Lang
  guide?: MarkId
  screenPath?: string
}) {
  const [saved, setLangState] = useState<Lang>(() => initialLang ?? readBrowserLang())
  const lang = routeLang ?? saved
  const t = useMemo(() => translator(lang), [lang])

  const setLang = useCallback((next: Lang) => {
    storeLang(next)
    setLangState(next)
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
    const entry = guide && guideEntry(lang, guide)
    const path = screenPath ?? ""
    const page = staticPage(path, lang)
    document.title = entry?.title ?? page?.title ?? t("meta.title")
    setMeta('meta[name="description"]', entry?.role ?? page?.description ?? t("meta.description"))
    setMeta('meta[property="og:title"]', document.title)
    setMeta('meta[property="og:description"]', entry?.role ?? page?.description ?? t("meta.description"))
    setMeta('meta[property="og:url"]', entry?.url(lang) ?? page?.url ?? siteUrl)
    setMeta('meta[property="og:locale"]', lang === "ko" ? "ko_KR" : "en_US")
    setMeta('meta[property="og:locale:alternate"]', lang === "en" ? "ko_KR" : "en_US")
    document.head
      .querySelectorAll("link[rel=canonical],link[hreflang]")
      .forEach((link) => link.remove())
    const canonical = document.createElement("link")
    canonical.rel = "canonical"
    canonical.href = entry?.url(lang) ?? page?.url ?? siteUrl
    document.head.append(canonical)
    if (entry || path.endsWith("guide"))
      for (const locale of ["ko", "en"] as const) {
        const link = document.createElement("link")
        link.rel = "alternate"
        link.hreflang = locale
        link.href = entry ? entry.url(locale) : siteUrl + (locale === "en" ? "en/" : "") + "guide/"
        document.head.append(link)
      }
  }, [guide, screenPath, lang, t])

  const value = useMemo(() => ({ lang, savedLang: saved, setLang, t }), [lang, saved, setLang, t])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useText(): LanguageContextValue {
  const value = useContext(LanguageContext)
  if (!value) throw new Error("useText must be used inside LanguageProvider")
  return value
}
