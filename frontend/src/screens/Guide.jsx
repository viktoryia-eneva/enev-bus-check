import { useCallback, useMemo, useState } from 'react'
import { guideApi } from '../api.js'
import BusScreen, { BusHeader } from '../BusScreen.jsx'
import { dateTime } from '../format.js'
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
        <p className="eyebrow">ENEV · ГИД</p>
        <h1 className="display">Линкът вече не работи</h1>
        <p className="lede">Екскурзията е приключила или офисът е изпратил нов линк. Поискай нов линк от ENEV.</p>
      </section>
    )
  }

  return (
    <BusScreen api={api} onDeadLink={onDeadLink}
      header={(view) => (
        <>
          <BusHeader view={view} eyebrow="ENEV · ГИД" />
          {view?.link_expires_at && (
            <p className="muted small guide-note">Линкът работи до {dateTime(view.link_expires_at)}</p>
          )}
        </>
      )} />
  )
}
