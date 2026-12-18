import { useCallback, useEffect, useMemo, useState } from 'react'
import { busApi, errorText, officeApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import Icon from '../Icon.jsx'
import { back } from '../nav.js'
import { planName, t } from '../i18n.js'
import { Sheet, Spinner, useToast } from '../ui.jsx'

export default function OfficeBus({ busId }) {
  const api = useMemo(() => busApi(busId), [busId])
  const [picker, setPicker] = useState(false)
  const [reload, setReload] = useState(0)
  const [toDelete, setToDelete] = useState(null)
  const toast = useToast()

  // The plan comes by itself from the coach number in the bus name; if it
  // does not, it is chosen in the "Seats" tab when it is needed
  const [hasPlan, setHasPlan] = useState(true)
  const [manual, setManual] = useState(null)
  const onView = useCallback((view) => {
    setHasPlan(Boolean(view.layout))
    setManual(view.layout && !view.layout.auto ? view.bus.seats : null)
  }, [])

  async function deleteCheck() {
    const { check, done } = toDelete
    setToDelete(null)
    try {
      await officeApi.deleteCheck(check.id)
      toast(t('checkDeleted', { label: check.label }))
      done()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  return (
    <>
      <BusScreen key={reload} api={api}
        header={(view) => (
          <BusHeader view={view} eyebrow={t('coachEyebrow')}
            onBack={() => back(view ? `/trip/${view.trip.id}` : '/')} />
        )}
        layoutSlot={(view) => (
          <button type="button" className={`layout-chip${view.layout ? '' : ' missing'}`} onClick={() => setPicker(true)}>
            <Icon name="bus" size={18} />
            <span>{view.layout ? planName(view.layout).full : t('choosePlanLong')}</span>
            <span className="layout-chip-action">{view.layout ? t('change') : ''}</span>
            <Icon name="next" size={16} />
          </button>
        )}
        onDeleteCheck={(check, done) => setToDelete({ check, done })}
        onChooseLayout={() => setPicker(true)}
        onView={onView}
      />

      <LayoutPicker open={picker} busId={busId} changing={hasPlan} manualSeats={manual} onClose={() => setPicker(false)}
        onChosen={() => { setPicker(false); setReload((n) => n + 1) }} />

      <Sheet open={Boolean(toDelete)} onClose={() => setToDelete(null)}
        title={toDelete ? t('deleteQuestion', { label: toDelete.check.label }) : ''}>
        <p className="sheet-text">{t('deleteCheckText')}</p>
        <div className="sheet-actions">
          <button type="button" className="button" autoFocus onClick={() => setToDelete(null)}>{t('no')}</button>
          <button type="button" className="button danger" onClick={deleteCheck}>{t('delete')}</button>
        </div>
      </Sheet>
    </>
  )
}

export function LayoutPicker({ open, busId, changing, manualSeats, onClose, onChosen }) {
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
      let message = t('planChosen', { name: planName(layout).plate })
      if (result.unseated.length) message += t('leftUnseated', { n: result.unseated.length })
      toast(message)
      onChosen()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  // Undo a plan picked by hand: the plan from the coach number, or from the
  // seat count in the Management System, applies again
  async function backToAuto() {
    setBusy(true)
    try {
      const result = await officeApi.forgetLayout(busId)
      let message = t('autoPlanBack')
      if (result.unseated.length) message += t('leftUnseated', { n: result.unseated.length })
      toast(message)
      onChosen()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  return (
    <Sheet open={open} onClose={onClose} title={t(changing ? 'changePlan' : 'choosePlanLong')}>
      <p className="sheet-text muted">
        {changing
          ? t('changePlanText')
          : t('firstPlanText')}
      </p>
      {!layouts && <Spinner />}
      {layouts && (
        <ul className="layout-list">
          {manualSeats != null && (
            <li>
              <button type="button" className="layout-option auto" disabled={busy} onClick={backToAuto}>
                <span className="layout-option-icon" aria-hidden="true"><Icon name="bus" size={20} /></span>
                <span className="layout-option-text">
                  <span className="layout-option-name">{t('autoPlan')}</span>
                  <span className="muted">{t('autoPlanText', { n: manualSeats })}</span>
                </span>
                <Icon name="next" size={18} />
              </button>
            </li>
          )}
          {layouts.map((layout) => (
            <li key={layout.id}>
              <button type="button" className="layout-option" disabled={busy} onClick={() => choose(layout)}>
                <MiniPlan plan={layout.plan} />
                <span className="layout-option-text">
                  <span className="layout-option-name">{planName(layout).plate}</span>
                  <span className="muted">{t('seatCount', { n: layout.seat_count })}</span>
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
