// A sheet of paper for the driver or the guide: the coach with the names on
// the seats, then everybody A to Z with their seat. It is hidden on screen
// and is the only thing printed (see "printing" in styles.css).
import { t } from './i18n.js'
import { longDate } from './format.js'

const LABELS = { driver: 'driver', guide: 'guideSeat', door: 'door' }

// "Таня Зафирова Кирилова" -> "Таня Кирилова": short enough for a seat
function shortName(name) {
  const parts = name.split(/\s+/).filter(Boolean)
  return parts.length > 2 ? `${parts[0]} ${parts.at(-1)}` : name
}

export default function PrintPlan({ view }) {
  const bySeat = new Map(view.passengers.filter((p) => p.seat != null).map((p) => [p.seat, p]))
  const rows = view.layout.plan.rows
  const width = rows[0]?.length || 5
  const title = `${view.trip.destination} · ${view.bus.name} · ${longDate(view.trip.departure_date)}`
    + (view.trip.departure_time ? ` · ${view.trip.departure_time}` : '')
  return (
    <div className="print-plan" aria-hidden="true">
      <h1>{title}</h1>
      <div className="print-grid" style={{ '--cols': width }}>
        {rows.flatMap((row, r) => row.map((cell, c) => {
          const key = `${r}-${c}`
          if (typeof cell === 'number') {
            const rider = bySeat.get(cell)
            return (
              <div key={key} className="print-seat">
                <span className="print-no">{cell}</span>
                <span>{rider ? shortName(rider.full_name) : ''}</span>
              </div>
            )
          }
          return <div key={key} className="print-cell">{LABELS[cell] ? t(LABELS[cell]) : ''}</div>
        }))}
      </div>
      <h2>{t('printList')}</h2>
      <ol className="print-list">
        {[...view.passengers].sort((a, b) => a.full_name.localeCompare(b.full_name, 'bg')).map((p) => (
          <li key={p.id}><span>{p.full_name}</span><span>{p.seat ?? '–'}</span></li>
        ))}
      </ol>
    </div>
  )
}
