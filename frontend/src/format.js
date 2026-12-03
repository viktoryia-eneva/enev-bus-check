// Dates come from the Management System as "YYYY-MM-DD" text.
import { locale, t } from './i18n.js'

function parseDay(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text || '')
  return match ? new Date(+match[1], +match[2] - 1, +match[3]) : null
}

export function shortDate(text) {
  const day = parseDay(text)
  if (!day) return text || ''
  return `${String(day.getDate()).padStart(2, '0')}.${String(day.getMonth() + 1).padStart(2, '0')}`
}

export function longDate(text) {
  const day = parseDay(text)
  if (!day) return text || ''
  return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(day)
}

export function daysAway(text) {
  const day = parseDay(text)
  if (!day) return ''
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((day - today) / 86400000)
  if (days === 0) return t('today')
  if (days === 1) return t('tomorrow')
  if (days === -1) return t('yesterday')
  return days > 0 ? t('inDays', { n: days }) : t('daysAgo', { n: -days })
}

// Today as "YYYY-MM-DD" on this phone, to compare with trip dates
export function todayText() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function dateTime(value) {
  if (!value) return ''
  return new Intl.DateTimeFormat(locale(), {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value))
}

export function clock(value) {
  return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

export function greeting() {
  const hour = new Date().getHours()
  if (hour < 11) return t('morning')
  if (hour < 18) return t('day')
  return t('evening')
}

// First letters of the first name and the surname: "Таня Зафирова Кирилова" -> "ТК"
export function initials(name) {
  const parts = name.split(/\s+/).filter(Boolean)
  const ends = parts.length > 1 ? [parts[0], parts.at(-1)] : parts
  return ends.map((part) => part[0]).join('').toLocaleUpperCase('bg')
}

export function people(count) {
  return t('people', { n: count })
}
