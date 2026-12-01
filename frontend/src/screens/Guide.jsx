import { useCallback, useMemo, useState } from 'react'
import { guideApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import { dateTime } from '../format.js'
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
    <BusScreen api={api} onDeadLink={onDeadLink}
      header={(view) => (
        <>
          <BusHeader view={view} eyebrow={t('guideEyebrow')} />
          {view?.link_expires_at && (
            <p className="muted small guide-note">{t('linkWorksUntil', { when: dateTime(view.link_expires_at) })}</p>
          )}
        </>
      )} />
  )
}
