import { Menu, X } from "lucide-react"
import { type ReactNode, useState } from "react"
import { navigate, routeHref, type Route } from "../app/routes"
import { useText } from "../i18n/useText"

export type Panel = "collection" | "guide"

export function AppHeader({
  route,
  tools,
  onPanel,
}: {
  route: Route
  tools: ReactNode
  onPanel: (name: Panel) => void
}) {
  const { lang, setLang, t } = useText()
  const [open, setOpen] = useState(false)
  const base = import.meta.env.BASE_URL
  const current = route.name === "home" || route.name === "done" ? "practice" : route.name
  const routes = ["practice", "test", "guide", "convert", "collection"] as const
  return (
    <header
      className="rd-header"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false)
      }}
    >
      <a
        aria-label={t("header.home")}
        className="rd-logo"
        href={base}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          setOpen(false)
          navigate({ name: "home" })
        }}
      >
        <img alt="" height="28" src={`${base}brand/bfly-favicon.png`} width="28" />
        <span>Nabi Markdown</span>
      </a>
      <nav className="main-nav" data-open={open}>
        {routes.map((name) => {
          const dest: Route = name === "guide" ? { name, lang } : { name }
          return (
            <a
              key={name}
              href={routeHref(dest, base)}
              aria-current={current === name ? "page" : undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return
                e.preventDefault()
                setOpen(false)
                if (route.name === "practice" && (name === "guide" || name === "collection"))
                  onPanel(name)
                else if (name !== "practice" || route.name !== "practice") navigate(dest)
              }}
            >
              {t(`nav.${name}`)}
            </a>
          )
        })}
      </nav>
      <button
        className="mobile-collection rd-link"
        type="button"
        onClick={() => {
          setOpen(false)
          if (route.name === "practice") onPanel("collection")
          else navigate({ name: "collection" })
        }}
      >
        {t("nav.collection")}
      </button>
      <div className="rd-tools" data-open={open}>
        {tools}
        <button
          aria-label={t("lang.toggleLabel")}
          className="rd-lang"
          data-testid="lang-toggle"
          lang={lang === "ko" ? "en" : "ko"}
          type="button"
          onClick={() => {
            const next = lang === "ko" ? "en" : "ko"
            setLang(next)
            if (route.name === "guide") navigate({ ...route, lang: next })
            if (route.name === "practice" && route.lang) {
              navigate({ ...route, lang: next }, { replace: true })
            }
            setOpen(false)
          }}
        >
          {t("lang.toggle")}
        </button>
      </div>
      <button
        className="mobile-menu"
        type="button"
        aria-label={t("nav.menu")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <X /> : <Menu />}
      </button>
    </header>
  )
}
