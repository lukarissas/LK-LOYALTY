import { useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

import { cardPrefix, readCardToken } from './cardCode'
import { ContactlessCard } from './ContactlessCard'

export function CustomerCard({ client, businessId, customer }: {
  client: SupabaseClient
  businessId: string
  customer: { id: string; display_name: string }
}) {
  const [card, setCard] = useState<{ code: string; image: string } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  async function change(revoke: boolean) {
    if (pending.current) return
    const prompt = revoke ? '¿Invalidar la tarjeta de este cliente?' :
      '¿Emitir una tarjeta? Si el cliente ya tiene una, su código anterior dejará de funcionar.'
    if (!window.confirm(prompt)) return

    pending.current = true
    setBusy(true)
    setMessage('')
    setCard(null)
    try {
      const result = await client.rpc('loyalty_replace_customer_card', {
        p_business: businessId,
        p_customer: customer.id,
        p_revoke: revoke,
      })
      if (result.error) throw Error('No se pudo confirmar la operación de la tarjeta.')
      if (revoke) {
        setMessage('Tarjeta revocada.')
        return
      }
      const code = cardPrefix + result.data
      if (!readCardToken(code)) throw Error('No se pudo obtener el código emitido.')
      try {
        const { toDataURL } = await import('qrcode')
        setCard({ code, image: await toDataURL(code, { width: 256, margin: 4 }) })
        setMessage('Tarjeta emitida. Descarga el QR antes de salir de esta vista.')
      } catch {
        setCard({ code, image: '' })
        setMessage('Tarjeta emitida. Puedes copiar el código de forma manual.')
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
      <button className="primary" type="button" disabled={busy} onClick={() => change(false)}>Emitir o reemplazar QR</button>
      <button className="danger" type="button" disabled={busy} onClick={() => change(true)}>Revocar tarjeta</button>
    </div>
    <p role="status">{message}</p>
    {card && <div>
      {card.image && <div className="qr-preview">
        <img src={card.image} width="256" height="256" alt="Código QR de la tarjeta LK LOYALTY" />
        <a className="button" href={card.image} download="tarjeta-lk-loyalty.png">Descargar QR</a>
      </div>}
      <label>Código de tarjeta <input value={card.code} readOnly onFocus={event => event.currentTarget.select()} /></label>
      <ContactlessCard code={card.code} />
    </div>}
  </section>
}
