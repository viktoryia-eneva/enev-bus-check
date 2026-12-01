import { useEffect, useState } from 'react'
import { busApi, session } from './api.js'
import { outbox } from './offline.js'
import { usePath } from './nav.js'
import { useLang } from './i18n.js'
import { ToastProvider } from './ui.jsx'
import Login from './screens/Login.jsx'
import Trips from './screens/Trips.jsx'
import Trip from './screens/Trip.jsx'
import OfficeBus from './screens/OfficeBus.jsx'
import Guide from './screens/Guide.jsx'

function OfficeApp() {
  const path = usePath()
  const [loggedIn, setLoggedIn] = useState(Boolean(session.token()))

  // Changes waiting in the outbox are sent from any screen, not only the bus
  useEffect(() => {
    if (!loggedIn) return
    const send = busApi(0).send
    const flush = () => outbox('office').flush(send)
    flush()
    const timer = setInterval(flush, 15000)
    window.addEventListener('online', flush)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', flush)
    }
  }, [loggedIn])

  useEffect(() => {
    const onLogout = () => setLoggedIn(false)
    window.addEventListener('bc:logout', onLogout)
    return () => window.removeEventListener('bc:logout', onLogout)
  }, [])

  if (!loggedIn) return <Login onDone={() => setLoggedIn(true)} />

  const trip = /^\/trip\/(\d+)$/.exec(path)
  if (trip) return <Trip key={trip[1]} tripId={Number(trip[1])} />
  const bus = /^\/bus\/(\d+)$/.exec(path)
  if (bus) return <OfficeBus key={bus[1]} busId={Number(bus[1])} />
  return <Trips />
}

export default function App() {
  // A guide link opens only the guide screen, never the office app
  const isGuide = location.pathname === '/g'
  // A new language redraws every screen with the new texts
  const lang = useLang()
  return (
    <ToastProvider>
      <main className="app" key={lang}>{isGuide ? <Guide /> : <OfficeApp />}</main>
    </ToastProvider>
  )
}
