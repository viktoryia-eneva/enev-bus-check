import { useCallback, useEffect, useState } from 'react'
import { errorText, officeApi } from '../api.js'
import { clock, dateTime, daysAway, longDate, people } from '../format.js'
import Icon from '../Icon.jsx'
import { back, go } from '../nav.js'
import { planName, t } from '../i18n.js'
import { Sheet, Spinner, useToast } from '../ui.jsx'
import { LayoutPicker } from './OfficeBus.jsx'

export default function Trip({ tripId }) {
  const [trip, setTrip] = useState(null)
  const [error, setError] = useState('')
  const [linkBus, setLinkBus] = useState(null)
  const [planBus, setPlanBus] = useState(null)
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
              {trip.departure_time && <> · {trip.departure_time}</>}
              <span className="muted"> · {daysAway(trip.departure_date)}</span>
            </p>
            {trip.meeting_point && <p className="muted">{t('meetingPoint', { place: trip.meeting_point })}</p>}
            {trip.finished_at && <p className="chip chip-ink">{t('finishedAt', { when: dateTime(trip.finished_at) })}</p>}
          </div>

          <h2 className="section-title">{t('coaches')}</h2>
          {trip.buses.length === 0 && (
            <p className="muted">{t('noCoaches')}</p>
          )}
          <ol className="bus-cards">
            {trip.buses.map((bus, index) => (
              <li key={bus.id} style={{ '--i': index }}>
                <BusCard bus={bus} finished={Boolean(trip.finished_at)}
                  onOpen={() => (bus.layout_id ? go(`/bus/${bus.id}`) : setPlanBus(bus))}
                  onLink={() => setLinkBus(bus)} />
              </li>
            ))}
          </ol>

          <div className="trip-actions">
            {trip.finished_at ? (
              <button type="button" className="button" onClick={reopen}>{t('reopen')}</button>
            ) : (
              <button type="button" className="button ghost-danger" onClick={() => setConfirmFinish(true)}>
                <Icon name="flag" /> {t('finishTrip')}
              </button>
            )}
          </div>

          {/* A bus without a seat plan: choose it first, then go in */}
          <LayoutPicker open={Boolean(planBus)} busId={planBus?.id} changing={false}
            onClose={() => setPlanBus(null)}
            onChosen={() => { const id = planBus.id; setPlanBus(null); go(`/bus/${id}`) }} />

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

function BusCard({ bus, finished, onOpen, onLink }) {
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
        <span className="bus-card-go">{t(bus.layout_id ? 'openCoach' : 'choosePlanAndOpen')} <Icon name="next" size={16} /></span>
      </button>
      {!finished && (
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
