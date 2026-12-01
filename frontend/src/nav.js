// A tiny router: real URLs (so the phone's back gesture works) and a
// sliding view transition in the direction the user moves.
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'

const listeners = new Set()

// Returns the transition, or null when the browser has none (then the
// update simply happens at once)
export function withTransition(update, direction) {
  if (!document.startViewTransition) {
    flushSync(update)
    return null
  }
  try {
    return document.startViewTransition({ update: () => flushSync(update), types: direction ? [direction] : [] })
  } catch {
    // Older engines take only a callback
    return document.startViewTransition(() => flushSync(update))
  }
}

function emit() {
  for (const listener of listeners) listener(location.pathname)
}

export function go(path, direction = 'forward') {
  if (path === location.pathname) return
  withTransition(() => {
    history.pushState({ depth: (history.state?.depth || 0) + 1 }, '', path)
    emit()
  }, direction)
}

export function back(fallback = '/') {
  if (history.state?.depth > 0) {
    history.back()
  } else {
    withTransition(() => {
      history.replaceState({ depth: 0 }, '', fallback)
      emit()
    }, 'backward')
  }
}

window.addEventListener('popstate', () => withTransition(emit, 'backward'))

export function usePath() {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    listeners.add(setPath)
    return () => listeners.delete(setPath)
  }, [])
  return path
}
