import { Menu, X } from "lucide-react"
import { type ReactNode, useRef, useState } from "react"
import { navigate, routeHref, type Route } from "../app/routes"
import { useText } from "../i18n/useText"
import { focusOnMount, rememberNavigationFocus } from "./focusOnMount"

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
  const [menu, setMenu] = useState<"keyboard" | "pointer" | null>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const open = menu !== null
  function closeMenu() {
    // showModal restores the active element, so leave it on a visible trigger.
    if (open) menuButton.current?.focus()
    setMenu(null)
  }
  const base = import.meta.env.BASE_URL
  const current = route.name === "home" || route.name === "done" ? "practice" : route.name
  const routes = ["practice", "test", "guide", "convert", "collection"] as const
  return (
    <header
      className="rd-header"
      onBlur={(event) => {
        // No target means a window switch or a tap Safari does not focus.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setMenu(null)
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation()
          closeMenu()
        }
      }}
    >
      <a
        aria-label={t("header.home")}
        className="rd-logo"
        href={base}
        onFocus={() => setMenu(null)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          setMenu(null)
          rememberNavigationFocus(event.currentTarget)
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
              ref={menu === "keyboard" && name === routes[0] ? focusOnMount : undefined}
              href={routeHref(dest, base)}
              aria-current={current === name ? "page" : undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return
                e.preventDefault()
                closeMenu()
                if (route.name === "practice" && (name === "guide" || name === "collection"))
                  onPanel(name)
                else if (name !== "practice" || route.name !== "practice") {
                  rememberNavigationFocus(open ? menuButton.current : e.currentTarget)
                  navigate(dest)
                }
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
        onClick={(event) => {
          event.currentTarget.focus()
          setMenu(null)
          if (route.name === "practice") onPanel("collection")
          else {
            rememberNavigationFocus(event.currentTarget)
            navigate({ name: "collection" })
          }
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
          onClick={(event) => {
            const next = lang === "ko" ? "en" : "ko"
            setLang(next)
            if (route.name === "guide") navigate({ ...route, lang: next })
            if (route.name === "practice" && route.lang) {
              navigate({ ...route, lang: next }, { replace: true })
            }
            closeMenu()
            // Practice opens another document, so its editor takes over from here.
            rememberNavigationFocus(open ? menuButton.current : event.currentTarget)
          }}
        >
          {t("lang.toggle")}
        </button>
      </div>
      <button
        className="mobile-menu"
        ref={menuButton}
        type="button"
        aria-label={t("nav.menu")}
        aria-expanded={open}
        onClick={(event) => setMenu(open ? null : event.detail === 0 ? "keyboard" : "pointer")}
      >
        {open ? <X /> : <Menu />}
      </button>
    </header>
  )
}
