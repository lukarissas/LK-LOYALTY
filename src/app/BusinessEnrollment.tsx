import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cardLink, cardPrefix } from './cardCode'
import { ContactlessCardPage } from './ContactlessCard'

type Enrollment = { code: string; active: boolean }
const enrollmentHash = /^#registro=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

export function enrollmentCode(fragment: string) {
  return enrollmentHash.exec(fragment)?.[1] ?? null
}

export function BusinessEnrollment({ client, businessId }: { client: SupabaseClient; businessId: string }) {
  const [link, setLink] = useState<Enrollment | null | undefined>(undefined)
  const pauseDialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const [image, setImage] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const target = link?.active ? new URL('#registro=' + link.code, window.location.origin + '/loyalty/').href : ''

  useEffect(() => {
    let live = true
    client.rpc('loyalty_manage_enrollment', { p_business: businessId }).then(({ data, error }) => {
      if (!live) return
      setLink(data?.[0] ?? null)
      if (error) setMessage('No se pudo consultar el QR del negocio.')
    })
    return () => { live = false }
  }, [businessId, client])

  useEffect(() => {
    let live = true
    setImage('')
    if (target) import('qrcode').then(({ toDataURL }) => toDataURL(target, { width: 512, margin: 4 }))
      .then(qr => { if (live) setImage(qr) })
      .catch(() => { if (live) setMessage('No se pudo generar la imagen. Puedes compartir el enlace.') })
    return () => { live = false }
  }, [target])

  async function change(active: boolean) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await client.rpc('loyalty_manage_enrollment', { p_business: businessId, p_active: active })
      if (error || !data?.[0]) throw Error()
      setLink(data[0])
      setMessage(active ? 'Registro abierto.' : 'Registro pausado.')
    } catch {
      setMessage('No se pudo cambiar el estado del registro.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel loyalty-wallet-card">
    <h2>QR de registro del negocio</h2>
    <p>Coloca este QR en tu local para que cada cliente cree su propia tarjeta.</p>
    {link !== undefined && <>
      <span className="enrollment-status">{link?.active ? 'Registro abierto' : link ? 'Registro pausado' : 'QR sin generar'}</span>
      <ol className="enrollment-steps" aria-label="Pasos para compartir el QR">
        <li aria-current={!link?.active ? 'step' : undefined}>Activar registro</li>
        <li aria-current={link?.active ? 'step' : undefined}>Compartir QR</li>
      </ol>
    </>}
    {link === undefined ? <p role="status">Cargando QR…</p> : !link?.active &&
      <button type="button" className="primary" disabled={busy} onClick={() => void change(true)}>
        {link ? 'Reabrir registro' : 'Generar QR del negocio'}
      </button>}
    {target && <>
      {image && <img src={image} width={240} height={240} alt="QR de registro del negocio" />}
      <div className="actions">
        {image && <a className="button primary" href={image} download="qr-registro-loyalty.png">Descargar QR</a>}
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(target); setMessage('Enlace copiado.') }
          catch { setMessage('Abre «Ver enlace de registro» para copiarlo manualmente.') }
        }}>Copiar enlace</button>
      </div>
      <details>
        <summary>Ver enlace de registro</summary>
        <label>Enlace de registro <input value={target} readOnly onFocus={event => event.currentTarget.select()} /></label>
      </details>
      <button type="button" disabled={busy} onClick={() => pauseDialog.current?.showModal()}>Pausar registro</button>
      <dialog ref={pauseDialog} className="panel enrollment-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
        <h3 id={titleId}>¿Pausar el registro por QR?</h3>
        <p id={descriptionId}>El enlace dejará de aceptar registros hasta que lo reabras. Las tarjetas existentes seguirán disponibles.</p>
        <form method="dialog" className="actions">
          <button autoFocus>Cancelar</button>
          <button type="button" className="primary" disabled={busy} onClick={() => {
            pauseDialog.current?.close()
            void change(false)
          }}>Pausar registro</button>
        </form>
      </dialog>
    </>}
    <p role="status">{message}</p>
  </section>
}

export function EnrollmentPage({ client, link }: { client: SupabaseClient; link: string }) {
  const [business, setBusiness] = useState<string | null | undefined>(undefined)
  const [token] = useState(() => crypto.randomUUID())
  const [portal] = useState(() => crypto.randomUUID())
  const [card, setCard] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let live = true
    client.rpc('loyalty_registration_business', { p_link: link }).then(({ data, error }) => {
      if (live) setBusiness(error ? null : data)
    })
    return () => { live = false }
  }, [client, link])

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    const phone = String(data.get('phone')).trim().replace(/[\s()-]/g, '')
    if (!name || !/^\+?\d{7,15}$/.test(phone)) {
      setMessage('Escribe tu nombre y un teléfono válido.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { data: registered, error } = await client.rpc('loyalty_register_with_portal', {
        p_link: link, p_name: name, p_phone: phone, p_token: token, p_portal: portal,
      })
      if (error) throw Error('Intenta nuevamente en unos segundos.')
      if (registered !== true) throw Error('No pudimos crear la tarjeta. Si ya te registraste, pide ayuda en Caja.')
      const code = cardPrefix + token
      window.history.replaceState(null, '', cardLink(window.location.href, code, portal))
      setCard(code)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo confirmar tu registro. Intenta de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  if (card) return <ContactlessCardPage code={card} portal={portal} />
  return <main className="main"><section className="panel loyalty-wallet-card">
    <h1 className="brand"><img className="brand-mark" src={import.meta.env.BASE_URL + 'lk-logo.png'} alt="" width="38" height="38" />{business || 'LK LOYALTY'}</h1>
    {business === undefined ? <p role="status">Cargando registro…</p> : !business
      ? <p>Este registro no está disponible. Consulta en Caja.</p>
      : <><p>Crea tu tarjeta de fidelización y muéstrala cuando vuelvas.</p>
        <form className="loyalty-form" onSubmit={register}>
          <label>Nombre <input name="name" autoComplete="name" maxLength={120} required disabled={busy} /></label>
          <label>Teléfono <input name="phone" type="tel" autoComplete="tel" maxLength={40} required disabled={busy} /></label>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Creando tarjeta…' : 'Crear mi tarjeta'}</button>
        </form>
      </>}
    <p role="status">{message}</p>
  </section></main>
}
