import { useEffect, useState } from 'react'
import { errorText, logout, officeApi } from '../api.js'
import { clock, daysAway, greeting, shortDate } from '../format.js'
import Icon from '../Icon.jsx'
import { go, withTransition } from '../nav.js'
import { Segmented, Spinner } from '../ui.jsx'

// Remember the tab while moving between screens
let lastTab = 'upcoming'

export default function Trips() {
  const [tab, setTab] = useState(lastTab)
  const [trips, setTrips] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setTrips(null)
    officeApi.trips(tab === 'past')
      .then((data) => alive && setTrips(data))
      .catch((problem) => alive && setError(errorText(problem)))
    return () => { alive = false }
  }, [tab])

  function changeTab(value) {
    lastTab = value
    withTransition(() => setTab(value), value === 'past' ? 'forward' : 'backward')
  }

  return (
    <section className="screen">
      <header className="topbar">
        <p className="eyebrow">ENEV · ЕКСКУРЗИИ</p>
        <button type="button" className="icon-button" onClick={logout} aria-label="Изход">
          <Icon name="logout" />
        </button>
      </header>
      <h1 className="display">{greeting()}</h1>

      <Segmented label="Екскурзии" value={tab} onChange={changeTab} options={[
        { value: 'upcoming', label: 'Предстоящи' },
        { value: 'past', label: 'Минали' },
      ]} />

      {trips?.savedAt && (
        <p className="sync offline" role="status"><span className="sync-dot" aria-hidden="true" />Без интернет<span className="sync-note">данни от {clock(trips.savedAt)}</span></p>
      )}
      {error && <p className="form-error">{error}</p>}
      {!trips && !error && <Spinner />}
      {trips && trips.length === 0 && (
        <div className="empty">
          <p className="empty-title">{tab === 'past' ? 'Още няма минали екскурзии' : 'Няма предстоящи екскурзии'}</p>
          <p className="muted">
            {tab === 'past'
              ? 'Екскурзиите идват тук, когато ги приключиш.'
              : 'Новите екскурзии се добавят в Management System.'}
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
          <span>ТРЪГВАНЕ</span>
          <span>{shortDate(trip.departure_date)}{trip.departure_time ? ` · ${trip.departure_time}` : ''}</span>
        </span>
        <span className="ticket-route" aria-hidden="true">
          <span className="route-line" />
          <Icon name="bus" size={20} />
          <span className="route-line dashed" />
        </span>
        <span className="ticket-title">{trip.destination}</span>
      </span>
      <span className="ticket-stub">
        <span>{trip.bus_count === 1 ? '1 АВТОБУС' : `${trip.bus_count} АВТОБУСА`}</span>
        {trip.suggest_finish
          ? <span className="chip chip-gold">Време е да приключиш</span>
          : <span className="ticket-when">{trip.finished_at ? 'приключена' : daysAway(trip.departure_date)}</span>}
      </span>
    </button>
  )
}
