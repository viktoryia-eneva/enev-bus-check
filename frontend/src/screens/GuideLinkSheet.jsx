// The guide's link for one coach: make it, send it, stop it
import { useEffect, useState } from 'react'
import { errorText, officeApi } from '../api.js'
import { dateTime, longDate } from '../format.js'
import Icon from '../Icon.jsx'
import { t } from '../i18n.js'
import { Sheet, useToast } from '../ui.jsx'

export default function GuideLinkSheet({ bus, trip, onClose, onChanged }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  useEffect(() => setLink(null), [bus])

  async function create() {
    setBusy(true)
    try {
      const made = await officeApi.createGuideLink(bus.id)
      setLink(made)
      onChanged()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  async function revoke() {
    setBusy(true)
    try {
      await officeApi.revokeGuideLink(bus.id)
      toast(t('linkStopped'))
      onChanged()
      onClose()
    } catch (problem) {
      toast(errorText(problem), 'error')
    }
    setBusy(false)
  }

  async function share() {
    const text = t('linkShareText', { bus: bus.name, url: link.url })
    if (navigator.share) {
      try {
        await navigator.share({ title: 'ENEV Bus Check', text, url: link.url })
      } catch { /* closed by the user */ }
      return
    }
    await navigator.clipboard.writeText(link.url)
    toast(t('linkCopied'))
  }

  async function copy() {
    await navigator.clipboard.writeText(link.url)
    toast(t('linkCopied'))
  }

  const active = Boolean(bus?.guide_link_expires_at)

  return (
    <Sheet open={Boolean(bus)} onClose={onClose} title={bus ? t('linkTitle', { bus: bus.name }) : ''}>
      {!link && (
        <>
          <p className="sheet-text">
            {t('linkText1')}
          </p>
          <p className="sheet-text muted">
            {t('linkText2')}
            {active && t('linkReplaces')}
          </p>
          <NoReturnDate trip={trip} />
          <div className="sheet-actions">
            {active && <button type="button" className="button ghost-danger" disabled={busy} onClick={revoke}>{t('stopLink')}</button>}
            <button type="button" className="button primary" disabled={busy} onClick={create}>
              {t(active ? 'newLink' : 'createLink')}
            </button>
          </div>
        </>
      )}
      {link && (
        <>
          <p className="sheet-text">{t('linkSendNow')}</p>
          <p className="link-box">{link.url}</p>
          <p className="muted small">{t('worksUntil', { when: dateTime(link.expires_at) })}</p>
          <div className="sheet-actions">
            <button type="button" className="button" onClick={copy}><Icon name="copy" /> {t('copy')}</button>
            <button type="button" className="button primary" onClick={share}><Icon name="share" /> {t('send')}</button>
          </div>
        </>
      )}
    </Sheet>
  )
}

// With no return date in the Management System the trip counts as one day,
// so the link stops at midnight of the departure day. Said before it happens.
export function NoReturnDate({ trip }) {
  if (!trip || trip.return_date || trip.finished_at || trip.over) return null
  return (
    <p className="warning-note" role="note">
      {t('noReturnDate', { day: longDate(trip.departure_date) })}
    </p>
  )
}
