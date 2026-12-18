// Working without internet in the coach.
//
// 1. The last data seen is kept on the phone (localStorage), so screens
//    open even with no signal.
// 2. Every change (seat, new check, mark) goes into an outbox first and is
//    sent from there, in order. With no signal it simply waits; it is sent
//    as soon as the phone is online again. Marks carry the time they were
//    made, so a late mark never overwrites a newer one on the server.
import { useEffect, useState, useSyncExternalStore } from 'react'

const CACHE = 'bc_cache:'
const OUTBOX = 'bc_outbox:'

// ---- last data seen ----------------------------------------------------

export function remember(key, data) {
  try {
    localStorage.setItem(CACHE + key, JSON.stringify({ at: Date.now(), data }))
  } catch { /* storage full: the app still works online */ }
}

export function recall(key) {
  try {
    return JSON.parse(localStorage.getItem(CACHE + key))
  } catch {
    return null
  }
}

// Personal data must not stay behind after logout or a dead guide link
export function forget(prefix) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(CACHE + prefix) || key === OUTBOX + prefix) localStorage.removeItem(key)
  }
}

// ---- outbox --------------------------------------------------------------

const outboxes = new Map()

class Outbox {
  constructor(key) {
    this.key = OUTBOX + key
    this.listeners = new Set()
    this.sending = false
    this.ops = this.read()
  }

  read() {
    try {
      return JSON.parse(localStorage.getItem(this.key)) || []
    } catch {
      return []
    }
  }

  write() {
    localStorage.setItem(this.key, JSON.stringify(this.ops))
    this.snapshot = { count: this.ops.length, sending: this.sending }
    for (const listener of this.listeners) listener()
  }

  add(op) {
    this.ops = [...this.ops, { ...op, queued_at: new Date().toISOString() }]
    this.write()
  }

  // Sends the queue in order. Stops at the first network failure and keeps
  // the rest; a change the server refuses is dropped and reported.
  async flush(send, onRefused) {
    if (this.sending || this.ops.length === 0) return
    this.sending = true
    this.write()
    try {
      while (this.ops.length) {
        const op = this.ops[0]
        try {
          await send(op)
        } catch (error) {
          if (error.status === 0 || error.status === 401 || error.status >= 500) break
          onRefused?.(op, error)
        }
        this.ops = this.ops.slice(1)
        this.write()
      }
    } finally {
      this.sending = false
      this.write()
    }
  }

  subscribe = (listener) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => {
    this.snapshot ??= { count: this.ops.length, sending: this.sending }
    return this.snapshot
  }
}

export function outbox(key) {
  if (!outboxes.has(key)) outboxes.set(key, new Outbox(key))
  return outboxes.get(key)
}

export function useOutbox(box) {
  return useSyncExternalStore(box.subscribe, box.getSnapshot)
}

// Puts changes that are still waiting on top of what the server sent, so
// a refresh never makes them flicker away
export function withPending(view, ops, busId) {
  if (!view || ops.length === 0) return view
  let passengers = view.passengers
  let checks = view.checks
  for (const op of ops) {
    if (op.busId !== busId) continue
    if (op.kind === 'seat') {
      passengers = passengers.map((p) => {
        if (p.id === op.pid) return { ...p, seat: op.seat }
        if (op.seat != null && p.seat === op.seat) return { ...p, seat: null }
        return p
      })
    } else if (op.kind === 'check' && !checks.some((c) => c.id === op.id)) {
      checks = [{ id: op.id, label: op.label, started_at: op.queued_at, made_by: op.who, marks: {} }, ...checks]
    } else if (op.kind === 'mark') {
      checks = checks.map((c) => {
        if (c.id !== op.checkId) return c
        const old = c.marks[op.pid]
        if (old && old.marked_at > op.marked_at) return c
        return { ...c, marks: { ...c.marks, [op.pid]: { status: op.status, marked_by: op.who, marked_at: op.marked_at } } }
      })
    }
  }
  return { ...view, passengers, checks }
}

// Calls reload when a slow answer from a waking server finally arrives
export function useFresh(reload) {
  useEffect(() => {
    window.addEventListener('bc:fresh', reload)
    return () => window.removeEventListener('bc:fresh', reload)
  }, [reload])
}

// ---- online or not -----------------------------------------------------

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
