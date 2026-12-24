import { useEffect, useRef, useState } from "react"
import { navigate, type Route, useRoute } from "./app/routes"
import { useBank } from "./app/useBank"
import { useChunk } from "./app/useChunk"
import { usePracticeSession } from "./app/usePracticeSession"
import { ButterflyIcon, CollectionScreen } from "./components/CollectionScreen"
import { GuideScreen } from "./components/GuideScreen"
import { ConvertScreen } from "./components/ConvertScreen"
import { AppHeader, type Panel } from "./components/AppHeader"
import { ConsentBanner } from "./components/ConsentBanner"
import { DoneScreen } from "./components/DoneScreen"
import { SettingsMenu, SoundToggle } from "./components/HeaderTools"
import { HomeScreen } from "./components/HomeScreen"
import { LoadFailure } from "./components/LoadFailure"
import { LanguageProvider, useText } from "./i18n/useText"
import { readConsent } from "./consent/consent"
import "./styles/tokens.css"
import "./styles/app.css"
import "./styles/workbook.css"

const loadPractice = () => import("./components/PracticeScreen")
const loadTest = () => import("./components/TestScreen")

function Shell({ route }: { route: Route }) {
  const { lang, savedLang, t } = useText()
  const bank = useBank(lang, ["practice", "home", "test"].includes(route.name))
  const practice = useChunk(route.name === "practice", loadPractice)
  const test = useChunk(route.name === "test", loadTest)
  const PracticeScreen = practice.status === "ready" && practice.value.PracticeScreen
  const TestScreen = test.status === "ready" && test.value.TestScreen
  const [panel, setPanel] = useState<Panel | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => setPanel(null), [route])
  useEffect(() => {
    if (panel) dialog.current?.showModal()
  }, [panel])

  const session = usePracticeSession(route, bank, lang, savedLang)
  const { collection, earned, saveNotice } = session
  const [consent, setConsent] = useState<"initial" | HTMLButtonElement | null>(
    () => readConsent() === null ? "initial" : null,
  )

  const current = route.name === "practice" ? practice : route.name === "test" ? test : null
  const waiting = current && (
    current.status !== "ready" ||
    bank.status !== "ready" ||
    (route.name === "practice" && session.practice.view.status === "loading")
  )
  async function retry() {
    await Promise.all([
      current?.status === "failed" && current.retry(),
      bank.status === "failed" && bank.retry(),
    ])
  }

  return (
    <div className="rd">
      <AppHeader
        route={route}
        onPanel={setPanel}
        tools={
          <>
            <SoundToggle />
            <SettingsMenu onClearProgress={session.clearProgress} />
          </>
        }
      />
      {saveNotice && <p role="alert" className="notice">{t(saveNotice)}</p>}
      {collection?.ids.length && !collection.docs.length ? (
        <p className="notice">{t("book.legacy")}</p>
      ) : null}
      {panel && (
        <dialog aria-label={t(`nav.${panel}`)} ref={dialog} onClose={() => setPanel(null)}>
          <button
            className="rd-btn rd-btn--ghost dismiss"
            type="button"
            onClick={() => dialog.current?.close()}
          >
            {t("close")}
          </button>
          {panel === "guide" ? (
            <GuideScreen embedded />
          ) : (
            <CollectionScreen collection={collection} />
          )}
        </dialog>
      )}
      {route.name === "collection" ? (
        <main>
          <CollectionScreen collection={collection} />
        </main>
      ) : route.name === "guide" ? (
        <main>
          <GuideScreen mark={route.mark} />
        </main>
      ) : waiting ? (
        <main className={route.name === "practice" ? "rd-main rd-practice" : "page intro"}>
          {current.status === "failed" || bank.status === "failed" ? (
            <LoadFailure retry={retry} />
          ) : (
            <p aria-live="polite" className="rd-note">{t("practice.loading")}</p>
          )}
        </main>
      ) : route.name === "test" && TestScreen ? (
        <TestScreen key={lang} bank={bank} />
      ) : route.name === "convert" ? (
        <ConvertScreen />
      ) : route.name === "home" ? (
        <HomeScreen
          bank={bank}
          {...session.home}
          onOpenCookies={(event) => setConsent(event.currentTarget)}
        />
      ) : route.name === "practice" && PracticeScreen ? (
        <PracticeScreen
          key={session.sheet}
          {...session.practice}
          reward={
            earned?.length ? (
              <button className="reward" type="button" onClick={() => setPanel("collection")}>
                {earned.map((id) => (
                  <ButterflyIcon key={id} id={id} />
                ))}
                <span role="status">
                  {t("book.won")} · {earned.map((id) => t(`book.${id}`)).join(", ")}
                </span>
              </button>
            ) : null
          }
        />
      ) : (
        <DoneScreen {...session.done} onHome={() => navigate({ name: "home" })} />
      )}
      {consent && (
        <ConsentBanner
          opener={consent === "initial" ? undefined : consent}
          onClose={() => setConsent(null)}
        />
      )}
    </div>
  )
}

export function App() {
  const route = useRoute()
  const first = useRef(route).current
  return (
    <LanguageProvider
      screenPath={route.name === "guide" ? (route.lang === "en" ? "en/guide" : "guide") : route.name}
      initialLang={first.name === "guide" ? first.lang : undefined}
      guide={route.name === "guide" ? route.mark : undefined}
      routeLang={route.name === "guide" || route.name === "practice" ? route.lang : undefined}
    >
      <Shell route={route} />
    </LanguageProvider>
  )
}
