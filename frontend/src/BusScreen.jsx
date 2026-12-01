// The bus screen, shared by the office and the guide: the seat map, putting
// people on seats, and the checks at every stop. It refreshes every few
// seconds, so the office sees the guide's marks live and the other way round.
// Every change goes through the outbox (offline.js), so it also works with
// no signal and is sent when the phone is online again.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { errorText } from './api.js'
import { t } from './i18n.js'
import { outbox, useOnline, useOutbox, withPending } from './offline.js'
import { clock, initials, longDate } from './format.js'
import Icon from './Icon.jsx'
import { withTransition } from './nav.js'
import SeatMap from './SeatMap.jsx'
import { Segmented, Sheet, Spinner, useToast } from './ui.jsx'

const REFRESH_MS = 4000
const NEXT_STATUS = { undefined: 'present', present: 'absent', absent: 'present' }

export default function BusScreen({ api, header, onDeadLink, layoutSlot, onDeleteCheck, onChooseLayout, onView }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState(null)
  const [selected, setSelected] = useState(null)
  const [query, setQuery] = useState('')
  const [moving, setMoving] = useState(null)
  const [checkId, setCheckId] = useState(null)
  const [person, setPerson] = useState(null)
  const [newCheck, setNewCheck] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const toast = useToast()
  const box = useMemo(() => outbox(api.key), [api.key])
  const queue = useOutbox(box)
  const online = useOnline()
  const busy = useRef(false)

  const load = useCallback(async () => {
    try {
      const data = await api.load()
      setView(withPending(data, box.ops, data.bus.id))
      setSavedAt(data.savedAt ?? null)
      onView?.(data)
      setError('')
    } catch (problem) {
      if (problem.status === 401 && onDeadLink) onDeadLink()
      else setError(errorText(problem))
    }
  }, [api, box, onDeadLink, onView])

  // Send what is waiting, then show the server's view of it
  const sync = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      await box.flush(api.send, (op, problem) => toast(refusedText(op, problem), 'error'))
      await load()
    } finally {
      busy.current = false
    }
  }, [api, box, load, toast])

  useEffect(() => {
    sync()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') sync()
    }, REFRESH_MS)
    window.addEventListener('online', sync)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', sync)
    }
  }, [sync])

  // The screen shows a change at once; the outbox sends it
  function change(op, nextView) {
    setView(nextView)
    box.add({ ...op, who: api.who, busId: view.bus.id })
    sync()
  }

  const passengers = useMemo(() => view?.passengers ?? [], [view])
  const bySeat = useMemo(() => {
    const map = new Map()
    for (const p of passengers) if (p.seat != null) map.set(p.seat, p)
    return map
  }, [passengers])
  const checks = view?.checks ?? []
  const check = checks.find((c) => c.id === checkId) ?? checks[0] ?? null

  const currentMode = mode ?? (checks.length && bySeat.size ? 'check' : 'seats')

  if (error && !view) return <section className="screen">{header(null)}<p className="form-error">{error}</p></section>
  if (!view) return <section className="screen">{header(null)}<Spinner /></section>

  const unseated = passengers.filter((p) => p.seat == null)
  // "анг" finds "Васил Ангелов", wherever it is in the name
  const needle = query.trim().toLocaleLowerCase('bg')
  const shown = needle
    ? unseated.filter((p) => p.full_name.toLocaleLowerCase('bg').includes(needle))
    : unseated
  const marks = check?.marks ?? {}
  const present = passengers.filter((p) => marks[p.id]?.status === 'present').length
  const total = passengers.length

  // ---- seats --------------------------------------------------------------

  function placeOnSeat(pid, seatNumber) {
    const after = {
      ...view,
      passengers: passengers.map((p) => (p.id === pid ? { ...p, seat: seatNumber } : p)),
    }
    flushSync(() => setMoving(pid))
    const transition = withTransition(() => {
      change({ kind: 'seat', pid, seat: seatNumber }, after)
      setSelected(null)
      setQuery('')
    })
    const done = () => setMoving(null)
    if (transition) transition.finished.finally(done)
    else done()
    if (navigator.vibrate) navigator.vibrate(12)
  }

  function removeFromSeat(pid) {
    setPerson(null)
    withTransition(() => change({ kind: 'seat', pid, seat: null }, {
      ...view,
      passengers: passengers.map((p) => (p.id === pid ? { ...p, seat: null } : p)),
    }))
  }

  // ---- checks -------------------------------------------------------------

  function setMark(pid, status) {
    if (!check) return
    const markedAt = new Date().toISOString()
    const updated = {
      ...check,
      marks: { ...check.marks, [pid]: { status, marked_by: api.who, marked_at: markedAt } },
    }
    change({ kind: 'mark', checkId: check.id, pid, status, marked_at: markedAt },
      { ...view, checks: checks.map((c) => (c.id === check.id ? updated : c)) })
    if (navigator.vibrate) navigator.vibrate(status === 'present' ? 10 : [10, 40, 10])
  }

  function startCheck(label) {
    const made = { id: crypto.randomUUID(), label, started_at: new Date().toISOString(), made_by: api.who, marks: {} }
    setNewCheck(false)
    withTransition(() => {
      change({ kind: 'check', id: made.id, label }, { ...view, checks: [made, ...checks] })
      setCheckId(made.id)
      setMode('check')
    })
  }

  // ---- seat look and taps -------------------------------------------------

  function seatLook(number) {
    const rider = bySeat.get(number)
    const transitionName = rider && rider.id === moving ? 'mover' : undefined

    if (currentMode === 'seats') {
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
        transitionName,
        onClick: () => (selected && selected !== rider.id ? toast(t('errSeatTaken')) : setPerson(rider)),
      }
    }

    if (!rider) return { className: 'seat-free dim', label: t('freeSeat', { n: number }), onClick: undefined }
    const status = marks[rider.id]?.status
    const byOther = status && marks[rider.id].marked_by !== api.who
    return {
      className: `${status ? `seat-${status}` : 'seat-taken'}${byOther ? ' by-other' : ''}`,
      label: `${t('seatOf', { n: number, name: rider.full_name })}, ${t(status === 'present' ? 'onBoardWord' : status === 'absent' ? 'missingWord' : 'unmarkedWord')}`,
      mark: status === 'present' ? <Icon name="check" size={16} /> : status === 'absent' ? <Icon name="x" size={16} /> : initials(rider.full_name),
      onClick: check ? () => setMark(rider.id, NEXT_STATUS[status]) : () => setNewCheck(true),
    }
  }

  const absent = passengers.filter((p) => marks[p.id]?.status === 'absent')
  const unmarked = passengers.filter((p) => !marks[p.id])

  return (
    <section className="screen bus-screen">
      {header(view)}

      <SyncStatus online={online && !savedAt} waiting={queue.count} sending={queue.sending} savedAt={savedAt} />

      <Segmented label={t('mode')} value={currentMode}
        onChange={(value) => withTransition(() => { setMode(value); setSelected(null) })}
        options={[{ value: 'seats', label: t('seatsMode') }, { value: 'check', label: t('checkMode') }]} />

      {currentMode === 'seats' ? (
        <div className="counter">
          <span className="counter-number">{bySeat.size}</span>
          <span className="eyebrow">/ {total} {t('seatedCaps')}</span>
        </div>
      ) : (
        <div className="counter">
          <span className="counter-number" key={present}>{present}</span>
          <span className="eyebrow">/ {total} {t('boardedCaps')}</span>
          {check && absent.length > 0 && <span className="chip chip-danger">{t('missingN', { n: absent.length })}</span>}
        </div>
      )}
      <div className="progress big" aria-hidden="true">
        <span style={{ transform: `scaleX(${total ? (currentMode === 'seats' ? bySeat.size : present) / total : 0})` }} />
      </div>

      {currentMode === 'check' && (
        <div className="check-strip">
          {checks.slice(0, 8).map((c) => (
            <button key={c.id} type="button" className={`check-pill${c.id === check?.id ? ' active' : ''}`}
              onClick={() => withTransition(() => setCheckId(c.id))}>
              <span>{c.label}</span>
              <span className="check-pill-time">{clock(c.started_at)}</span>
            </button>
          ))}
          <button type="button" className="check-pill new" onClick={() => setNewCheck(true)}>
            <Icon name="plus" size={16} /> {t('newCheck')}
          </button>
        </div>
      )}

      {currentMode === 'seats' && view.layout && layoutSlot?.(view)}

      {currentMode === 'check' && !check && (
        <div className="empty">
          <p className="empty-title">{t('noChecks')}</p>
          <p className="muted">{t('noChecksText')}</p>
          <button type="button" className="button primary" onClick={() => setNewCheck(true)}>
            <Icon name="plus" /> {t('startCheck')}
          </button>
        </div>
      )}

      {currentMode === 'seats' && view.layout && (unseated.length > 0 || selected) && (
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
          <p className="muted">
            {onChooseLayout
              ? t('choosePlanText')
              : t('officeHasNoPlan')}
          </p>
          {onChooseLayout && (
            <button type="button" className="button primary" onClick={onChooseLayout}>
              {t('choosePlan')}
            </button>
          )}
        </div>
      )}

      {currentMode === 'seats' && view.layout && unseated.length === 0 && (
        <p className="all-seated"><Icon name="check" size={18} /> {t('allSeated')}</p>
      )}

      {currentMode === 'check' && check && (
        <section className="people">
          {absent.length > 0 && (
            <>
              <h2 className="section-title">{t('missing')} <span className="count danger">{absent.length}</span></h2>
              <PeopleList people={absent} marks={marks} who={api.who} onMark={setMark} />
            </>
          )}
          <h2 className="section-title">{t('unmarked')} <span className="count">{unmarked.length}</span></h2>
          {unmarked.length === 0
            ? <p className="muted">{t('allMarked')}</p>
            : <PeopleList people={unmarked} marks={marks} who={api.who} onMark={setMark} />}
          {onDeleteCheck && (
            <button type="button" className="button ghost-danger small-button"
              onClick={() => onDeleteCheck(check, () => { setCheckId(null); load() })}>
              <Icon name="trash" size={16} /> {t('deleteCheckButton', { label: check.label })}
            </button>
          )}
        </section>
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
                onClick={() => { setSelected(person.id); setPerson(null); setMode('seats') }}>
                <Icon name="swap" /> {t('move')}
              </button>
            </div>
          </>
        )}
      </Sheet>

      <NewCheckSheet open={newCheck} count={checks.length} onClose={() => setNewCheck(false)} onStart={startCheck} />
    </section>
  )
}

