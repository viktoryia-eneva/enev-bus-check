// The bus screen, shared by the office and the guide. Two steps only:
//   1. Seating  - before the trip, put everybody on a seat of the coach
//   2. Boarding - at the meeting point, tap a seat when the person gets on
//                 (red -> green); the missing ones are listed with a phone
// The guide sees boarding only. Data and changes go through useBus (live
// refresh and the offline outbox).
import { useEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { t } from './i18n.js'
import { useOnline } from './offline.js'
import { clock, initials, longDate } from './format.js'
import Icon from './Icon.jsx'
import { withTransition } from './nav.js'
import { autoSeat } from './autoSeat.js'
import { MissingList, RosterList, isHere, pick } from './Roster.jsx'
import PrintPlan from './PrintPlan.jsx'
import SeatMap from './SeatMap.jsx'
import { Segmented, Sheet, Spinner, useToast } from './ui.jsx'
import { newCheck, presenceChange, useBus } from './useBus.js'

export default function BusScreen({ api, header, onDeadLink, layoutSlot, onChooseLayout, onView, boardingOnly, extra }) {
  const { view, error, savedAt, waking, queue, change, current } = useBus(api, { onDeadLink, onView })
  const [step, setStep] = useState(boardingOnly ? 'board' : null)
  const toast = useToast()
  const online = useOnline()

  // Open on boarding once everybody has a seat (or boarding has begun)
  useEffect(() => {
    if (!view || step) return
    const begun = Object.keys(view.checks[0]?.marks ?? {}).length > 0
    const allSeated = view.passengers.every((p) => p.seat != null)
    setStep(begun || (allSeated && view.passengers.length > 0) ? 'board' : 'seat')
  }, [view, step])

  if (error && !view) return <section className="screen">{header(null)}<p className="form-error">{error}</p></section>
  if (!view || !step) return <section className="screen">{header(null)}<Spinner /></section>

  return (
    <section className="screen bus-screen">
      {header(view)}
      <SyncStatus online={online && !savedAt} waking={waking} waiting={queue.count} sending={queue.sending} savedAt={savedAt} />
      {extra?.(view)}

      {!boardingOnly && (
        <Segmented label={t('steps')} value={step}
          onChange={(value) => withTransition(() => setStep(value), value === 'board' ? 'forward' : 'backward')}
          options={[{ value: 'seat', label: t('stepSeat') }, { value: 'board', label: t('stepBoard') }]} />
      )}

      {step === 'seat'
        ? <Seating view={view} change={change} toast={toast} layoutSlot={layoutSlot}
            onChooseLayout={onChooseLayout} onDone={() => withTransition(() => setStep('board'), 'forward')} />
        : <Boarding view={view} current={current} change={change} who={api.who} />}
    </section>
  )
}

// ---- 1. seating -------------------------------------------------------------

function Seating({ view, change, toast, layoutSlot, onChooseLayout, onDone }) {
  const [selected, setSelected] = useState(null)
  const [query, setQuery] = useState('')
  const [moving, setMoving] = useState(null)
  const [person, setPerson] = useState(null)
  const [askAuto, setAskAuto] = useState(false)

  const passengers = view.passengers
  const bySeat = useMemo(() => {
    const map = new Map()
    for (const p of passengers) if (p.seat != null) map.set(p.seat, p)
    return map
  }, [passengers])
  const total = passengers.length
  const unseated = passengers.filter((p) => p.seat == null)
  const shown = pick(unseated, {}, query, 'all')

  function placeOnSeat(pid, seatNumber) {
    const after = {
      ...view,
      passengers: passengers.map((p) => (p.id === pid ? { ...p, seat: seatNumber } : p)),
    }
    flushSync(() => setMoving(pid))
    const transition = withTransition(() => {
      change([{ kind: 'seat', pid, seat: seatNumber }], after)
      setSelected(null)
      setQuery('')
    })
    const done = () => setMoving(null)
    if (transition) transition.finished.finally(done)
    else done()
    if (navigator.vibrate) navigator.vibrate(12)
  }

  // Everybody without a seat at once; bookings sit together
  function seatEveryone() {
    setAskAuto(false)
    const placed = autoSeat(passengers, view.layout.plan)
    if (placed.length === 0) return
    const seatOf = new Map(placed.map((x) => [x.pid, x.seat]))
    withTransition(() => change(
      placed.map((x) => ({ kind: 'seat', pid: x.pid, seat: x.seat })),
      { ...view, passengers: passengers.map((p) => (seatOf.has(p.id) ? { ...p, seat: seatOf.get(p.id) } : p)) },
    ))
    const left = unseated.length - placed.length
    toast(t('autoSeated', { n: placed.length }) + (left > 0 ? t('autoNoRoom', { n: left }) : ''))
  }

  function removeFromSeat(pid) {
    setPerson(null)
    withTransition(() => change([{ kind: 'seat', pid, seat: null }], {
      ...view,
      passengers: passengers.map((p) => (p.id === pid ? { ...p, seat: null } : p)),
    }))
  }

  function seatLook(number) {
    const rider = bySeat.get(number)
    if (!rider) {
      return {
        className: selected ? 'seat-free target' : 'seat-free',
        label: selected ? t('freeSeatHere', { n: number }) : t('freeSeat', { n: number }),
        onClick: () => (selected ? placeOnSeat(selected, number) : toast(t('pickFirst'))),
      }
    }
    return {
      className: `seat-taken${rider.id === selected ? ' picked' : ''}`,
      label: t('seatOf', { n: number, name: rider.full_name }),
      mark: initials(rider.full_name),
      transitionName: rider.id === moving ? 'mover' : undefined,
      onClick: () => (selected && selected !== rider.id ? toast(t('errSeatTaken')) : setPerson(rider)),
    }
  }

  return (
    <>
      <div className="counter">
        <span className="counter-number">{bySeat.size}</span>
        <span className="eyebrow">/ {total} {t('seatedCaps')}</span>
      </div>
      <div className="progress big" aria-hidden="true">
        <span style={{ transform: `scaleX(${total ? bySeat.size / total : 0})` }} />
      </div>

      {view.layout && layoutSlot?.(view)}
      {view.layout && bySeat.size > 0 && (
        <>
          <button type="button" className="button small-button print-button" onClick={() => window.print()}>
            <Icon name="print" size={16} /> {t('printPlan')}
          </button>
          <PrintPlan view={view} />
        </>
      )}

      {total === 0 && <p className="empty muted">{t('noPeople')}</p>}

      {view.layout && total > 0 && unseated.length === 0 && !selected && (
        <div className="done-banner">
          <p><Icon name="check" size={20} /> {t('allSeated')}</p>
          <button type="button" className="button primary" onClick={onDone}>
            {t('toBoarding')} <Icon name="next" size={18} />
          </button>
        </div>
      )}

      {view.layout && (unseated.length > 0 || selected) && (
        <section className={`unseated-bar${selected ? ' compact' : ''}`} aria-label={t('unseated')}>
          {selected ? (
            <div className="picked-row">
              <p className="unseated-title">
                {t('tapSeatFor')} <strong>{passengers.find((p) => p.id === selected)?.full_name}</strong>
              </p>
              <button type="button" className="button small-button cancel" onClick={() => setSelected(null)}>{t('cancel')}</button>
            </div>
          ) : (
            <>
              <button type="button" className="button wide auto-seat" onClick={() => setAskAuto(true)}>
                <Icon name="swap" size={18} /> {t('autoSeat')}
              </button>
              <p className="hint">{t('seatHint')}</p>
              <div className="search-row">
                <label htmlFor="name-search" className="sr-only">{t('searchLabel')}</label>
                <input id="name-search" type="search" placeholder={t('searchPlaceholder')} value={query}
                  autoComplete="off" enterKeyHint="search" spellCheck={false}
                  onChange={(event) => setQuery(event.target.value)} />
                <span className="count">{shown.length === unseated.length ? unseated.length : t('nOfM', { n: shown.length, m: unseated.length })}</span>
              </div>
              {shown.length === 0 && <p className="muted small">{t('noMatch')}</p>}
            </>
          )}
          <div className={`name-chips${selected ? ' scroll' : ' all'}`}>
            {(selected ? unseated.filter((p) => p.id === selected) : shown).map((p) => (
              <button key={p.id} type="button"
                className={`name-chip${p.id === selected ? ' picked' : ''}`}
                style={{ viewTransitionName: p.id === moving ? 'mover' : undefined }}
                aria-pressed={p.id === selected}
                onClick={() => withTransition(() => setSelected(p.id === selected ? null : p.id))}>
                <span className="avatar">{initials(p.full_name)}</span>
                {p.full_name}
              </button>
            ))}
          </div>
        </section>
      )}

      {view.layout ? (
        <SeatMap plan={view.layout.plan} seat={seatLook} />
      ) : (
        <div className="empty choose-plan">
          <Icon name="bus" size={34} />
          <p className="empty-title">{t('whichCoach')}</p>
          <p className="muted">{t('choosePlanText')}</p>
          {onChooseLayout && (
            <button type="button" className="button primary" onClick={onChooseLayout}>{t('choosePlan')}</button>
          )}
        </div>
      )}

      <Sheet open={askAuto} onClose={() => setAskAuto(false)} title={t('autoSeatQuestion', { n: unseated.length })}>
        <p className="sheet-text">{t('autoSeatText')}</p>
        <div className="sheet-actions">
          <button type="button" className="button" autoFocus onClick={() => setAskAuto(false)}>{t('no')}</button>
          <button type="button" className="button primary" onClick={seatEveryone}>{t('autoSeatYes')}</button>
        </div>
      </Sheet>

      <Sheet open={Boolean(person)} onClose={() => setPerson(null)} title={person?.full_name ?? ''}>
        {person && (
          <>
            <p className="sheet-text">{t('seatN', { n: person.seat })}</p>
            <a className="button wide phone" href={`tel:${person.phone.replace(/\s/g, '')}`}>
              <Icon name="phone" /> {person.phone}
            </a>
            <p className="muted small">{t('bookingPhone')}</p>
            <div className="sheet-actions">
              <button type="button" className="button" onClick={() => removeFromSeat(person.id)}>{t('removeFromSeat')}</button>
              <button type="button" className="button primary"
                onClick={() => { setSelected(person.id); setPerson(null) }}>
                <Icon name="swap" /> {t('move')}
              </button>
            </div>
          </>
        )}
      </Sheet>
    </>
  )
}

// ---- 2. boarding ------------------------------------------------------------

function Boarding({ view, current, change, who }) {
  const [askRestart, setAskRestart] = useState(false)
  const passengers = view.passengers
  const check = view.checks[0] ?? null
  const marks = check?.marks ?? {}
  const total = passengers.length
  const here = passengers.filter((p) => isHere(marks, p.id)).length
  const missing = passengers.filter((p) => !isHere(marks, p.id))
  const bySeat = new Map(passengers.filter((p) => p.seat != null).map((p) => [p.seat, p]))

  // The first tap starts the boarding (a check) by itself
  function toggle(pid, nowHere) {
    const fresh = current() ?? view
    const latestCheck = fresh.checks[0] ?? null
    const want = nowHere ?? !isHere(latestCheck?.marks ?? {}, pid)
    const { ops, nextView } = presenceChange(fresh, latestCheck, pid, want, who)
    change(ops, nextView)
  }

  function restart() {
    const fresh = current() ?? view
    const made = newCheck(t('boardingLabel'), who)
    setAskRestart(false)
    withTransition(() => change([{ kind: 'check', id: made.id, label: made.label }], { ...fresh, checks: [made, ...fresh.checks] }))
  }

  function seatLook(number) {
    const rider = bySeat.get(number)
    if (!rider) return { className: 'seat-free dim', label: t('freeSeat', { n: number }) }
    const mark = marks[rider.id]
    const on = mark?.status === 'present'
    const byOther = mark && mark.marked_by !== who ? ' by-other' : ''
    return {
      className: `${on ? 'seat-on' : 'seat-off'}${byOther}`,
      label: t(on ? 'seatOnBoard' : 'seatNotOnBoard', { n: number, name: rider.full_name }),
      mark: initials(rider.full_name),
      onClick: () => toggle(rider.id),
    }
  }

  return (
    <>
      <div className="counter">
        <span className="counter-number" key={here}>{here}</span>
        <span className="eyebrow">/ {total} {t('boardedCaps')}</span>
      </div>
      <div className="progress big ok" aria-hidden="true">
        <span style={{ transform: `scaleX(${total ? here / total : 0})` }} />
      </div>

      {total === 0 && <p className="empty muted">{t('noPeople')}</p>}
      {total > 0 && here === total && (
        <div className="done-banner ok"><p><Icon name="check" size={20} /> {t('allBoarded')}</p></div>
      )}
      {total > 0 && here < total && (
        <p className="hint">{t(view.layout ? 'boardHint' : 'boardHintList')}</p>
      )}

      {view.layout && total > 0 && <SeatMap plan={view.layout.plan} seat={seatLook} />}

      {missing.length > 0 && (
        <section className="missing" aria-label={t('missingTitle', { n: missing.length })}>
          <h2 className="missing-title">{t('missingTitle', { n: missing.length })}</h2>
          <MissingList people={missing} onBoard={(ids) => ids.forEach((id) => toggle(id, true))} />
        </section>
      )}

      {!view.layout && here > 0 && (
        <section className="missing" aria-label={t('boardedTitle', { n: here })}>
          <h2 className="missing-title ok">{t('boardedTitle', { n: here })}</h2>
          <RosterList people={passengers.filter((p) => isHere(marks, p.id))} marks={marks} who={who} onToggle={toggle} />
        </section>
      )}

      {check && Object.keys(marks).length > 0 && (
        <button type="button" className="button ghost-danger small-button restart" onClick={() => setAskRestart(true)}>
          <Icon name="swap" size={16} /> {t('startOver')}
        </button>
      )}

      <Sheet open={askRestart} onClose={() => setAskRestart(false)} title={t('startOverQuestion')}>
        <p className="sheet-text">{t('startOverText')}</p>
        <div className="sheet-actions">
          <button type="button" className="button" autoFocus onClick={() => setAskRestart(false)}>{t('no')}</button>
          <button type="button" className="button primary" onClick={restart}>{t('startOverYes')}</button>
        </div>
      </Sheet>
    </>
  )
}

// Says plainly whether everything is saved, waiting, being sent, or the
// sleeping server is waking up
export function SyncStatus({ online, waking, waiting = 0, sending, savedAt }) {
  const changes = t('changes', { n: waiting })
  if (waking) {
    return (
      <p className="sync sending" role="status">
        <span className="sync-dot" aria-hidden="true" />
        {t('waking')}…
        {savedAt && <span className="sync-note">{t('dataFrom', { time: clock(savedAt) })}</span>}
      </p>
    )
  }
  if (!online) {
    return (
      <p className="sync offline" role="status">
        <span className="sync-dot" aria-hidden="true" />
        {t('offline')}{waiting > 0 ? t('waiting', { changes }) : ''}
        {savedAt && <span className="sync-note">{t('dataFrom', { time: clock(savedAt) })}</span>}
      </p>
    )
  }
  if (waiting > 0 || sending) {
    return (
      <p className="sync sending" role="status">
        <span className="sync-dot" aria-hidden="true" />
        {t('sending')}{waiting > 0 ? ` · ${changes}` : ''}…
      </p>
    )
  }
  return null
}

export function BusHeader({ view, onBack, eyebrow }) {
  return (
    <>
      <header className="topbar">
        {onBack
          ? <button type="button" className="icon-button" onClick={onBack} aria-label={t('back')}><Icon name="back" /></button>
          : <span className="icon-button-space" />}
        <p className="eyebrow">{eyebrow}</p>
        <span className="icon-button-space" />
      </header>
      {view && (
        <div className="bus-hero">
          <h1 className="display">{view.trip.destination}</h1>
          <p className="muted">
            {view.bus.name} · {longDate(view.trip.departure_date)}
            {view.trip.departure_time && ` · ${view.trip.departure_time}`}
          </p>
          {view.trip.meeting_point && <p className="muted small">{t('meetingPoint', { place: view.trip.meeting_point })}</p>}
        </div>
      )}
    </>
  )
}
