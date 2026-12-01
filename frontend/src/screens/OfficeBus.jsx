import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { busApi, errorText, officeApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import Icon from '../Icon.jsx'
import { back } from '../nav.js'
import { Sheet, Spinner, useToast } from '../ui.jsx'

export default function OfficeBus({ busId }) {
  const api = useMemo(() => busApi(busId), [busId])
  const [picker, setPicker] = useState(false)
  const [reload, setReload] = useState(0)
  const [toDelete, setToDelete] = useState(null)
  const toast = useToast()

  // A bus without a seat plan opens straight on choosing one (only once,
  // so closing the list leaves the "choose" button instead)
  const askedForPlan = useRef(false)
  const [hasPlan, setHasPlan] = useState(true)
  const onView = useCallback((view) => {
    setHasPlan(Boolean(view.layout))
    if (!view.layout && !askedForPlan.current) {
      askedForPlan.current = true
      setPicker(true)
    }
  }, [])

  async function deleteCheck() {
    const { check, done } = toDelete
    setToDelete(null)
    try {
      await officeApi.deleteCheck(check.id)
      toast(`„${check.label}“ е изтрита.`)
      done()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  return (
    <>
      <BusScreen key={reload} api={api}
        header={(view) => (
          <BusHeader view={view} eyebrow="АВТОБУС"
            onBack={() => back(view ? `/trip/${view.trip.id}` : '/')} />
        )}
        layoutSlot={(view) => (
          <button type="button" className={`layout-chip${view.layout ? '' : ' missing'}`} onClick={() => setPicker(true)}>
            <Icon name="bus" size={18} />
            <span>{view.layout ? `Схема ${view.layout.name}` : 'Избери схема на автобуса'}</span>
            <span className="layout-chip-action">{view.layout ? 'смени' : ''}</span>
            <Icon name="next" size={16} />
          </button>
        )}
        onDeleteCheck={(check, done) => setToDelete({ check, done })}
        onChooseLayout={() => setPicker(true)}
        onView={onView}
      />

      <LayoutPicker open={picker} busId={busId} changing={hasPlan} onClose={() => setPicker(false)}
        onChosen={() => { setPicker(false); setReload((n) => n + 1) }} />

      <Sheet open={Boolean(toDelete)} onClose={() => setToDelete(null)}
        title={toDelete ? `Да изтрия ли „${toDelete.check.label}“?` : ''}>
        <p className="sheet-text">Отметките в тази проверка ще се изтрият. Местата на хората остават.</p>
        <div className="sheet-actions">
          <button type="button" className="button" autoFocus onClick={() => setToDelete(null)}>Не</button>
          <button type="button" className="button danger" onClick={deleteCheck}>Изтрий</button>
        </div>
      </Sheet>
    </>
  )
}

export function LayoutPicker({ open, busId, changing, onClose, onChosen }) {
  const [layouts, setLayouts] = useState(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (!open) return
    let alive = true
    officeApi.layouts()
      .then((data) => alive && setLayouts(data))
      .catch((problem) => alive && toast(errorText(problem), 'error'))
    return () => { alive = false }
  }, [open, toast])

  async function choose(layout) {
    setBusy(true)
    try {
      const result = await officeApi.chooseLayout(busId, layout.id)
      let message = `Схема ${layout.name} е избрана.`
      if (result.unseated.length) message += ` ${result.unseated.length} души останаха без място.`
      toast(message)
      onChosen()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  return (
    <Sheet open={open} onClose={onClose} title={changing ? "Смени схемата" : "Избери схема на автобуса"}>
      <p className="sheet-text muted">
        {changing
          ? "Хората остават на номерата си. Ако новата схема няма някой номер, човекът остава без място."
          : "Кой автобус ще пътува? Можеш да го смениш по всяко време."}
      </p>
      {!layouts && <Spinner />}
      {layouts && (
        <ul className="layout-list">
          {layouts.map((layout) => (
            <li key={layout.id}>
              <button type="button" className="layout-option" disabled={busy} onClick={() => choose(layout)}>
                <MiniPlan plan={layout.plan} />
                <span className="layout-option-text">
                  <span className="layout-option-name">{layout.name.replace(/\s*\(.*\)$/, '')}</span>
                  <span className="muted">{layout.seat_count} места</span>
                </span>
                <Icon name="next" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}

function MiniPlan({ plan }) {
  return (
    <span className="mini-plan" style={{ '--cols': plan.rows[0]?.length || 5 }} aria-hidden="true">
      {plan.rows.flat().map((cell, index) => (
        <span key={index} className={typeof cell === 'number' ? 'dot' : cell === 'door' ? 'dot door' : 'dot none'} />
      ))}
    </span>
  )
}