// Says plainly whether everything is saved, waiting, or being sent
function SyncStatus({ online, waiting, sending, savedAt }) {
  const changes = t('changes', { n: waiting })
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

function refusedText(op, problem) {
  const what = t(op.kind === 'seat' ? 'whatSeat' : op.kind === 'check' ? 'whatCheck' : 'whatMark')
  return t('refused', { what, why: errorText(problem) })
}

function PeopleList({ people, marks, who, onMark }) {
  return (
    <ul className="people-list">
      {people.map((p) => {
        const mark = marks[p.id]
        return (
          <li key={p.id} className="person-row">
            <span className="avatar">{p.seat ?? '–'}</span>
            <span className="person-name">
              {p.full_name}
              {mark && mark.marked_by !== who && (
                <span className="by">{t(mark.marked_by === 'guide' ? 'byGuide' : 'byOffice')}</span>
              )}
            </span>
            <a className="icon-button" href={`tel:${p.phone.replace(/\s/g, '')}`} aria-label={t('callPerson', { name: p.full_name })}>
              <Icon name="phone" size={18} />
            </a>
            <button type="button" className="icon-button absent" aria-label={t('personMissing', { name: p.full_name })}
              aria-pressed={mark?.status === 'absent'} onClick={() => onMark(p.id, 'absent')}>
              <Icon name="x" size={18} />
            </button>
            <button type="button" className="icon-button present" aria-label={t('personBoarded', { name: p.full_name })}
              aria-pressed={mark?.status === 'present'} onClick={() => onMark(p.id, 'present')}>
              <Icon name="check" size={18} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}


function NewCheckSheet({ open, count, onClose, onStart }) {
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
    <Sheet open={open} onClose={onClose} title={t('newCheck')}>
      <form onSubmit={submit}>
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
