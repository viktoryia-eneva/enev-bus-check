// One bus's data, kept fresh: loads it, refreshes every few seconds (so the
// office sees the guide's marks live and the other way round) and sends
// changes through the outbox, so they also work with no signal.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorText } from './api.js'
import { t } from './i18n.js'
import { outbox, useOutbox, withPending } from './offline.js'
import { useToast } from './ui.jsx'

const REFRESH_MS = 4000

export function useBus(api, { onDeadLink, onView } = {}) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [savedAt, setSavedAt] = useState(null)
  const [waking, setWaking] = useState(false)
  const toast = useToast()
  const box = useMemo(() => outbox(api.key), [api.key])
  const queue = useOutbox(box)
  const busy = useRef(false)

  const load = useCallback(async () => {
    try {
      const data = await api.load()
      setView(withPending(data, box.ops, data.bus.id))
      setSavedAt(data.savedAt ?? null)
      setWaking(Boolean(data.waking))
      onView?.(data)
      setError('')
    } catch (problem) {
      if (problem.status === 401 && onDeadLink) onDeadLink()
      else setError(errorText(problem))
    }
  }, [api, box, onDeadLink, onView])

  // Send what is waiting, then show the server's view of it
  const sync = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      await box.flush(api.send, (op, problem) => toast(refusedText(op, problem), 'error'))
      await load()
    } finally {
      busy.current = false
    }
  }, [api, box, load, toast])

  useEffect(() => {
    sync()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') sync()
    }, REFRESH_MS)
    window.addEventListener('online', sync)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', sync)
    }
  }, [sync])

  // The screen shows a change at once; the outbox sends it
  const change = useCallback((ops, nextView) => {
    setView(nextView)
    for (const op of ops) box.add({ ...op, who: api.who, busId: nextView.bus.id })
    sync()
  }, [api.who, box, sync])

  return { view, error, savedAt, waking, queue, change, load }
}

// A new check (headcount) made on this phone; it gets its id here so it
// works offline too
export function newCheck(label, who) {
  return { id: crypto.randomUUID(), label, started_at: new Date().toISOString(), made_by: who, marks: {} }
}

// Marks a person as here (green) or not (red) in a check. With no check yet,
// the first one ("Тръгване") is started on the way.
export function presenceChange(view, check, pid, here, who) {
  const ops = []
  let checks = view.checks
  let target = check
  if (!target) {
    target = newCheck(t('quickLabels')[0], who)
    ops.push({ kind: 'check', id: target.id, label: target.label })
    checks = [target, ...checks]
  }
  const status = here ? 'present' : 'absent'
  const markedAt = new Date().toISOString()
  ops.push({ kind: 'mark', checkId: target.id, pid, status, marked_at: markedAt })
  const updated = {
    ...target,
    marks: { ...target.marks, [pid]: { status, marked_by: who, marked_at: markedAt } },
  }
  if (navigator.vibrate) navigator.vibrate(here ? 10 : [10, 40, 10])
  return {
    ops,
    nextView: { ...view, checks: checks.map((c) => (c.id === target.id ? updated : c)) },
    checkId: target.id,
  }
}

function refusedText(op, problem) {
  const what = t(op.kind === 'seat' ? 'whatSeat' : op.kind === 'check' ? 'whatCheck' : 'whatMark')
  return t('refused', { what, why: errorText(problem) })
}
