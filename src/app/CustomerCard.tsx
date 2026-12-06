import { useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

import { cardLink, cardPrefix, readCardToken } from './cardCode'
import { ContactlessCard } from './ContactlessCard'

export function CustomerCard({ client, businessId, customer, canManage }: {
  client: SupabaseClient
  businessId: string
  canManage: boolean
  customer: { id: string; display_name: string }
}) {
  const [card, setCard] = useState<{ code: string; image: string; target: string } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  async function change(action: 'issue' | 'replace' | 'revoke') {
    if (pending.current) return
    if (action !== 'issue' && !window.confirm(action === 'revoke'
      ? '¿Invalidar la tarjeta de este cliente?'
      : '¿Reemplazar la tarjeta? Su código anterior dejará de funcionar.')) return

    pending.current = true
    setBusy(true)
    setMessage('')
    setCard(null)
    try {
      const args = { p_business: businessId, p_customer: customer.id }
      const result = action === 'revoke'
        ? await client.rpc('loyalty_replace_customer_card', { ...args, p_revoke: true })
        : await client.rpc('loyalty_issue_card_with_portal', { ...args, p_replace: action === 'replace' })
      if (result.error) throw Error('No se pudo confirmar la operación de la tarjeta.')
      if (action === 'revoke') {
        setMessage('Tarjeta revocada.')
        return
      }
      if (action === 'issue' && !result.data) {
        setMessage(canManage ? 'Ya tiene tarjeta. Puedes reemplazarla en Administrar tarjeta.' : 'El cliente ya tiene una tarjeta activa.')
        return
      }
      const code = cardPrefix + result.data?.token
      if (!readCardToken(code) || typeof result.data?.portal !== 'string') throw Error('No se pudo obtener el código emitido.')
      const target = cardLink(window.location.href, code, result.data.portal)
      try {
        const { toDataURL } = await import('qrcode')
        setCard({ code, target, image: await toDataURL(target, { width: 256, margin: 4 }) })
        setMessage('Listo. Pide al cliente que escanee el QR con su celular.')
      } catch {
        setCard({ code, target, image: '' })
        setMessage('Tarjeta emitida. Comparte el enlace con el cliente.')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo confirmar la operación de la tarjeta.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <section className="panel">
    <h2>Tarjeta de {customer.display_name}</h2>
    <div className="actions">
      <button className="primary" type="button" disabled={busy || Boolean(card)} onClick={() => change('issue')}>Generar tarjeta</button>

    </div>
    <p role="status">{message}</p>
    {card && <div>
      {card.image && <div className="qr-preview">
        <img src={card.image} width="256" height="256" alt="Escanea para guardar tu tarjeta LK LOYALTY" />

      </div>}
      <a className="button" href={card.target} target="_blank" rel="noopener noreferrer">Abrir tarjeta del cliente</a>
      <details><summary>Más opciones de tarjeta</summary>
        <label>Enlace privado de la tarjeta <input value={card.target} readOnly onFocus={event => event.currentTarget.select()} /></label>
        <ContactlessCard code={card.code} />
      </details>
    </div>}
    {canManage && <details><summary>Administrar tarjeta</summary>
      <div className="actions">
        <button type="button" disabled={busy} onClick={() => change('replace')}>Reemplazar tarjeta</button>
        <button className="danger" type="button" disabled={busy} onClick={() => change('revoke')}>Revocar tarjeta</button>
      </div>
    </details>}
  </section>
}
