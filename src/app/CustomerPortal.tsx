import { createClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'

type PortalData = {
  points: number
  rewards: { name: string; cost: number }[]
  history: { date: string; delta: number; type: string }[]
}

const points = new Intl.NumberFormat('es')
const dates = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

export function CustomerPortal({ project, token, portal }: { project: string; token: string; portal: string }) {
  const [data, setData] = useState<PortalData | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'invalid' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const key = import.meta.env.VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY?.trim()
    if (!key) { setStatus('error'); return }
    const controller = new AbortController()
    const client = createClient(project, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    setStatus('loading')
    void client.rpc('loyalty_customer_portal', { p_token: token, p_portal: portal })
      .abortSignal(controller.signal).then(({ data: result, error }) => {
        if (controller.signal.aborted) return
        setData(error ? null : result)
        setStatus(error ? 'error' : result ? 'ready' : 'invalid')
      })
    return () => controller.abort()
  }, [project, token, portal, attempt])

  return <section className="panel">
    <h2>Mis puntos y recompensas</h2>
    {status === 'loading' && <p role="status">Consultando saldo…</p>}
    {status === 'invalid' && <p>El acceso privado de esta tarjeta ya no está disponible. Consulta en Caja.</p>}
    {status === 'error' && <p role="alert">No se pudo consultar tu tarjeta.</p>}
    {status === 'error' && <button type="button" onClick={() => setAttempt(n => n + 1)}>Reintentar</button>}
    {status === 'ready' && data && <>
      <p className="loyalty-balance"><strong>{points.format(data.points)} puntos</strong></p>
      <p className="muted">Guarda este enlace privado para volver a consultar tu saldo. En caja muestra el QR.</p>
      <button type="button" onClick={() => setAttempt(n => n + 1)}>Actualizar saldo</button>
      <h3>Recompensas</h3>
      {data.rewards.length ? <ul className="loyalty-timeline">
        {data.rewards.map((reward, index) => <li key={index}>
          <strong>{reward.name}</strong>
          <span>{data.points >= reward.cost ? 'Puedes canjear' : 'Requiere'} · {points.format(reward.cost)} pts</span>
        </li>)}
      </ul> : <p>Aún no hay recompensas activas.</p>}
      <h3>Últimos movimientos</h3>
      {data.history.length ? <ul className="loyalty-timeline">
        {data.history.map((entry, index) => <li key={index}>
          <div><strong>{entry.type}</strong><small>{dates.format(new Date(entry.date))}</small></div>
          <span>{entry.delta > 0 ? '+' : ''}{points.format(entry.delta)} pts</span>
        </li>)}
      </ul> : <p>Aún no tienes movimientos.</p>}
    </>}
  </section>
}
