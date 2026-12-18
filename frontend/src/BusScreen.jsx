// The bus screen, shared by the office and the guide. It opens on the red /
// green list of who has arrived; the seats are a second tab, for after
// everybody is here. Data and changes go through useBus (live refresh and
// the offline outbox).
import { useEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { t } from './i18n.js'
import { useOnline } from './offline.js'
import { clock, initials, longDate } from './format.js'
import Icon from './Icon.jsx'
import { withTransition } from './nav.js'
import { RosterList, RosterTools, isHere, pick } from './Roster.jsx'
import SeatMap from './SeatMap.jsx'
import { Segmented, Sheet, Spinner, useToast } from './ui.jsx'
import { newCheck, presenceChange, useBus } from './useBus.js'

export default function BusScreen({ api, header, onDeadLink, layoutSlot, onDeleteCheck, onChooseLayout, onView }) {
  const { view, error, savedAt, waking, queue, change, load } = useBus(api, { onDeadLink, onView })
  const [mode, setMode] = useState('list')
  const [selected, setSelected] = useState(null)
  const [query, setQuery] = useState('')
  const [seatQuery, setSeatQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [moving, setMoving] = useState(null)
  const [checkId, setCheckId] = useState(null)
  const [person, setPerson] = useState(null)
  const [askCheck, setAskCheck] = useState(false)
  const toast = useToast()
  const online = useOnline()

  const passengers = useMemo(() => view?.passengers ?? [], [view])
  const bySeat = useMemo(() => {
    const map = new Map()
    for (const p of passengers) if (p.seat != null) map.set(p.seat, p)
    return map
  }, [passengers])

  if (error && !view) return <section className="screen">{header(null)}<p className="form-error">{error}</p></section>
  if (!view) return <section className="screen">{header(null)}<Spinner /></section>

  const checks = view.checks
  const check = checks.find((c) => c.id === checkId) ?? checks[0] ?? null
  const marks = check?.marks ?? {}
  const total = passengers.length
  const here = passengers.filter((p) => isHere(marks, p.id)).length
  const unseated = passengers.filter((p) => p.seat == null)
  const shownUnseated = pick(unseated, {}, seatQuery, 'all')

  // ---- who is here ----------------------------------------------------------

  function toggle(pid, isNowHere) {
    const { ops, nextView, checkId: id } = presenceChange(view, check, pid, isNowHere, api.who)
    change(ops, nextView)
    setCheckId(id)
  }

  function startCheck(label) {
    const made = newCheck(label, api.who)
    setAskCheck(false)
    withTransition(() => {
      change([{ kind: 'check', id: made.id, label }], { ...view, checks: [made, ...checks] })
      setCheckId(made.id)
      setFilter('all')
    })
  }

  // ---- seats --------------------------------------------------------------

  function placeOnSeat(pid, seatNumber) {
    const after = {
      ...view,
      passengers: passengers.map((p) => (p.id === pid ? { ...p, seat: seatNumber } : p)),
    }
    flushSync(() => setMoving(pid))
    const transition = withTransition(() => {
      change([{ kind: 'seat', pid, seat: seatNumber }], after)
      setSelected(null)
      setSeatQuery('')
    })
    const done = () => setMoving(null)
    if (transition) transition.finished.finally(done)
    else done()
    if (navigator.vibrate) navigator.vibrate(12)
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
    const status = isHere(marks, rider.id) ? ' seat-here' : ''
    return {
      className: `seat-taken${status}${rider.id === selected ? ' picked' : ''}`,
      label: t('seatOf', { n: number, name: rider.full_name }),
      mark: initials(rider.full_name),
      transitionName: rider.id === moving ? 'mover' : undefined,
      onClick: () => (selected && selected !== rider.id ? toast(t('errSeatTaken')) : setPerson(rider)),
    }
  }

  const listed = pick(passengers, marks, query, filter)

  return (
    <section className="screen bus-screen">
      {header(view)}

      <SyncStatus online={online && !savedAt} waking={waking} waiting={queue.count} sending={queue.sending} savedAt={savedAt} />

      <Segmented label={t('mode')} value={mode}
        onChange={(value) => withTransition(() => { setMode(value); setSelected(null) })}
        options={[{ value: 'list', label: t('listMode') }, { value: 'seats', label: t('seatsMode') }]} />

      {mode === 'list' ? (
        <>
          <div className="counter">
            <span className="counter-number" key={here}>{here}</span>
            <span className="eyebrow">/ {total} {t('boardedCaps')}</span>
            {check && total - here > 0 && <span className="chip chip-danger">{t('missingN', { n: total - here })}</span>}
          </div>
          <div className="progress big" aria-hidden="true">
            <span style={{ transform: `scaleX(${total ? here / total : 0})` }} />
          </div>

          <div className="check-strip">
            {checks.slice(0, 8).map((c) => (
              <button key={c.id} type="button" className={`check-pill${c.id === check?.id ? ' active' : ''}`}
                onClick={() => withTransition(() => setCheckId(c.id))}>
                <span>{c.label}</span>
                <span className="check-pill-time">{clock(c.started_at)}</span>
              </button>
            ))}
            <button type="button" className="check-pill new" onClick={() => setAskCheck(true)}>
              <Icon name="plus" size={16} /> {t('newCheck')}
            </button>
          </div>

          {onDeleteCheck && check && (
            <button type="button" className="button ghost-danger small-button check-delete"
              onClick={() => onDeleteCheck({ ...check, label: `${check.label} · ${clock(check.started_at)}` },
                () => { setCheckId(null); load() })}>
              <Icon name="trash" size={16} /> {t('deleteCheckButton', { label: `${check.label} · ${clock(check.started_at)}` })}
            </button>
          )}

          {total === 0 ? (
            <p className="empty muted">{t('noPeople')}</p>
          ) : (
            <>
              <p className="hint">{check ? t('tapToMark') : t('tapToStart')}</p>
              <RosterTools query={query} onQuery={setQuery} filter={filter} onFilter={setFilter}
                total={total} here={here} />
              {listed.length === 0 && <p className="muted roster-none">{t(filter === 'missing' && !query ? 'allHere' : 'noOneMatches')}</p>}
              <RosterList people={listed} marks={marks} who={api.who} onToggle={toggle} />
            </>
          )}

        </>
      ) : (
        <>
          <div className="counter">
            <span className="counter-number">{bySeat.size}</span>
            <span className="eyebrow">/ {total} {t('seatedCaps')}</span>
          </div>
          <div className="progress big" aria-hidden="true">
            <span style={{ transform: `scaleX(${total ? bySeat.size / total : 0})` }} />
          </div>

          {view.layout && layoutSlot?.(view)}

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
                  <div className="search-row">
                    <label htmlFor="name-search" className="sr-only">{t('searchLabel')}</label>
                    <input id="name-search" type="search" placeholder={t('searchPlaceholder')} value={seatQuery}
                      autoComplete="off" enterKeyHint="search" spellCheck={false}
                      onChange={(event) => setSeatQuery(event.target.value)} />
                    <span className="count">{shownUnseated.length === unseated.length ? unseated.length : t('nOfM', { n: shownUnseated.length, m: unseated.length })}</span>
                  </div>
                  {shownUnseated.length === 0 && <p className="muted small">{t('noMatch')}</p>}
                </>
              )}
              <div className={`name-chips${selected ? ' scroll' : ' all'}`}>
                {(selected ? unseated.filter((p) => p.id === selected) : shownUnseated).map((p) => (
                  <button key={p.id} type="button"
                    className={`name-chip${p.id === selected ? ' picked' : ''}${isHere(marks, p.id) ? ' here' : ''}`}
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
              <p className="muted">{onChooseLayout ? t('choosePlanText') : t('officeHasNoPlan')}</p>
              {onChooseLayout && (
                <button type="button" className="button primary" onClick={onChooseLayout}>
                  {t('choosePlan')}
                </button>
              )}
            </div>
          )}

          {view.layout && unseated.length === 0 && total > 0 && (
            <p className="all-seated"><Icon name="check" size={18} /> {t('allSeated')}</p>
          )}
        </>
      )}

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

      <NewCheckSheet open={askCheck} count={checks.length} onClose={() => setAskCheck(false)} onStart={startCheck} />
    </section>
  )
}

// Says plainly whether everything is saved, waiting, or being sent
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

export function NewCheckSheet({ open, count, onClose, onStart, title }) {
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setLabel(t('stopN', { n: count + 1 }))
      setError('')
    }
  }, [open, count])

  function submit(event) {
    event.preventDefault()
    const text = label.trim()
    if (!text) {
      setError(t('checkNameRequired'))
      return
    }
    onStart(text.slice(0, 80))
  }

  return (
    <Sheet open={open} onClose={onClose} title={title ?? t('newCheck')}>
      <form onSubmit={submit}>
        <p className="sheet-text muted">{t('newCheckText')}</p>
        <div className="quick-labels">
          {t('quickLabels').map((q) => (
            <button key={q} type="button" className={`chip-button${label === q ? ' active' : ''}`}
              onClick={() => { setLabel(q); setError('') }}>{q}</button>
          ))}
        </div>
        <label htmlFor="check-label" className="field-label">{t('name')}</label>
        <input id="check-label" value={label} maxLength={80} enterKeyHint="go" autoComplete="off"
          aria-invalid={Boolean(error)} aria-describedby={error ? 'check-error' : undefined}
          onChange={(event) => { setLabel(event.target.value); setError('') }} />
        <p id="check-error" className="form-error">{error}</p>
        <div className="sheet-actions">
          <button type="button" className="button" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="button primary">{t('start')}</button>
        </div>
      </form>
    </Sheet>
  )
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
        </div>
      )}
    </>
  )
}
