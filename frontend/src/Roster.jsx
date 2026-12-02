// The red / green list: everyone starts red, a tap turns a person green when
// they arrive (and red again if it was a mistake). The phone button calls
// the number of their booking.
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

export function RosterTools({ query, onQuery, filter, onFilter, total, here }) {
  const options = [
    { value: 'all', label: t('filterAll'), n: total },
    { value: 'missing', label: t('filterMissing'), n: total - here },
    { value: 'here', label: t('filterHere'), n: here },
  ]
  return (
    <div className="roster-tools">
      <label htmlFor="roster-search" className="sr-only">{t('searchLabel')}</label>
      <input id="roster-search" type="search" placeholder={t('searchPlaceholder')} value={query}
        autoComplete="off" enterKeyHint="search" spellCheck={false}
        onChange={(event) => onQuery(event.target.value)} />
      <div className="roster-filter" role="group" aria-label={t('show')}>
        {options.map((option) => (
          <button key={option.value} type="button" className={`filter-${option.value}`}
            aria-pressed={filter === option.value} onClick={() => onFilter(option.value)}>
            {option.label} <span className="filter-n">{option.n}</span>
          </button>
        ))}
      </div>
    </div>
  )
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
