// Draws a seat plan ({rows: [[cell, ...]]}) like the coach seen from above.
// The caller decides how each seat looks and what a tap does.

import { t } from './i18n.js'

const LABELS = { driver: 'driver', guide: 'guideSeat', wc: 'WC', stairs: 'stairs' }

export default function SeatMap({ plan, seat }) {
  const width = plan.rows[0]?.length || 5
  let index = 0
  return (
    <div className="coach">
      <div className="seat-grid" style={{ '--cols': width }}>
        {plan.rows.map((row, r) => {
          const cells = []
          for (let c = 0; c < row.length; c++) {
            const cell = row[c]
            if (typeof cell === 'number') {
              const look = seat(cell)
              cells.push(
                <button key={`${r}-${c}`} type="button"
                  className={`seat ${look.className || ''}`}
                  style={{ '--i': index++, viewTransitionName: look.transitionName }}
                  onClick={look.onClick} aria-label={look.label}>
                  <span className="seat-number">{cell}</span>
                  {look.mark && <span className="seat-mark">{look.mark}</span>}
                </button>,
              )
            } else if (cell === 'door') {
              let span = 1
              while (row[c + span] === 'door') span++
              cells.push(
                <span key={`${r}-${c}`} className="cell door" style={{ gridColumn: `span ${span}` }}>{t('door')}</span>,
              )
              c += span - 1
            } else if (LABELS[cell]) {
              cells.push(<span key={`${r}-${c}`} className="cell label">{t(LABELS[cell])}</span>)
            } else {
              cells.push(<span key={`${r}-${c}`} className="cell" aria-hidden="true" />)
            }
          }
          return cells
        })}
      </div>
    </div>
  )
}
