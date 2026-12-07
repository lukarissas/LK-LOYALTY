import { useEffect, useRef, useState } from 'react'
import type { IScannerControls } from '@zxing/browser'
import { readCardToken } from './cardCode'

export function CardCamera({ onCard, disabled }: { onCard: (code: string) => void; disabled: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const capture = useRef<{ controls?: IScannerControls } | null>(null)
  const [active, setActive] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => () => {
    const current = capture.current
    capture.current = null
    current?.controls?.stop()
  }, [])

  function close() {
    const current = capture.current
    capture.current = null
    current?.controls?.stop()
    setActive(false)
  }

  async function open() {
    if (!video.current || capture.current) return
    const target = video.current
    const current: { controls?: IScannerControls } = {}
    capture.current = current
    setActive(true)
    setMessage('Enfoca el QR de la tarjeta.')
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser')
      if (capture.current !== current) return
      const reader = new BrowserQRCodeReader()
      const controls = await reader.decodeFromConstraints({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      }, target, (result, _error, controls) => {
        if (capture.current !== current || !result) return
        const code = result.getText().trim()
        if (!readCardToken(code)) {
          setMessage('Ese no es un QR de LK LOYALTY.')
          return
        }
        current.controls = controls
        close()
        setMessage('')
        onCard(code)
      })
      if (capture.current === current) current.controls = controls
      else if (current.controls !== controls) controls.stop()
    } catch {
      if (capture.current !== current) return
      close()
      setMessage('No se pudo abrir la cámara. Revisa el permiso, usa el lector de caja o busca por nombre o teléfono.')
    }
  }

  if (!navigator.mediaDevices?.getUserMedia) return null

  return <div>
    {active ? <button type="button" onClick={() => { close(); setMessage('') }}>Cerrar cámara</button> :
      <button type="button" className="primary" disabled={disabled} onClick={open}>Escanear QR con cámara</button>}
    <video ref={video} muted playsInline hidden={!active} aria-label="Cámara para leer la tarjeta"
      style={{ width: '100%', maxWidth: '28rem', display: active ? 'block' : 'none' }} />
    {message && <p role="status">{message}</p>}
  </div>
}
