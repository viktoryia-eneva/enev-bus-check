import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { busApi, errorText, officeApi } from '../api.js'
import { NewCheckSheet } from '../BusScreen.jsx'
import { clock, dateTime, daysAway, longDate, people } from '../format.js'
import Icon from '../Icon.jsx'
import { back, go, withTransition } from '../nav.js'
import { planName, t } from '../i18n.js'
import { RosterList, RosterTools, isHere, pick } from '../Roster.jsx'
import { Segmented, Sheet, Spinner, useToast } from '../ui.jsx'
import { newCheck, presenceChange, useBus } from '../useBus.js'

// The tab is kept while going into a bus and back
let lastTab = 'people'

export default function Trip({ tripId }) {
  const [trip, setTrip] = useState(null)
  const [error, setError] = useState('')
  const [linkBus, setLinkBus] = useState(null)
  const [tab, setTab] = useState(lastTab)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const toast = useToast()

  const load = useCallback(() => {
    officeApi.trip(tripId).then(setTrip).catch((problem) => setError(errorText(problem)))
  }, [tripId])

  useEffect(load, [load])

  async function finish() {
    setConfirmFinish(false)
    try {
      await officeApi.finishTrip(tripId)
      toast(t('finishedToast'))
      load()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  async function reopen() {
    try {
      await officeApi.reopenTrip(tripId)
      toast(t('reopenedToast'))
      load()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  return (
    <section className="screen">
      <header className="topbar">
        <button type="button" className="icon-button" onClick={() => back('/')} aria-label={t('back')}>
          <Icon name="back" />
        </button>
        <p className="eyebrow">{t('tripEyebrow')}</p>
        <span className="icon-button-space" />
      </header>

      {error && <p className="form-error">{error}</p>}
      {!trip && !error && <Spinner />}
      {trip && (
        <>
          {trip.savedAt && (
            <p className="sync offline" role="status"><span className="sync-dot" aria-hidden="true" />{t('offline')}<span className="sync-note">{t('dataFrom', { time: clock(trip.savedAt) })}</span></p>
          )}
          <div className="trip-hero">
            <h1 className="display" style={{ viewTransitionName: 'trip-title' }}>{trip.destination}</h1>
            <p className="trip-when">
              {longDate(trip.departure_date)}
              {trip.return_date && trip.return_date !== trip.departure_date && <> – {longDate(trip.return_date)}</>}
              {trip.departure_time && <> · {trip.departure_time}</>}
              <span className="muted"> · {daysAway(trip.departure_date)}</span>
            </p>
            {trip.meeting_point && <p className="muted">{t('meetingPoint', { place: trip.meeting_point })}</p>}
            {trip.finished_at && <p className="chip chip-ink">{t('finishedAt', { when: dateTime(trip.finished_at) })}</p>}
          </div>

          <Segmented label={t('tripView')} value={tab}
            onChange={(value) => { lastTab = value; withTransition(() => setTab(value), value === 'coaches' ? 'forward' : 'backward') }}
            options={[{ value: 'people', label: t('peopleTab') }, { value: 'coaches', label: t('coaches') }]} />

          {trip.buses.length === 0 && (
            <p className="muted">{t('noCoaches')}</p>
          )}

          {tab === 'people' && trip.buses.length > 0 && <TripRoster trip={trip} />}

          {tab === 'coaches' && (
            <>
              <ol className="bus-cards">
                {trip.buses.map((bus, index) => (
                  <li key={bus.id} style={{ '--i': index }}>
                    <BusCard bus={bus} closed={Boolean(trip.finished_at) || trip.over}
                      onOpen={() => go(`/bus/${bus.id}`)}
                      onLink={() => setLinkBus(bus)} />
                  </li>
                ))}
              </ol>

              <div className="trip-actions">
                {trip.finished_at ? (
                  <button type="button" className="button" onClick={reopen}>{t('reopen')}</button>
                ) : !trip.over && (
                  <button type="button" className="button ghost-danger" onClick={() => setConfirmFinish(true)}>
                    <Icon name="flag" /> {t('finishTrip')}
                  </button>
                )}
              </div>
            </>
          )}

          <GuideLinkSheet bus={linkBus} onClose={() => setLinkBus(null)} onChanged={load} />

          <Sheet open={confirmFinish} onClose={() => setConfirmFinish(false)} title={t('finishQuestion')}>
            <p className="sheet-text">
              {t('finishText')}
            </p>
            <div className="sheet-actions">
              <button type="button" className="button" autoFocus onClick={() => setConfirmFinish(false)}>{t('no')}</button>
              <button type="button" className="button primary" onClick={finish}>{t('finish')}</button>
            </div>
          </Sheet>
        </>
      )}
    </section>
  )
}

// Everybody on the trip, bus by bus, red until they arrive
function TripRoster({ trip }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [counts, setCounts] = useState({})
  const [askCheck, setAskCheck] = useState(false)
  const starters = useRef(new Map())

  const onCounts = useCallback((busId, value) => {
    setCounts((old) => (
      old[busId]?.total === value.total && old[busId]?.here === value.here && old[busId]?.checks === value.checks
        ? old : { ...old, [busId]: value }
    ))
  }, [])
  const register = useCallback((busId, start) => {
    if (start) starters.current.set(busId, start)
    else starters.current.delete(busId)
  }, [])

  const all = Object.values(counts)
  const total = all.reduce((sum, c) => sum + c.total, 0)
  const here = all.reduce((sum, c) => sum + c.here, 0)
  const mostChecks = Math.max(0, ...all.map((c) => c.checks))

  function startForAll(label) {
    setAskCheck(false)
    withTransition(() => {
      for (const start of starters.current.values()) start(label)
      setFilter('all')
    })
  }

  return (
    <section className="trip-roster">
      <div className="counter">
        <span className="counter-number" key={here}>{here}</span>
        <span className="eyebrow">/ {total} {t('boardedCaps')}</span>
        <button type="button" className="check-pill new counter-action" onClick={() => setAskCheck(true)}>
          <Icon name="plus" size={16} /> {t('newCheck')}
        </button>
      </div>
      <div className="progress big" aria-hidden="true">
        <span style={{ transform: `scaleX(${total ? here / total : 0})` }} />
      </div>
      <p className="hint">{t('tapToMark')}</p>
      <RosterTools query={query} onQuery={setQuery} filter={filter} onFilter={setFilter}
        total={total} here={here} />
      {trip.buses.map((bus) => (
        <BusGroup key={bus.id} bus={bus} query={query} filter={filter}
          onCounts={onCounts} register={register} />
      ))}
      <NewCheckSheet open={askCheck} count={mostChecks} title={t('newCheckAll')}
        onClose={() => setAskCheck(false)} onStart={startForAll} />
    </section>
  )
}

function BusGroup({ bus, query, filter, onCounts, register }) {
  const api = useMemo(() => busApi(bus.id), [bus.id])
  const { view, change } = useBus(api)
  const latest = useRef(null)
  latest.current = view

  const check = view?.checks[0] ?? null
  const marks = check?.marks ?? {}
  const riders = view?.passengers ?? []
  const here = riders.filter((p) => isHere(marks, p.id)).length

  useEffect(() => {
    if (view) onCounts(bus.id, { total: riders.length, here, checks: view.checks.length })
  }, [bus.id, view, riders.length, here, onCounts])

  // "New check" on the trip starts one in every bus
  useEffect(() => {
    register(bus.id, (label) => {
      const current = latest.current
      if (!current) return
      const made = newCheck(label, api.who)
      change([{ kind: 'check', id: made.id, label }], { ...current, checks: [made, ...current.checks] })
    })
    return () => register(bus.id, null)
  }, [api.who, bus.id, change, register])

  if (!view) return <Spinner />
  const shown = pick(riders, marks, query, filter)
  if (shown.length === 0 && (query || filter !== 'all')) return null

  function toggle(pid, nowHere) {
    const { ops, nextView } = presenceChange(view, check, pid, nowHere, api.who)
    change(ops, nextView)
  }

  return (
    <section className="bus-group">
      <h2 className="bus-group-title">
        <span className="bus-group-name">{bus.name}</span>
        <span className="count">{here} / {riders.length}</span>
        {check && <span className="eyebrow">{check.label} · {clock(check.started_at)}</span>}
      </h2>
      {riders.length === 0
        ? <p className="muted small">{t('noPeople')}</p>
        : <RosterList people={shown} marks={marks} who={api.who} onToggle={toggle} />}
    </section>
  )
}

function BusCard({ bus, closed, onOpen, onLink }) {
  const seatedShare = bus.passenger_count ? bus.seated_count / bus.passenger_count : 0
  return (
    <article className="bus-card">
      <button type="button" className="bus-card-open" onClick={onOpen}>
        <span className="bus-card-head">
          <span className="bus-card-name">{bus.name}</span>
          {bus.layout_name
            ? <span className="eyebrow">{planName({ name: bus.layout_name, seat_count: bus.layout_seat_count }).full}</span>
            : <span className="chip chip-gold">{t('choosePlan')}</span>}
        </span>
        <span className="bus-card-count">
          <span className="big-number">{bus.seated_count}</span>
          <span className="muted">{t('seatedOf', { people: people(bus.passenger_count) })}</span>
        </span>
        <span className="progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${seatedShare})` }} />
        </span>
        <span className="bus-card-go">{t('openCoach')} <Icon name="next" size={16} /></span>
      </button>
      {!closed && (
        <button type="button" className="bus-card-link" onClick={onLink}>
          <Icon name="link" size={18} />
          {bus.guide_link_expires_at
            ? <span>{t('guideLinkUntil', { when: dateTime(bus.guide_link_expires_at) })}</span>
            : <span>{t('sendGuideLink')}</span>}
        </button>
      )}
    </article>
  )
}

function GuideLinkSheet({ bus, onClose, onChanged }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  useEffect(() => setLink(null), [bus])

  async function create() {
    setBusy(true)
    try {
      const made = await officeApi.createGuideLink(bus.id)
      setLink(made)
      onChanged()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  async function revoke() {
    setBusy(true)
    try {
      await officeApi.revokeGuideLink(bus.id)
      toast(t('linkStopped'))
      onChanged()
      onClose()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  async function share() {
    const text = t('linkShareText', { bus: bus.name, url: link.url })
    if (navigator.share) {
      try {
        await navigator.share({ title: 'ENEV Bus Check', text, url: link.url })
      } catch { /* closed by the user */ }
      return
    }
    await navigator.clipboard.writeText(link.url)
    toast(t('linkCopied'))
  }

  async function copy() {
    await navigator.clipboard.writeText(link.url)
    toast(t('linkCopied'))
  }

  const active = Boolean(bus?.guide_link_expires_at)

  return (
    <Sheet open={Boolean(bus)} onClose={onClose} title={bus ? t('linkTitle', { bus: bus.name }) : ''}>
      {!link && (
        <>
          <p className="sheet-text">
            {t('linkText1')}
          </p>
          <p className="sheet-text muted">
            {t('linkText2')}
            {active && t('linkReplaces')}
          </p>
          <div className="sheet-actions">
            {active && <button type="button" className="button ghost-danger" disabled={busy} onClick={revoke}>{t('stopLink')}</button>}
            <button type="button" className="button primary" disabled={busy} onClick={create}>
              {t(active ? 'newLink' : 'createLink')}
            </button>
          </div>
        </>
      )}
      {link && (
        <>
          <p className="sheet-text">{t('linkSendNow')}</p>
          <p className="link-box">{link.url}</p>
          <p className="muted small">{t('worksUntil', { when: dateTime(link.expires_at) })}</p>
          <div className="sheet-actions">
            <button type="button" className="button" onClick={copy}><Icon name="copy" /> {t('copy')}</button>
            <button type="button" className="button primary" onClick={share}><Icon name="share" /> {t('send')}</button>
          </div>
        </>
      )}
    </Sheet>
  )
}
