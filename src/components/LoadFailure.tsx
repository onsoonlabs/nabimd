import { useText } from "../i18n/useText"

export function LoadFailure({ retry }: { retry: () => Promise<void> }) {
  const { t } = useText()
  async function tryAgain() {
    const address = window.location.href
    try {
      await retry()
    } catch {
      // A browser can remember a failed module URL (including shared imports).
      // A new document clears that cache and picks up a new deployment's URLs.
      if (window.location.href === address) window.location.reload()
    }
  }

  return (
    <>
      <p className="rd-note" role="alert">{t("home.loadFailed")}</p>
      <div className="error-screen__actions">
        <button className="rd-btn rd-btn--primary" type="button" onClick={tryAgain}>
          {t("error.retry")}
        </button>
        <button className="rd-btn rd-btn--ghost" type="button" onClick={() => window.location.reload()}>
          {t("error.reload")}
        </button>
      </div>
    </>
  )
}
