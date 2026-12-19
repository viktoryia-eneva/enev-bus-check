import { useCallback, useEffect, useMemo, useState } from 'react'
import { busApi, errorText, officeApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import { dateTime } from '../format.js'
import Icon from '../Icon.jsx'
import { back } from '../nav.js'
import { planName, t } from '../i18n.js'
import { Sheet, Spinner, useToast } from '../ui.jsx'
import GuideLinkSheet, { NoReturnDate } from './GuideLinkSheet.jsx'

// A coach as the office sees it. Opened from a trip with several coaches,
// or straight from the trip list when the trip has only this one (then the
// trip is passed in and "back" goes to the list).
export default function OfficeBus({ busId, trip: givenTrip, onTripChanged }) {
  const api = useMemo(() => busApi(busId), [busId])
  const [picker, setPicker] = useState(false)
  const [reload, setReload] = useState(0)
  const [trip, setTrip] = useState(givenTrip ?? null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [tripId, setTripId] = useState(null)

  useEffect(() => { if (givenTrip) setTrip(givenTrip) }, [givenTrip])
  const loadTrip = useCallback((id) => {
    officeApi.trip(id).then(setTrip).catch(() => {})
  }, [])
  // Opened on its own: the trip tells how many coaches and the guide link
  useEffect(() => { if (!givenTrip && tripId) loadTrip(tripId) }, [givenTrip, tripId, loadTrip])

  // The plan comes by itself from the coach number in the bus name; if it
  // does not, it is a plain one from the seat count, or chosen by hand
  const [hasPlan, setHasPlan] = useState(true)
  const [manual, setManual] = useState(null)
  const onView = useCallback((view) => {
    setHasPlan(Boolean(view.layout))
    setManual(view.layout && !view.layout.auto ? view.bus.seats : null)
    setTripId(view.trip.id)
  }, [])

  const bus = trip?.buses.find((b) => b.id === busId)
  const single = trip ? trip.buses.length === 1 : Boolean(givenTrip)
  const closed = trip ? Boolean(trip.finished_at) || trip.over : true
  const refreshTrip = () => (onTripChanged ? onTripChanged() : trip && loadTrip(trip.id))

  return (
    <>
      <BusScreen key={reload} api={api}
        header={(view) => (
          <BusHeader view={view} eyebrow={t('coachEyebrow')}
            onBack={() => back(single || !view ? '/' : `/trip/${view.trip.id}`)} />
        )}
        layoutSlot={(view) => (
          <button type="button" className={`layout-chip${view.layout ? '' : ' missing'}`} onClick={() => setPicker(true)}>
            <Icon name="bus" size={18} />
            <span>{view.layout ? planName(view.layout).full : t('choosePlanLong')}</span>
            <span className="layout-chip-action">{view.layout ? t('change') : ''}</span>
            <Icon name="next" size={16} />
          </button>
        )}
        extra={() => bus && !closed && (
          <>
            <button type="button" className="guide-link-row" onClick={() => setLinkOpen(true)}>
              <Icon name="link" size={18} />
              <span>{bus.guide_link_expires_at
                ? t('guideLinkUntil', { when: dateTime(bus.guide_link_expires_at) })
                : t('sendGuideLink')}</span>
              <Icon name="next" size={16} />
            </button>
            <NoReturnDate trip={trip} />
          </>
        )}
        onChooseLayout={() => setPicker(true)}
        onView={onView}
      />

      <LayoutPicker open={picker} busId={busId} changing={hasPlan} manualSeats={manual} onClose={() => setPicker(false)}
        onChosen={() => { setPicker(false); setReload((n) => n + 1) }} />

      <GuideLinkSheet bus={linkOpen ? bus : null} trip={trip} onClose={() => setLinkOpen(false)} onChanged={refreshTrip} />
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
