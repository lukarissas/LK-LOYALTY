import { useState } from 'react'
import type { FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'

export type PointRule = { id: string; name: string; points: number; active: boolean }

export function PointRules({ client, businessId, rules, visitPoints, canManage, busy, run }: {
  client: SupabaseClient
  businessId: string
  rules: PointRule[]
  visitPoints: number
  canManage: boolean
  busy: boolean
  run: (operation: () => Promise<string>) => Promise<void>
}) {
  const [edit, setEdit] = useState<PointRule | null>(null)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const name = String(data.get('name')).trim()
    const points = Number(data.get('points'))
    await run(async () => {
      if (!name || !Number.isInteger(points) || points < 1 || points > 100000) {
        throw Error('Ingresa un motivo y una cantidad válida de puntos.')
      }
      const table = client.from('loyalty_point_rules')
      const result = edit
        ? await table.update({ name, points }).eq('business_id', businessId).eq('id', edit.id).select('id').single()
        : await table.insert({ business_id: businessId, name, points })
      if (result.error) throw Error('No se pudo guardar la regla.')
      form.reset()
      setEdit(null)
      return 'Regla guardada.'
    })
  }

  return <section className="panel">
    <h2>Cómo se ganan puntos</h2>
    <p>Visita · +{visitPoints} pts {canManage && <small>Se edita en Configuración.</small>}</p>
    <div className="loyalty-tiles">
      {rules.filter(rule => canManage || rule.active).map(rule => <article className="loyalty-tile" key={rule.id}>
        <h3>{rule.name}</h3><strong>+{rule.points} pts</strong>
        <small>{rule.active ? 'Activa' : 'Retirada'}</small>
        {canManage && <div className="actions">
          <button type="button" disabled={busy} onClick={() => setEdit(rule)}>Editar</button>
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            const { error } = await client.from('loyalty_point_rules').update({ active: !rule.active })
              .eq('business_id', businessId).eq('id', rule.id).select('id').single()
            if (error) throw Error('No se pudo cambiar la regla.')
            return rule.active ? 'Regla retirada de Caja.' : 'Regla activada.'
          })}>{rule.active ? 'Retirar' : 'Activar'}</button>
        </div>}
      </article>)}
    </div>
    {canManage && <form className="loyalty-form" key={edit?.id ?? 'new'} onSubmit={save}>
      <label>Motivo <input name="name" placeholder="Ej. Compra o promoción" defaultValue={edit?.name} maxLength={120} required /></label>
      <label>Puntos <input name="points" type="number" min={1} max={100000} defaultValue={edit?.points} required /></label>
      <div className="actions">
        <button className="primary" disabled={busy}>{edit ? 'Guardar cambios' : 'Crear regla'}</button>
        {edit && <button type="button" onClick={() => setEdit(null)}>Cancelar</button>}
      </div>
    </form>}
  </section>
}
