import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LoadingSkeleton } from './LoadingSkeleton'

export type Business = {
  id: string
  name: string
  email: string
  phone: string
  address: string
  brand_color: string
  logo_url: string
  card_title: string
  card_message: string
  checkout_title: string
  points_per_visit: number
}

export const businessFields = 'id,name,email,phone,address,points_per_visit,brand_color,logo_url,card_title,card_message,checkout_title'
type TeamMember = { user_id: string; email: string | null; role: 'owner' | 'admin' | 'staff' }
const roles = { owner: 'Propietario', admin: 'Administrador', staff: 'Personal' }

export function BusinessSettings({ client, business, isOwner, onUpdate }: {
  client: SupabaseClient; business: Business; isOwner: boolean; onUpdate: (business: Business) => void
}) {
  const [team, setTeam] = useState<TeamMember[] | null>(null)
  const [teamError, setTeamError] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  useEffect(() => {
    if (!isOwner) return
    let live = true
    async function loadTeam() {
      try {
        const { data, error } = await client.rpc('loyalty_list_team', { p_business: business.id })
        if (error) throw error
        if (live) setTeam(data)
      } catch {
        if (live) setTeamError(true)
      }
    }
    void loadTeam()
    return () => { live = false }
  }, [client, business.id, isOwner])

  async function run(operation: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    try { await operation() }
    catch (error) { setMessage(error instanceof Error ? error.message : 'No se pudo completar el cambio.') }
    finally {
      pending.current = false
      setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const fields = {
      name: String(form.get('name')).trim(),
      email: String(form.get('email')).trim(),
      phone: String(form.get('phone')).trim(),
      address: String(form.get('address')).trim(),
      brand_color: String(form.get('brand_color')),
      logo_url: String(form.get('logo_url')).trim(),
      card_title: String(form.get('card_title')).trim(),
      card_message: String(form.get('card_message')).trim(),
      checkout_title: String(form.get('checkout_title')).trim(),
      points_per_visit: Number(form.get('points')),
    }
    if (!fields.name) {
      setMessage('Escribe el nombre del negocio.')
      return
    }
    void run(async () => {
      const { data, error } = await client.from('loyalty_businesses').update(fields)
        .eq('id', business.id).select(businessFields).single()
      if (error) throw Error('No se pudieron guardar los datos del negocio.')
      onUpdate(data)
      setMessage('Datos del negocio guardados.')
    })
  }

  function remove(member: TeamMember) {
    if (!window.confirm('¿Quitar a ' + (member.email ?? 'este usuario') + ' de este negocio en LK LOYALTY?')) return
    void run(async () => {
      const { data, error } = await client.rpc('loyalty_remove_member', { p_business: business.id, p_user: member.user_id })
      if (error) throw Error('No se pudo quitar el acceso del usuario.')
      setTeam(current => current?.filter(person => person.user_id !== member.user_id) ?? null)
      setMessage(data ? 'Acceso del usuario revocado.' : 'El usuario ya no tiene acceso o ahora es propietario. Recarga para verificar su rol.')
    })
  }

  return <>
    <p role="status">{message}</p>
    <div className="loyalty-columns">
      <section className="panel">
        <h2>Datos del negocio</h2>
        <form className="loyalty-form" onSubmit={save}>
          <label>Nombre <input name="name" defaultValue={business.name} maxLength={120} required /></label>
          <label>Correo de contacto <input name="email" type="email" defaultValue={business.email} maxLength={254} /></label>
          <label>Teléfono <input name="phone" type="tel" defaultValue={business.phone} maxLength={40} /></label>
          <label>Dirección <input name="address" defaultValue={business.address} maxLength={240} /></label>
          <label>Puntos por visita <input name="points" type="number" defaultValue={business.points_per_visit} min={1} max={100000} required /></label>
          <fieldset className="loyalty-form">
            <legend>Tarjeta y caja</legend>
            <label>Color de marca <input name="brand_color" type="color" defaultValue={business.brand_color} /></label>
            <label>URL HTTPS del logo <input name="logo_url" type="url" pattern="https://.+" maxLength={500} defaultValue={business.logo_url} /></label>
            <label>Título de la tarjeta <input name="card_title" maxLength={80} defaultValue={business.card_title} /></label>
            <label>Mensaje de la tarjeta <textarea name="card_message" maxLength={160} defaultValue={business.card_message} /></label>
            <label>Nombre de la caja <input name="checkout_title" maxLength={60} defaultValue={business.checkout_title} /></label>
          </fieldset>
          <button type="submit"  className="primary" disabled={busy}>Guardar cambios</button>
        </form>
      </section>
      {isOwner && <section className="panel">
        <h2>Usuarios del negocio</h2>
        {teamError ? <p role="alert">No se pudo cargar el equipo. Vuelve a abrir Configuración.</p>
          : team === null ? <LoadingSkeleton label="Cargando usuarios del negocio" />
          : team.map(member => <div className="entry" key={member.user_id}>
            <div><strong>{member.email ?? 'Cuenta sin correo'}</strong><div>{roles[member.role]}</div></div>
            {member.role !== 'owner' && <button type="button" disabled={busy} onClick={() => remove(member)}>Quitar acceso</button>}
          </div>)}
      </section>}
    </div>
  </>
}
