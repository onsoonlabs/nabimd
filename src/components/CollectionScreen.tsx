import { useState } from "react"
import { useText } from "../i18n/useText"
import { BUTTERFLIES, type Butterfly, type Collection, streak } from "../progress/collection"

export function ButterflyIcon({ id }: { id: Butterfly }) {
  return (
    <img
      className="butterfly-icon"
      data-butterfly={id}
      src={import.meta.env.BASE_URL + "collection/" + id + ".webp"}
      alt=""
    />
  )
}

export function CollectionScreen({ collection }: { collection?: Collection }) {
  const { t } = useText()
  const { ids = [], docs = [], days = [] } = collection ?? {}
  const [chosen, setChosen] = useState<Butterfly>()
  const selected = chosen ?? ids.at(-1) ?? "sprout"
  return (
    <section className="page album">
      <h1>
        {t("nav.collection")} <small>{ids.length} / 5</small>
      </h1>
      <p>
        {t("book.stats", {
          streak: streak(days),
          days: days.length,
          docs: docs.length + (docs.length === 100 ? "+" : ""),
        })}
      </p>
      <div className="specimens">
        {BUTTERFLIES.map((id) => (
          <button
            type="button"
            key={id}
            aria-label={
              ids.includes(id) ? t(`book.${id}`) : `${t(`book.${id}`)} · ${t("book.locked")}`
            }
            aria-pressed={selected === id}
            data-locked={!ids.includes(id)}
            onClick={() => setChosen(id)}
          >
            <ButterflyIcon id={id} />
            <span>{t(`book.${id}`)}</span>
          </button>
        ))}
      </div>
      <div className="specimen" data-locked={!ids.includes(selected)} aria-live="polite">
        <ButterflyIcon id={selected} />
        <div>
          <p>{t(ids.includes(selected) ? "book.won" : "book.locked")}</p>
          <h2>{t(`book.${selected}`)}</h2>
          <p>{t(`rule.${selected}`)}</p>
        </div>
      </div>
      <p>{t("book.hint")}</p>
      <p>{t("book.local")}</p>
    </section>
  )
}
