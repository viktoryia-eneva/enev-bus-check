import { useCallback, useEffect, useState } from 'react'
import { errorText, officeApi } from '../api.js'
import { clock, dateTime, daysAway, longDate, people } from '../format.js'
import Icon from '../Icon.jsx'
import { back, go } from '../nav.js'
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
      toast('Екскурзията е приключена. Линковете на гидовете спряха.')
      load()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  async function reopen() {
    try {
      await officeApi.reopenTrip(tripId)
      toast('Екскурзията е отворена отново.')
      load()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
  }

  return (
    <section className="screen">
      <header className="topbar">
        <button type="button" className="icon-button" onClick={() => back('/')} aria-label="Назад">
          <Icon name="back" />
        </button>
        <p className="eyebrow">ЕКСКУРЗИЯ</p>
        <span className="icon-button-space" />
      </header>

      {error && <p className="form-error">{error}</p>}
      {!trip && !error && <Spinner />}
      {trip && (
        <>
          {trip.savedAt && (
            <p className="sync offline" role="status"><span className="sync-dot" aria-hidden="true" />Без интернет<span className="sync-note">данни от {clock(trip.savedAt)}</span></p>
          )}
          <div className="trip-hero">
            <h1 className="display" style={{ viewTransitionName: 'trip-title' }}>{trip.destination}</h1>
            <p className="trip-when">
              {longDate(trip.departure_date)}
              {trip.departure_time && <> · {trip.departure_time}</>}
              <span className="muted"> · {daysAway(trip.departure_date)}</span>
            </p>
            {trip.meeting_point && <p className="muted">Сборен пункт: {trip.meeting_point}</p>}
            {trip.finished_at && <p className="chip chip-ink">Приключена {dateTime(trip.finished_at)}</p>}
          </div>

          <h2 className="section-title">Автобуси</h2>
          {trip.buses.length === 0 && (
            <p className="muted">Тази екскурзия още няма автобуси в Management System.</p>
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
              <button type="button" className="button" onClick={reopen}>Отвори отново</button>
            ) : (
              <button type="button" className="button ghost-danger" onClick={() => setConfirmFinish(true)}>
                <Icon name="flag" /> Приключи екскурзията
              </button>
            )}
          </div>

          {/* A bus without a seat plan: choose it first, then go in */}
          <LayoutPicker open={Boolean(planBus)} busId={planBus?.id} changing={false}
            onClose={() => setPlanBus(null)}
            onChosen={() => { const id = planBus.id; setPlanBus(null); go(`/bus/${id}`) }} />

          <GuideLinkSheet bus={linkBus} onClose={() => setLinkBus(null)} onChanged={load} />

          <Sheet open={confirmFinish} onClose={() => setConfirmFinish(false)} title="Да приключа ли екскурзията?">
            <p className="sheet-text">
              Екскурзията отива в „Минали“. Линковете на гидовете спират да работят.
              Можеш да я отвориш отново по всяко време.
            </p>
            <div className="sheet-actions">
              <button type="button" className="button" autoFocus onClick={() => setConfirmFinish(false)}>Не</button>
              <button type="button" className="button primary" onClick={finish}>Приключи</button>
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
            ? <span className="eyebrow">{bus.layout_name}</span>
            : <span className="chip chip-gold">Избери схема</span>}
        </span>
        <span className="bus-card-count">
          <span className="big-number">{bus.seated_count}</span>
          <span className="muted">/ {people(bus.passenger_count)} настанени</span>
        </span>
        <span className="progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${seatedShare})` }} />
        </span>
        <span className="bus-card-go">{bus.layout_id ? 'Отвори автобуса' : 'Избери схема и влез'} <Icon name="next" size={16} /></span>
      </button>
      {!finished && (
        <button type="button" className="bus-card-link" onClick={onLink}>
          <Icon name="link" size={18} />
          {bus.guide_link_expires_at
            ? <span>Линкът за гида работи до {dateTime(bus.guide_link_expires_at)}</span>
            : <span>Изпрати линк на гида</span>}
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
      toast('Линкът спря да работи.')
      onChanged()
      onClose()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  async function share() {
    const text = `Линк за ${bus.name}: ${link.url}`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'ENEV Bus Check', text, url: link.url })
      } catch { /* closed by the user */ }
      return
    }
    await navigator.clipboard.writeText(link.url)
    toast('Линкът е копиран.')
  }

  async function copy() {
    await navigator.clipboard.writeText(link.url)
    toast('Линкът е копиран.')
  }

  const active = Boolean(bus?.guide_link_expires_at)

  return (
    <Sheet open={Boolean(bus)} onClose={onClose} title={bus ? `Линк за гида · ${bus.name}` : ''}>
      {!link && (
        <>
          <p className="sheet-text">
            Гидът вижда само този автобус: имената, местата и телефоните.
            Може да слага хора по места и да отбелязва кой се е качил. Ти го виждаш веднага.
          </p>
          <p className="sheet-text muted">
            Линкът спира сам, когато приключиш екскурзията или 5 дни след тръгването.
            {active && ' Нов линк спира стария.'}
          </p>
          <div className="sheet-actions">
            {active && <button type="button" className="button ghost-danger" disabled={busy} onClick={revoke}>Спри линка</button>}
            <button type="button" className="button primary" disabled={busy} onClick={create}>
              {active ? 'Нов линк' : 'Създай линк'}
            </button>
          </div>
        </>
      )}
      {link && (
        <>
          <p className="sheet-text">Изпрати го на гида сега. После не може да се види отново, само да се направи нов.</p>
          <p className="link-box">{link.url}</p>
          <p className="muted small">Работи до {dateTime(link.expires_at)}</p>
          <div className="sheet-actions">
            <button type="button" className="button" onClick={copy}><Icon name="copy" /> Копирай</button>
            <button type="button" className="button primary" onClick={share}><Icon name="share" /> Изпрати</button>
          </div>
        </>
      )}
    </Sheet>
  )
}
