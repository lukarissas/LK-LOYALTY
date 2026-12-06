import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LoadingSkeleton } from './LoadingSkeleton'

type Analytics = {
  active: number
  repeat: number
  earned: number
  spent: number
  rewards: { name: string; redemptions: number }[]
}

const number = new Intl.NumberFormat('es')
const metrics = [
  ['active', 'Clientes con actividad'], ['repeat', 'Clientes recurrentes'],
  ['earned', 'Puntos ganados'], ['spent', 'Puntos canjeados'],
] as const

export function LoyaltyAnalytics({ client, businessId }: { client: SupabaseClient; businessId: string }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState<Analytics | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void client.rpc('loyalty_analytics', { p_business: businessId, p_days: days })
      .abortSignal(controller.signal).then(({ data: result, error }) => {
        if (controller.signal.aborted) return
        setData(result)
        setFailed(Boolean(error) || !result)
      })
    return () => controller.abort()
  }, [client, businessId, days, attempt])

  return <section className="panel">
    <h2>Estadísticas</h2>
    <label>Período <select value={days} onChange={event => {
      setData(null)
      setFailed(false)
      setDays(Number(event.target.value))
    }}>
      <option value={7}>Últimos 7 días</option>
      <option value={30}>Últimos 30 días</option>
      <option value={90}>Últimos 90 días</option>
    </select></label>
    {failed ? <>
      <p role="alert">No se pudieron cargar las estadísticas.</p>
      <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>Reintentar</button>
    </> : !data ? <LoadingSkeleton label="Calculando estadísticas" /> : <>
      <dl className="loyalty-tiles">
        {metrics.map(([key, label]) => <div className="loyalty-tile" key={key}>
          <dt>{label}</dt><dd><strong>{number.format(data[key])}</strong></dd>
        </div>)}
      </dl>
      <p className="muted">Un cliente recurrente registró al menos dos acumulaciones durante el período.</p>
      <h3>Recompensas más canjeadas</h3>
      {data.rewards.length ? <ol className="loyalty-timeline">
        {data.rewards.map((reward, index) => <li key={index}>
          <strong>{reward.name}</strong><span>{number.format(reward.redemptions)} canjes</span>
        </li>)}
      </ol> : <p>No hubo canjes durante este período.</p>}
    </>}
  </section>
}
