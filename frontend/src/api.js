// Talks to the ENEV Bus Check API. The office uses a login token; a guide
// uses the secret from the link. Nothing else is stored on the phone.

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

function office(path, options = {}) {
  return request(path, {
    ...options,
    headers: { Authorization: `Bearer ${session.token()}` },
  }).catch((error) => {
    if (error.status === 401) {
      session.clear()
      window.dispatchEvent(new Event('bc:logout'))
    }
    throw error
  })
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

// The bus screen works the same for the office and the guide
export function busApi(busId) {
  return {
    who: 'office',
    load: () => office(`/buses/${busId}`),
    setSeat: (pid, seat) =>
      office(`/buses/${busId}/seats/${pid}`, { method: 'PUT', body: { seat_number: seat } }),
    createCheck: (check) => office(`/buses/${busId}/checks`, { method: 'POST', body: check }),
    mark: (checkId, pid, status) =>
      office(`/checks/${checkId}/marks/${pid}`, {
        method: 'PUT',
        body: { status, marked_at: new Date().toISOString() },
      }),
  }
}

// ---- guide ---------------------------------------------------------------

export function guideApi(token) {
  const headers = { 'X-Guide-Token': token }
  const guide = (path, options = {}) => request(path, { ...options, headers })
  return {
    who: 'guide',
    load: () => guide('/guide/bus'),
    setSeat: (pid, seat) =>
      guide(`/guide/seats/${pid}`, { method: 'PUT', body: { seat_number: seat } }),
    createCheck: (check) => guide('/guide/checks', { method: 'POST', body: check }),
    mark: (checkId, pid, status) =>
      guide(`/guide/checks/${checkId}/marks/${pid}`, {
        method: 'PUT',
        body: { status, marked_at: new Date().toISOString() },
      }),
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
