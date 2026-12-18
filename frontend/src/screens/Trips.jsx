import { useCallback, useEffect, useState } from 'react'
import { errorText, logout, officeApi } from '../api.js'
import { daysAway, greeting, shortDate, todayText } from '../format.js'
import { SyncStatus } from '../BusScreen.jsx'
import Icon from '../Icon.jsx'
import { useFresh } from '../offline.js'
import { go, withTransition } from '../nav.js'
import { t } from '../i18n.js'
import { LangSwitch, Segmented, Spinner } from '../ui.jsx'

// Remember the tab while moving between screens
let lastTab = 'upcoming'

export default function Trips() {
  const [tab, setTab] = useState(lastTab)
  const [trips, setTrips] = useState(null)
  const [error, setError] = useState('')

  const [fresh, setFresh] = useState(0)
  useFresh(useCallback(() => setFresh((n) => n + 1), []))

  useEffect(() => {
    let alive = true
    officeApi.trips(tab === 'past')
      .then((data) => alive && setTrips(data))
      .catch((problem) => alive && setError(errorText(problem)))
    return () => { alive = false }
  }, [tab, fresh])

  function changeTab(value) {
    lastTab = value
    withTransition(() => { setTrips(null); setTab(value) }, value === 'past' ? 'forward' : 'backward')
  }

  return (
    <section className="screen">
      <header className="topbar">
        <p className="eyebrow">{t('tripsEyebrow')}</p>
        <LangSwitch compact />
        <button type="button" className="icon-button" onClick={logout} aria-label={t('logout')}>
          <Icon name="logout" />
        </button>
      </header>
      <h1 className="display">{greeting()}</h1>

      <Segmented label={t('trips')} value={tab} onChange={changeTab} options={[
        { value: 'upcoming', label: t('upcoming') },
        { value: 'past', label: t('past') },
      ]} />

      {trips?.savedAt && <SyncStatus online={false} waking={trips.waking} savedAt={trips.savedAt} />}
      {error && <p className="form-error">{error}</p>}
      {!trips && !error && <Spinner />}
      {trips && trips.length === 0 && (
        <div className="empty">
          <p className="empty-title">{t(tab === 'past' ? 'noPast' : 'noUpcoming')}</p>
          <p className="muted">
            {tab === 'past'
              ? t('pastHint')
              : t('upcomingHint')}
          </p>
        </div>
      )}

      <ol className="tickets">
        {trips?.map((trip) => (
          <li key={trip.id} style={{ '--i': trips.indexOf(trip) }}>
            <TripTicket trip={trip} />
          </li>
        ))}
      </ol>
    </section>
  )
}

function TripTicket({ trip }) {
  return (
    <button type="button" className="ticket" onClick={(event) => {
      // Only the tapped ticket's name flies into the next screen's title
      event.currentTarget.querySelector('.ticket-title').style.viewTransitionName = 'trip-title'
      go(`/trip/${trip.id}`)
    }}>
      <span className="ticket-main">
        <span className="ticket-meta">
          <span>{t('departure')}</span>
          <span>
            {shortDate(trip.departure_date)}
            {trip.return_date && trip.return_date !== trip.departure_date ? `–${shortDate(trip.return_date)}` : ''}
            {trip.departure_time ? ` · ${trip.departure_time}` : ''}
          </span>
        </span>
        <span className="ticket-route" aria-hidden="true">
          <span className="route-line" />
          <Icon name="bus" size={20} />
          <span className="route-line dashed" />
        </span>
        <span className="ticket-title">{trip.destination}</span>
      </span>
      <span className="ticket-stub">
        <span>{t('coachesCaps', { n: trip.bus_count })}</span>
        <span className="ticket-when">{trip.finished_at ? t('finishedWord') : onTheRoad(trip) ? t('onTheRoad') : daysAway(trip.departure_date)}</span>
      </span>
    </button>
  )
}

// Left already and not back yet
function onTheRoad(trip) {
  const today = todayText()
  return trip.departure_date < today && (trip.return_date || '') >= today
}
