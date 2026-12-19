import { useCallback, useEffect, useMemo, useState } from 'react'
import { guideApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import { dateTime, shortDate } from '../format.js'
import { t } from '../i18n.js'
import { LangSwitch } from '../ui.jsx'
import Icon from '../Icon.jsx'

// The secret is after "#", so it never reaches any server log. It is kept
// for this tab only, so a refresh still works.
function guideToken() {
  const fromLink = location.hash.slice(1)
  if (fromLink) sessionStorage.setItem('bc_guide', fromLink)
  return fromLink || sessionStorage.getItem('bc_guide') || ''
}

export default function Guide() {
  const token = useMemo(guideToken, [])
  const api = useMemo(() => guideApi(token), [token])
  const [dead, setDead] = useState(!token)

  // Names and phones cannot be copied out of the guide's screen. A website
  // cannot block screenshots (only App Store / Play apps can), so every
  // screenshot carries the watermark below instead.
  useEffect(() => {
    const stop = (event) => {
      if (!event.target.closest?.('input')) event.preventDefault()
    }
    document.addEventListener('copy', stop)
    document.addEventListener('contextmenu', stop)
    document.documentElement.classList.add('no-copy')
    return () => {
      document.removeEventListener('copy', stop)
      document.removeEventListener('contextmenu', stop)
      document.documentElement.classList.remove('no-copy')
    }
  }, [])
  // A dead link also wipes the names and phones kept on this phone
  const onDeadLink = useCallback(() => {
    api.forget()
    setDead(true)
  }, [api])

  if (dead) {
    return (
      <section className="screen login">
        <div className="login-mark" aria-hidden="true">
          <span className="route-line" />
          <Icon name="bus" size={30} />
          <span className="route-line dashed" />
        </div>
        <p className="eyebrow">{t('guideEyebrow')}</p>
        <h1 className="display">{t('linkDeadTitle')}</h1>
        <p className="lede">{t('linkDeadText')}</p>
        <LangSwitch />
      </section>
    )
  }

  return (
    <BusScreen api={api} onDeadLink={onDeadLink} boardingOnly
      header={(view) => (
        <>
          <BusHeader view={view} eyebrow={t('guideEyebrow')} />
          {view && <Watermark text={`ENEV · ${view.bus.name} · ${shortDate(view.trip.departure_date)}`} />}
          {view?.link_expires_at && (
            <p className="muted small guide-note">{t('linkWorksUntil', { when: dateTime(view.link_expires_at) })}</p>
          )}
        </>
      )} />
  )
}

// Faint repeated text over the whole screen: a screenshot shows which bus
// and trip it came from
function Watermark({ text }) {
  return (
    <div className="watermark" aria-hidden="true">
      {Array.from({ length: 60 }, (_, index) => <span key={index}>{text}</span>)}
    </div>
  )
}
