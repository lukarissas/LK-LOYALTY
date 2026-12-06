import { CustomerPortal } from './CustomerPortal'
import { useEffect, useRef, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { cardLink, readCardToken } from './cardCode'

type NFCWriter = {
  write(message: { records: { recordType: 'url'; data: string }[] }, options: {
    overwrite: boolean
    signal: AbortSignal
  }): Promise<void>
}

export function ContactlessCard({ code }: { code: string }) {
  const target = cardLink(window.location.href, code)
  const [message, setMessage] = useState('')
  const [writing, setWriting] = useState(false)
  const activeWrite = useRef<AbortController | null>(null)
  const NFCReader = (window as Window & { NDEFReader?: new () => NFCWriter }).NDEFReader
  const canWrite = window.isSecureContext && typeof NFCReader === 'function'

  useEffect(() => () => activeWrite.current?.abort(), [])

  async function writeTag() {
    if (!canWrite || !NFCReader || activeWrite.current) return
    const controller = new AbortController()
    activeWrite.current = controller
    setWriting(true)
    setMessage('Acerca una etiqueta NFC vacía al teléfono.')
    const timer = window.setTimeout(() => controller.abort(), 30000)
    try {
      await new NFCReader().write({ records: [{ recordType: 'url', data: target }] }, {
        overwrite: false,
        signal: controller.signal,
      })
      setMessage('Etiqueta grabada. Acércala de nuevo para comprobar que abre la tarjeta.')
    } catch {
      setMessage(controller.signal.aborted
        ? 'Grabación cancelada o tiempo agotado.'
        : 'No se pudo grabar. Revisa el permiso NFC y usa una etiqueta vacía.')
    } finally {
      window.clearTimeout(timer)
      activeWrite.current = null
      setWriting(false)
    }
  }

  return <div>
    <h3>Tarjeta para etiqueta NFC</h3>
    <label>Enlace para grabar <input readOnly value={target} onFocus={event => event.currentTarget.select()} /></label>
    <div className="actions">
      <button type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(target)
          setMessage('Enlace copiado.')
        } catch {
          setMessage('Selecciona el enlace y cópialo manualmente.')
        }
      }}>Copiar enlace NFC</button>
      <a className="button" href={target} target="_blank" rel="noopener noreferrer">Abrir tarjeta web</a>
      {canWrite && <button type="button" disabled={writing} onClick={writeTag}>Grabar etiqueta NFC</button>}
      {writing && <button type="button" onClick={() => activeWrite.current?.abort()}>Cancelar grabación</button>}
    </div>
    {!canWrite && <p>Usa el enlace para grabar un registro URL con una app de escritura NFC.</p>}
    <p role="status">{message}</p>
  </div>
}

type CardBrand = { name: string; color: string; logo: string; title: string; message: string }

export function ContactlessCardPage({ code, portal }: { code: string; portal?: string | null }) {
  const [image, setImage] = useState('')
  const [brand, setBrand] = useState<CardBrand | null>(null)
  const [wallets, setWallets] = useState({ apple: false, google: false })
  const [walletMessage, setWalletMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const token = readCardToken(code)
  const project = import.meta.env.VITE_LOYALTY_SUPABASE_URL?.trim()
  const endpoint = project ? project.replace(/\/$/, '') + '/functions/v1/loyalty-wallet' : ''

  useEffect(() => {
    if (!endpoint || !token) return
    const controller = new AbortController()
    fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'availability', token }), signal: controller.signal,
    }).then(async response => {
      if (response.ok) {
        const data = await response.json()
        if (!controller.signal.aborted) setWallets({ apple: data.apple === true, google: data.google === true })
      }
    }).catch(() => {})
    return () => controller.abort()
  }, [endpoint, token])

  useEffect(() => {
    const key = import.meta.env.VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY?.trim()
    if (!project || !key || !token) return
    const controller = new AbortController()
    const client = createClient(project, key, { auth: { persistSession: false, autoRefreshToken: false, storageKey: "lk-loyalty-public-card" } })
    void client.rpc('loyalty_card_brand', { p_token: token }).abortSignal(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setBrand(data)
    })
    return () => controller.abort()
  }, [project, token])

  async function saveGoogle() {
    setSaving(true)
    setWalletMessage('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'google', token }),
      })
      if (!response.ok) throw Error()
      const data = await response.json()
      const url = new URL(data.url)
      if (url.origin !== 'https://pay.google.com' || !url.pathname.startsWith('/gp/v/save/')) throw Error()
      window.location.assign(url.href)
    } catch {
      setWalletMessage('No se pudo abrir Google Wallet. Puedes mostrar el QR de esta página.')
    } finally {
      setSaving(false)
    }
  }
  useEffect(() => {
    let active = true
    import('qrcode').then(({ toDataURL }) => toDataURL(code, { width: 256, margin: 4 }))
      .then(url => { if (active) setImage(url) })
      .catch(() => {})
    return () => { active = false }
  }, [code])

  return <main className="main">
    <section className="panel loyalty-wallet-card" style={brand ? { borderTop: "4px solid " + brand.color } : undefined}>
      <h1 className="brand"><img className="brand-mark" src={brand?.logo || import.meta.env.BASE_URL + 'lk-logo.png'} alt="" width="38" height="38" referrerPolicy="no-referrer" /> {brand?.title || brand?.name || "Tarjeta LK LOYALTY"}</h1>
      {brand?.message && <p>{brand.message}</p>}
      <p>Muestra el QR o el código al personal del negocio.</p>
      {image && <img src={image} width="256" height="256" alt="QR de la tarjeta LK LOYALTY" />}
      <div className="actions">
        {image && <a className="button" href={image} download="mi-tarjeta-loyalty.png">Guardar imagen del QR</a>}
        {wallets.apple && <form action={endpoint} method="post">
          <input type="hidden" name="action" value="apple" />
          <input type="hidden" name="token" value={token ?? ''} />
          <button className="primary" type="submit">Añadir a Apple Wallet</button>
        </form>}
        {wallets.google && <button className="primary" type="button" disabled={saving} onClick={saveGoogle}>Añadir a Google Wallet</button>}
      </div>
      {walletMessage && <p role="status">{walletMessage}</p>}
      <details><summary>Ver código de tarjeta</summary>
        <label>Código <input value={code} readOnly onFocus={event => event.currentTarget.select()} /></label>
      </details>
    </section>
    {project && token && portal && <CustomerPortal project={project} token={token} portal={portal} />}
  </main>
}
