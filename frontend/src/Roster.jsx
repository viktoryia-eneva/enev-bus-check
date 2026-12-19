// A list of people, red until they get on: a tap turns a person green (and
// red again if it was a mistake). The phone button calls their booking.
import { t } from './i18n.js'
import Icon from './Icon.jsx'

export const isHere = (marks, pid) => marks[pid]?.status === 'present'

// "анг" finds "Васил Ангелов", wherever it is in the name
export function matches(person, query) {
  const needle = query.trim().toLocaleLowerCase('bg')
  return !needle || person.full_name.toLocaleLowerCase('bg').includes(needle)
}

export function pick(people, marks, query, filter) {
  return people.filter((p) => matches(p, query) && (
    filter === 'all' || (filter === 'here') === isHere(marks, p.id)
  ))
}

export function RosterList({ people, marks, who, onToggle }) {
  return (
    <ul className="roster">
      {people.map((p) => {
        const mark = marks[p.id]
        const here = mark?.status === 'present'
        return (
          <li key={p.id} className={`roster-row ${here ? 'here' : 'away'}`}>
            <button type="button" className="roster-toggle" aria-pressed={here}
              onClick={() => onToggle(p.id, !here)}>
              <span className="roster-dot" aria-hidden="true">
                <Icon name={here ? 'check' : 'x'} size={16} />
              </span>
              <span className="roster-text">
                <span className="roster-name">{p.full_name}</span>
                <span className="roster-meta">
                  {t(here ? 'hereWord' : 'notHereWord')}
                  {p.seat != null && <> · {t('seatN', { n: p.seat })}</>}
                  {mark && mark.marked_by !== who && (
                    <span className="by">{t(mark.marked_by === 'guide' ? 'byGuide' : 'byOffice')}</span>
                  )}
                </span>
              </span>
            </button>
            <a className="roster-call" href={`tel:${p.phone.replace(/\s/g, '')}`}
              aria-label={t('callPerson', { name: p.full_name })}>
              <Icon name="phone" size={20} />
            </a>
          </li>
        )
      })}
    </ul>
  )
}
