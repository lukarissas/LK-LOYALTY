import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { CustomerCard } from './CustomerCard'
import { CardCamera } from './CardCamera'
import { readCardToken } from './cardCode'

type Membership = { business_id: string; role: 'owner' | 'admin' | 'staff' }
type Business = { id: string; name: string }
type Customer = { id: string; display_name: string; points: number }
type Reward = { id: string; name: string; cost: number }
type Movement = { request_id: string; delta: number; balance_after: number; created_at: string }
type Program = { customers: Customer[]; rewards: Reward[]; movements: Movement[] }

export default function ConnectedLoyalty({ client, environment }: { client: SupabaseClient; environment: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [message, setMessage] = useState('')
  const [access, setAccess] = useState<{ userId: string; allowed: boolean; error: boolean } | null>(null)
  const userId = session?.user.id
  const [signingOut, setSigningOut] = useState(false)
  useEffect(() => {
    if (!userId) return
    try {
      const theme = JSON.parse(sessionStorage.getItem('lk-ecosystem-theme:' + userId) || 'null')
      if (!theme) return
      if (['light', 'dark'].includes(theme.mode)) document.body.dataset.lkAppearance = theme.mode
      if (['normal', 'soft', 'large'].includes(theme.radius)) document.documentElement.dataset.radius = theme.radius
      for (const token of ['--brand', '--on-brand', '--soft']) {
        if (/^#[0-9a-f]{3,6}$/i.test(theme[token])) document.body.style.setProperty(token, theme[token])
      }
      if (typeof theme.font === 'string') document.body.style.fontFamily = theme.font
      if (['14px', '15px', '17px'].includes(theme.scale)) document.body.style.fontSize = theme.scale
    } catch { /* Graphite remains available if session storage is disabled. */ }
  }, [userId])

  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => data.subscription.unsubscribe()
  }, [client])

  useEffect(() => {
    if (session === null) {
      window.location.replace('/?portal=1&producto=loyalty')
    }
  }, [session])

  useEffect(() => {
    if (!userId) return
    let active = true
    const fail = () => {
      if (active) setAccess({ userId, allowed: false, error: true })
    }
    async function check() {
      const { data: current, error: authError } = await client.auth.getUser()
      if (authError || current.user?.id !== userId) { fail(); return }
      const { data, error } = await client.rpc('list_product_access')
      if (!active) return
      if (error) { fail(); return }
      const allowed = (data ?? []).some((license: { product: string; can_open: boolean }) =>
        license.product === 'loyalty' && license.can_open === true,
      )
      setAccess({ userId, allowed, error: false })
    }
    check().catch(fail)
    return () => { active = false }
  }, [client, userId])

  return <div className="shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">LK</span> LOYALTY</div>
      <span className="environment">{environment}</span>
      {session && <div className="actions">
        <a className="button primary" href="/?portal=1&vista=aplicaciones">Mis aplicaciones</a>
        <button type="button" disabled={signingOut} onClick={async () => {
          if (signingOut) return
          setSigningOut(true)
          try {
            const { error } = await client.auth.signOut({ scope: 'local' })
            if (error) throw error
          } catch {
            setMessage('No se pudo cerrar la sesión.')
          } finally {
            setSigningOut(false)
          }
        }}>{signingOut ? 'Cerrando sesión…' : 'Cerrar sesión'}</button>
      </div>}
    </header>
    <main className="main">
      {message && <p role="alert">{message}</p>}
      {session === undefined && <p>Cargando sesión…</p>}
      {session === null && <p><a className="button primary" href="/?portal=1&producto=loyalty">Entrar con tu cuenta Lukaris</a></p>}
      {session && (!access || access.userId !== session.user.id) && <p>Comprobando tu acceso…</p>}
      {session && access?.userId === session.user.id && (
        access.error ? <p role="alert">No se pudo verificar tu suscripción. Vuelve a Mis aplicaciones.</p> :
        access.allowed ? <BusinessPicker key={session.user.id} client={client} /> :
        <p role="alert">Tu cuenta no tiene una suscripción activa de LK LOYALTY.</p>
      )}
    </main>
  </div>
}

