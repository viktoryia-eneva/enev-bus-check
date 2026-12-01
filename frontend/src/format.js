// Dates come from the Management System as "YYYY-MM-DD" text.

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
  return new Intl.DateTimeFormat('bg-BG', { weekday: 'long', day: 'numeric', month: 'long' }).format(day)
}

export function daysAway(text) {
  const day = parseDay(text)
  if (!day) return ''
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((day - today) / 86400000)
  if (days === 0) return 'днес'
  if (days === 1) return 'утре'
  if (days === -1) return 'вчера'
  return days > 0 ? `след ${days} дни` : `преди ${-days} дни`
}

export function dateTime(value) {
  if (!value) return ''
  return new Intl.DateTimeFormat('bg-BG', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value))
}

export function clock(value) {
  return new Intl.DateTimeFormat('bg-BG', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

export function greeting() {
  const hour = new Date().getHours()
  if (hour < 11) return 'Добро утро'
  if (hour < 18) return 'Добър ден'
  return 'Добър вечер'
}

export function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
}

export function people(count) {
  return count === 1 ? '1 човек' : `${count} души`
}
