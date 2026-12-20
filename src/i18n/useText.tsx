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
}: {
  children: ReactNode
  initialLang?: Lang
  routeLang?: Lang
  guide?: MarkId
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
    document.title = entry?.title ?? t("meta.title")
    setMeta('meta[name="description"]', entry?.role ?? t("meta.description"))
    setMeta('meta[property="og:title"]', document.title)
    setMeta('meta[property="og:description"]', entry?.role ?? t("meta.description"))
    setMeta('meta[property="og:url"]', entry?.url(lang) ?? "https://onsoonlabs.com/nabimd/")
    setMeta('meta[property="og:locale"]', lang === "ko" ? "ko_KR" : "en_US")
    setMeta('meta[property="og:locale:alternate"]', lang === "en" ? "ko_KR" : "en_US")
    document.head
      .querySelectorAll("link[rel=canonical],link[hreflang]")
      .forEach((link) => link.remove())
    if (entry)
      for (const locale of [null, "ko", "en"] as const) {
        const link = document.createElement("link")
        link.rel = locale ? "alternate" : "canonical"
        if (locale) link.hreflang = locale
        link.href = entry.url(locale ?? lang)
        document.head.append(link)
      }
  }, [guide, lang, t])

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useText(): LanguageContextValue {
  const value = useContext(LanguageContext)
  if (!value) throw new Error("useText must be used inside LanguageProvider")
  return value
}