function BusinessPicker({ client }: { client: SupabaseClient }) {
  const [members, setMembers] = useState<Membership[]>([])
  const [businesses, setBusinesses] = useState<Business[] | null>(null)
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    Promise.all([
      client.from('loyalty_members').select('business_id,role'),
      client.from('loyalty_businesses').select('id,name').order('name'),
    ]).then(([membership, business]) => {
      if (!live) return
      if (membership.error || business.error) {
        setError('No se pudieron consultar tus negocios.')
        return
      }
      setMembers(membership.data)
      setBusinesses(business.data)
    })
    return () => { live = false }
  }, [client])

  if (error) return <p role="alert">{error}</p>
  if (businesses === null) return <p>Cargando negocios…</p>
  if (!businesses.length) return <p>Tu cuenta aún no tiene un negocio activo.</p>
  const active = businesses.find(business => business.id === selected) ?? businesses[0]
  const canManage = members.some(member => member.business_id === active.id && member.role !== 'staff')

  return <>
    <label>Negocio <select value={active.id} onChange={event => setSelected(event.target.value)}>
      {businesses.map(business => <option key={business.id} value={business.id}>{business.name}</option>)}
    </select></label>
    <ProgramPanel key={active.id} client={client} business={active} canManage={canManage} />
  </>
}

async function loadCustomers(client: SupabaseClient, businessId: string): Promise<Customer[]> {
  const customers: Customer[] = []
  const pageSize = 500
  let cursor = ''
  for (;;) {
    let query = client.from('loyalty_customers').select('id,display_name,points')
      .eq('business_id', businessId).order('id').limit(pageSize)
    if (cursor) query = query.gt('id', cursor)
    const result = await query
    if (result.error) throw Error('No se pudieron consultar los clientes.')
    customers.push(...result.data)
    if (result.data.length < pageSize) break
    cursor = result.data[result.data.length - 1].id
  }
  return customers.sort((a, b) => a.display_name.localeCompare(b.display_name))
}

async function loadProgram(client: SupabaseClient, businessId: string): Promise<Program> {
  const [customers, rewards, movements] = await Promise.all([
    loadCustomers(client, businessId),
    client.from('loyalty_rewards').select('id,name,cost').eq('business_id', businessId).eq('active', true).order('name'),
    client.from('loyalty_movements').select('request_id,delta,balance_after,created_at')
      .eq('business_id', businessId).order('created_at', { ascending: false }).limit(30),
  ])
  if (rewards.error || movements.error) throw Error('No se pudo consultar el programa.')
  return { customers, rewards: rewards.data, movements: movements.data }
}

