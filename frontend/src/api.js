// Talks to the ENEV Bus Check API. The office uses a login token; a guide
// uses the secret from the link. Nothing else is stored on the phone.

import { t } from './i18n.js'
import { forget, recall, remember } from './offline.js'

const BASE = (import.meta.env.VITE_API_URL || 'http://localhost:8002').replace(/\/$/, '')
const TOKEN_KEY = 'bc_token'

export class ApiError extends Error {
  constructor(status, detail, retryAfter) {
    super(typeof detail === 'string' ? detail : 'Request failed')
    this.status = status
    this.retryAfter = retryAfter
  }
}

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  let response
  try {
    response = await fetch(BASE + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'offline')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, data?.detail, Number(response.headers.get('Retry-After')) || 0)
  }
  return data
}

// ---- office --------------------------------------------------------------

export const session = {
  token: () => localStorage.getItem(TOKEN_KEY),
  save: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export async function login(password) {
  const data = await request('/auth/login', { method: 'POST', body: { password } })
  session.save(data.access_token)
}

// GET answers are remembered on the phone. On the free plan the server
// sleeps after 15 idle minutes and needs up to a minute to wake, so when an
// answer is slow the saved one is shown at once; the fresh one replaces it
// (event "bc:fresh") as soon as it arrives. With no signal the saved one stays.
const WAIT_MS = 2500
const inflight = new Map()

function fetchOnce(key, load) {
  let entry = inflight.get(key)
  if (!entry) {
    entry = { late: false }
    entry.promise = load()
      .then((data) => {
        remember(key, data)
        if (entry.late) window.dispatchEvent(new CustomEvent('bc:fresh', { detail: key }))
        return data
      })
      .finally(() => inflight.delete(key))
    inflight.set(key, entry)
  }
  return entry
}

function fromSaved(saved, waking) {
  const extra = { savedAt: saved.at, waking }
  return Array.isArray(saved.data) ? Object.assign([...saved.data], extra) : { ...saved.data, ...extra }
}

const SLOW = Symbol('slow')

async function remembered(key, load) {
  const entry = fetchOnce(key, load)
  const saved = recall(key)
  try {
    if (!saved) return await entry.promise
    const answer = await Promise.race([
      entry.promise,
      new Promise((resolve) => setTimeout(resolve, WAIT_MS, SLOW)),
    ])
    if (answer !== SLOW) return answer
    entry.late = true
    return fromSaved(saved, true)
  } catch (error) {
    if (error.status === 0 && saved) return fromSaved(saved, false)
    throw error
  }
}

// Start waking the server as soon as the app opens, while the login or the
// saved trips are on the screen
fetch(`${BASE}/health`, { mode: 'no-cors' }).catch(() => {})

function office(path, options = {}) {
  const send = () => request(path, {
    ...options,
    headers: { Authorization: `Bearer ${session.token()}` },
  }).catch((error) => {
    if (error.status === 401) {
      session.clear()
      window.dispatchEvent(new Event('bc:logout'))
    }
    throw error
  })
  return options.method ? send() : remembered(`office:${path}`, send)
}

export function logout() {
  session.clear()
  forget('office')
  window.dispatchEvent(new Event('bc:logout'))
}

export const officeApi = {
  checkLogin: () => office('/auth/check'),
  trips: (past) => office(`/trips?past=${past}`),
  trip: (id) => office(`/trips/${id}`),
  finishTrip: (id) => office(`/trips/${id}/finish`, { method: 'POST' }),
  reopenTrip: (id) => office(`/trips/${id}/finish`, { method: 'DELETE' }),
  layouts: () => office('/layouts'),
  chooseLayout: (busId, layoutId) =>
    office(`/buses/${busId}/layout`, { method: 'PUT', body: { layout_id: layoutId } }),
  forgetLayout: (busId) => office(`/buses/${busId}/layout`, { method: 'DELETE' }),
  createGuideLink: (busId) => office(`/buses/${busId}/guide-link`, { method: 'POST' }),
  revokeGuideLink: (busId) => office(`/buses/${busId}/guide-link`, { method: 'DELETE' }),
  deleteCheck: (checkId) => office(`/checks/${checkId}`, { method: 'DELETE' }),
}

// The bus screen works the same for the office and the guide. Changes are
// described as plain objects ("ops") so they can wait in the outbox.
export function busApi(busId) {
  return {
    who: 'office',
    key: 'office',
    load: () => office(`/buses/${busId}`),
    send: (op) => {
      if (op.kind === 'seat') {
        return office(`/buses/${op.busId}/seats/${op.pid}`, { method: 'PUT', body: { seat_number: op.seat } })
      }
      if (op.kind === 'check') {
        return office(`/buses/${op.busId}/checks`, { method: 'POST', body: { id: op.id, label: op.label, started_at: op.queued_at } })
      }
      return office(`/checks/${op.checkId}/marks/${op.pid}`, {
        method: 'PUT', body: { status: op.status, marked_at: op.marked_at },
      })
    },
  }
}

// ---- guide ---------------------------------------------------------------

export function guideApi(token) {
  const headers = { 'X-Guide-Token': token }
  const guide = (path, options = {}) => request(path, { ...options, headers })
  return {
    who: 'guide',
    key: 'guide',
    load: () => remembered('guide:bus', () => guide('/guide/bus')),
    send: (op) => {
      if (op.kind === 'seat') {
        return guide(`/guide/seats/${op.pid}`, { method: 'PUT', body: { seat_number: op.seat } })
      }
      if (op.kind === 'check') {
        return guide('/guide/checks', { method: 'POST', body: { id: op.id, label: op.label, started_at: op.queued_at } })
      }
      return guide(`/guide/checks/${op.checkId}/marks/${op.pid}`, {
        method: 'PUT', body: { status: op.status, marked_at: op.marked_at },
      })
    },
    forget: () => forget('guide'),
  }
}

// Bulgarian text for the errors people can actually meet
export function errorText(error) {
  if (error.status === 0) return t('errOffline')
  if (error.status === 429) {
    const minutes = Math.max(1, Math.ceil(error.retryAfter / 60))
    return t('errTooMany', { min: minutes })
  }
  const known = {
    'Incorrect password': 'errPassword',
    'Seat is taken': 'errSeatTaken',
    'Choose a seat plan first': 'errChoosePlan',
    'No such seat in this plan': 'errNoSeat',
    'The trip is finished': 'errTripFinished',
    'The trip is over': 'errTripOver',
    'This link is no longer active': 'errLinkDead',
  }
  return t(known[error.message] || 'errGeneric')
}
