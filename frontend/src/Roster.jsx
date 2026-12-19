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

// The people of one booking share a phone, so the missing ones are shown
// booking by booking: one card, one call button, and one tap when the whole
// family arrives together
export function groupByPhone(people) {
  const groups = new Map()
  for (const p of people) {
    const key = p.phone.replace(/\D/g, '') || `person-${p.id}`
    if (!groups.has(key)) groups.set(key, { key, phone: p.phone, people: [] })
    groups.get(key).people.push(p)
  }
  return [...groups.values()]
}

export function MissingList({ people, onBoard }) {
  return (
    <ul className="roster">
      {groupByPhone(people).map((group) => (
        <li key={group.key} className="roster-row away">
          <div className="group-people">
            {group.people.map((p) => (
              <button key={p.id} type="button" className="roster-toggle" onClick={() => onBoard([p.id])}>
                <span className="roster-dot" aria-hidden="true"><Icon name="x" size={16} /></span>
                <span className="roster-text">
                  <span className="roster-name">{p.full_name}</span>
                  <span className="roster-meta">
                    {t('notHereWord')}{p.seat != null && <> · {t('seatN', { n: p.seat })}</>}
                  </span>
                </span>
              </button>
            ))}
            {group.people.length > 1 && (
              <button type="button" className="group-all" onClick={() => onBoard(group.people.map((p) => p.id))}>
                <Icon name="check" size={16} /> {t('allOfThemBoarded', { n: group.people.length })}
              </button>
            )}
          </div>
          <a className="roster-call" href={`tel:${group.phone.replace(/\s/g, '')}`}
            aria-label={t('callPerson', { name: group.people.map((p) => p.full_name).join(', ') })}>
            <Icon name="phone" size={20} />
          </a>
        </li>
      ))}
    </ul>
  )
}
