// "Seat everyone automatically": puts the people without a seat on the free
// seats, so the office only moves a few by hand afterwards.
//
// People of one booking sit together. The screen does not know bookings,
// only the booking's phone, so the same phone means the same group. Bigger
// groups go first, so they still find seats side by side:
//   - a pair gets two seats on one side of the aisle (1-2, 3-4, ...),
//   - a bigger group gets a run of seats in a row and the rows after it,
//   - when no such run is left, the group takes the first free seats.

export function autoSeat(passengers, plan) {
  const taken = new Set(passengers.filter((p) => p.seat != null).map((p) => p.seat))
  const free = plan.rows.flat().filter((cell) => Number.isInteger(cell) && !taken.has(cell))
    .sort((a, b) => a - b)

  const groups = new Map()
  for (const p of passengers) {
    if (p.seat != null) continue
    const key = p.phone.replace(/\D/g, '') || `person-${p.id}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(p)
  }
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length
    || a[0].full_name.localeCompare(b[0].full_name, 'bg'))

  const placed = []
  for (const group of ordered) {
    const seats = findRun(free, group.length) ?? free.slice(0, group.length)
    group.slice(0, seats.length).forEach((p, i) => {
      placed.push({ pid: p.id, seat: seats[i] })
      free.splice(free.indexOf(seats[i]), 1)
    })
    if (free.length === 0) break
  }
  return placed
}

// The first run of `size` seats with numbers one after another; a pair
// starts on an odd number, so both sit on the same side of the aisle
function findRun(free, size) {
  if (size < 2) return null
  for (let i = 0; i + size <= free.length; i++) {
    if (size === 2 && free[i] % 2 === 0) continue
    const run = free.slice(i, i + size)
    if (run.every((n, k) => n === run[0] + k)) return run
  }
  return null
}
