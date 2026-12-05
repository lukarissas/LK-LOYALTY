import { useEffect, useRef, useState } from 'react'
import { cardLink } from './cardCode'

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

export function ContactlessCardPage({ code }: { code: string }) {
  const [image, setImage] = useState('')
  useEffect(() => {
    let active = true
    import('qrcode').then(({ toDataURL }) => toDataURL(code, { width: 256, margin: 4 }))
      .then(url => { if (active) setImage(url) })
      .catch(() => {})
    return () => { active = false }
  }, [code])

  return <main className="main">
    <section className="panel">
      <h1 className="brand"><img className="brand-mark" src={import.meta.env.BASE_URL + 'lk-logo.png'} alt="" width="38" height="38" /> Tarjeta LK LOYALTY</h1>
      <p>Muestra el QR o el código al personal del negocio.</p>
      {image && <img src={image} width="256" height="256" alt="QR de la tarjeta LK LOYALTY" />}
      <label>Código de tarjeta <input value={code} readOnly onFocus={event => event.currentTarget.select()} /></label>
    </section>
  </main>
}
