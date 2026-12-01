// Talks to the ENEV Bus Check API. The office uses a login token; a guide
// uses the secret from the link. Nothing else is stored on the phone.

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

// GET answers are remembered, so with no signal the last ones are shown
async function remembered(key, load) {
  try {
    const data = await load()
    remember(key, data)
    return data
  } catch (error) {
    const saved = error.status === 0 && recall(key)
    if (saved) {
      return Array.isArray(saved.data)
        ? Object.assign([...saved.data], { savedAt: saved.at })
        : { ...saved.data, savedAt: saved.at }
    }
    throw error
  }
}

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
  trips: (finished) => office(`/trips?finished=${finished}`),
  trip: (id) => office(`/trips/${id}`),
  finishTrip: (id) => office(`/trips/${id}/finish`, { method: 'POST' }),
  reopenTrip: (id) => office(`/trips/${id}/finish`, { method: 'DELETE' }),
  layouts: () => office('/layouts'),
  chooseLayout: (busId, layoutId) =>
    office(`/buses/${busId}/layout`, { method: 'PUT', body: { layout_id: layoutId } }),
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
  if (error.status === 0) return 'Няма връзка с интернет. Опитай пак след малко.'
  if (error.status === 429) {
    const minutes = Math.max(1, Math.ceil(error.retryAfter / 60))
    return `Твърде много грешни опити. Опитай пак след ${minutes} мин.`
  }
  const known = {
    'Incorrect password': 'Грешна парола.',
    'Seat is taken': 'Това място вече е заето.',
    'Choose a seat plan first': 'Първо избери схема на автобуса.',
    'No such seat in this plan': 'Няма такова място в схемата.',
    'The trip is finished': 'Екскурзията е приключена.',
    'The trip is too long ago': 'Екскурзията е твърде отдавна.',
    'This link is no longer active': 'Линкът вече не е активен.',
  }
  return known[error.message] || 'Нещо се обърка. Опитай пак.'
}
