import { useCallback, useEffect, useState } from 'react'
import { errorText, officeApi } from '../api.js'
import { SyncStatus } from '../BusScreen.jsx'
import GuideLinkSheet, { NoReturnDate } from './GuideLinkSheet.jsx'
import OfficeBus from './OfficeBus.jsx'
import { dateTime, daysAway, longDate, people } from '../format.js'
import Icon from '../Icon.jsx'
import { back, go } from '../nav.js'
import { planName, t } from '../i18n.js'
import { useFresh } from '../offline.js'
import { Sheet, Spinner, useToast } from '../ui.jsx'

export default function Trip({ tripId }) {
  const [trip, setTrip] = useState(null)
  const [error, setError] = useState('')
  const [linkBus, setLinkBus] = useState(null)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const toast = useToast()

  const load = useCallback(() => {
    officeApi.trip(tripId).then(setTrip).catch((problem) => setError(errorText(problem)))
  }, [tripId])

  useEffect(load, [load])
  useFresh(load)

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

  // A trip with one coach opens that coach straight away
  if (trip?.buses.length === 1) {
    return <OfficeBus busId={trip.buses[0].id} trip={trip} onTripChanged={load} />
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
          {trip.savedAt && <SyncStatus online={false} waking={trip.waking} savedAt={trip.savedAt} />}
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

          {trip.buses.length === 0 && (
            <p className="muted">{t('noCoaches')}</p>
          )}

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

          <NoReturnDate trip={trip} />
          <GuideLinkSheet bus={linkBus} trip={trip} onClose={() => setLinkBus(null)} onChanged={load} />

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

function BusCard({ bus, closed, onOpen, onLink }) {
  const seatedShare = bus.passenger_count ? bus.seated_count / bus.passenger_count : 0
  return (
    <article className="bus-card">
      <button type="button" className="bus-card-open" onClick={onOpen}>
        <span className="bus-card-head">
          <span className="bus-card-name">{bus.name}</span>
          {bus.layout_name || bus.layout_generic
            ? <span className="eyebrow">{planName({ name: bus.layout_name, seat_count: bus.layout_seat_count, generic: bus.layout_generic }).full}</span>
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