function ProgramPanel({ client, business, canManage }: { client: SupabaseClient; business: Business; canManage: boolean }) {
  const [program, setProgram] = useState<Program | null>(null)
  const [customerId, setCustomerId] = useState('')
  const [cardCode, setCardCode] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const retry = useRef<{ customer: string; reward: string | null; request: string } | null>(null)
  const id = business.id

  useEffect(() => {
    let live = true
    loadProgram(client, id).then(data => {
      if (live) setProgram(data)
    }).catch(() => {
      if (live) setMessage('No se pudo cargar el programa. Recarga la página para reintentar.')
    })
    return () => { live = false }
  }, [client, id])

  const customer = program?.customers.find(person => person.id === customerId) ?? program?.customers[0]

  async function run(operation: () => Promise<string>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    try {
      const result = await operation()
      try {
        setProgram(await loadProgram(client, id))
        setMessage(result)
      } catch {
        setMessage(result + ' Recarga la página para actualizar el saldo y el historial.')
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo completar la operación.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const name = String(data.get('name')).trim()
    const phone = String(data.get('phone')).trim().replace(/[\s()-]/g, '')
    if (!name || !/^\+?\d{7,15}$/.test(phone)) {
      setMessage('Ingresa un nombre y un teléfono válido.')
      return
    }
    await run(async () => {
      const { data: added, error } = await client.from('loyalty_customers')
        .insert({ business_id: id, display_name: name, phone }).select('id').single()
      if (error) throw Error(error.code === '23505' ? 'Ese teléfono ya está registrado en este negocio.' : 'No se pudo registrar el cliente.')
      setCustomerId(added.id)
      form.reset()
      return 'Cliente registrado.'
    })
  }

  async function createReward(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const name = String(data.get('name')).trim()
    const cost = Number(data.get('cost'))
    if (!name || !Number.isInteger(cost) || cost < 1 || cost > 2147483647) {
      setMessage('Ingresa un nombre y un costo válido en puntos.')
      return
    }
    await run(async () => {
      const { error } = await client.from('loyalty_rewards').insert({ business_id: id, name, cost })
      if (error) throw Error('No se pudo crear la recompensa.')
      form.reset()
      return 'Recompensa creada.'
    })
  }

  async function findCard(code: string) {
    if (pending.current || busy) return
    const token = readCardToken(code)
    if (!token) {
      setMessage('Ingresa el código de una tarjeta LK LOYALTY.')
      return
    }
    pending.current = true
    setBusy(true)
    setMessage('')
    try {
      const result = await client.rpc('loyalty_resolve_customer_card', {
        p_business: id, p_token: token,
      })
      if (result.error) throw Error('No se pudo consultar la tarjeta. Inténtalo de nuevo.')
      if (!result.data) throw Error('La tarjeta no está activa en este negocio.')
      if (!program?.customers.some(person => person.id === result.data)) {
        throw Error('El cliente de la tarjeta no aparece en la lista de esta vista.')
      }
      setCustomerId(result.data)
      setCardCode('')
      setMessage('Cliente identificado por su tarjeta.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo consultar la tarjeta.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function record(reward: string | null) {
    if (!customer || pending.current) return
    const existing = retry.current
    if (existing && (existing.customer !== customer.id || existing.reward !== reward)) {
      setMessage('Hay una operación pendiente de confirmar. Selecciona el cliente anterior y repite esa operación.')
      return
    }
    const request = existing ?? { customer: customer.id, reward, request: crypto.randomUUID() }
    retry.current = request
    return run(async () => {
      const { data, error } = await client.rpc('loyalty_record_movement', {
        p_business: id, p_customer: request.customer, p_request: request.request, p_reward: request.reward,
      })
      if (error) {
        if (error.code === '22023' || error.code === '42501') {
          retry.current = null
          throw Error(error.message)
        }
        throw Error('Resultado sin confirmar. Repite esta misma operación para comprobarla sin duplicar puntos.')
      }
      retry.current = null
      return 'Movimiento registrado. Saldo: ' + data.balance_after + ' puntos.'
    })
  }

  return <>
    <h1>{business.name}</h1>
    <p role="status">{message}</p>
    {program && <>
      <section className="panel">
        <h2>Registrar cliente</h2>
        <form onSubmit={register}>
          <label>Nombre <input name="name" maxLength={120} required /></label>
          <label>Teléfono <input name="phone" type="tel" autoComplete="off" required /></label>
          <button type="submit" className="primary" disabled={busy}>Registrar</button>
        </form>
      </section>
      <section className="panel">
        <h2>Operación</h2>
        <CardCamera disabled={busy} onCard={code => { setCardCode(code); void findCard(code) }} />
        <form onSubmit={event => { event.preventDefault(); void findCard(cardCode) }}>
          <label>Lector de caja o código de tarjeta <input value={cardCode} onChange={event => setCardCode(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={64} placeholder="Escanea con el lector o pega el código" required /></label>
          <button type="submit" className="primary" disabled={busy}>Buscar tarjeta</button>
        </form>
        <label>Cliente <select value={customer?.id ?? ''} disabled={busy || !customer} onChange={event => setCustomerId(event.target.value)}>
          {!customer && <option value="">Sin clientes</option>}
          {program.customers.map(person => <option key={person.id} value={person.id}>{person.display_name}</option>)}
        </select></label>
        {customer && <p>Saldo: <strong>{customer.points} puntos</strong></p>}
        <button type="button" disabled={busy || !customer} onClick={() => record(null)}>Registrar visita</button>
        <h3>Recompensas</h3>
        {program.rewards.map(reward => <div className="entry" key={reward.id}>
          <span>{reward.name} · {reward.cost} puntos</span>
          <button disabled={busy || !customer || (customer.points < reward.cost && retry.current?.reward !== reward.id)} onClick={() => {
            if (window.confirm('¿Canjear ' + reward.name + ' por ' + reward.cost + ' puntos?')) record(reward.id)
          }}>Canjear</button>
        </div>)}
      </section>
      {canManage && customer && <CustomerCard key={customer.id} client={client} businessId={id} customer={customer} />}
      {canManage && <section className="panel">
        <h2>Crear recompensa</h2>
        <form onSubmit={createReward}>
          <label>Recompensa <input name="name" maxLength={120} required /></label>
          <label>Puntos <input name="cost" type="number" min={1} max={2147483647} required /></label>
          <button type="submit" className="primary" disabled={busy}>Crear</button>
        </form>
      </section>}
      <section className="panel">
        <h2>Últimos movimientos</h2>
        {program.movements.map(movement => <div className="entry" key={movement.request_id}>
          <span>{new Date(movement.created_at).toLocaleString()}</span>
          <strong>{movement.delta > 0 ? '+' : ''}{movement.delta} · Saldo {movement.balance_after}</strong>
        </div>)}
        {!program.movements.length && <p>Sin movimientos.</p>}
      </section>
    </>}
  </>
}
