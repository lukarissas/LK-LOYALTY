import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { BusinessSettings, businessFields } from './BusinessSettings'
import type { Business } from './BusinessSettings'
import { CustomerCard } from './CustomerCard'
import { CardCamera } from './CardCamera'
import { LoadingSkeleton } from './LoadingSkeleton'
import { readCardToken } from './cardCode'

type Membership = { business_id: string; role: 'owner' | 'admin' | 'staff' }
type Customer = { id: string; display_name: string; phone: string; points: number }
type Reward = { id: string; name: string; cost: number; active: boolean }
type Movement = { request_id: string; delta: number; balance_after: number; customer_id: string; created_at: string }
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
      {session === undefined && <LoadingSkeleton label="Cargando sesión" />}
      {session === null && <p><a className="button primary" href="/?portal=1&producto=loyalty">Entrar con tu cuenta Lukaris</a></p>}
      {session && (!access || access.userId !== session.user.id) && <LoadingSkeleton label="Comprobando tu acceso" />}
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
      client.from('loyalty_businesses').select(businessFields).order('name'),
    ]).then(([membership, business]) => {
      if (!live) return
      if (membership.error || business.error) {
        setError('No se pudieron consultar tus negocios.')
        return
      }
      setMembers(membership.data)
      setBusinesses(business.data)
    }).catch(() => { if (live) setError('No se pudieron consultar tus negocios.') })
    return () => { live = false }
  }, [client])

  if (error) return <p role="alert">{error}</p>
  if (businesses === null) return <LoadingSkeleton label="Cargando negocios" />
  if (!businesses.length) return <p>Tu cuenta aún no tiene un negocio activo.</p>
  const active = businesses.find(business => business.id === selected) ?? businesses[0]
  const role = members.find(member => member.business_id === active.id)?.role

  return <>
    <label>Negocio <select value={active.id} onChange={event => setSelected(event.target.value)}>
      {businesses.map(business => <option key={business.id} value={business.id}>{business.name}</option>)}
    </select></label>
    <ProgramPanel key={active.id} client={client} business={active} role={role}
      onBusinessUpdate={updated => setBusinesses(current => current?.map(business => business.id === updated.id ? updated : business) ?? null)} />
  </>
}

async function loadCustomers(client: SupabaseClient, businessId: string): Promise<Customer[]> {
  const customers: Customer[] = []
  const pageSize = 500
  let cursor = ''
  for (;;) {
    let query = client.from('loyalty_customers').select('id,display_name,phone,points')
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
    client.from('loyalty_rewards').select('id,name,cost,active').eq('business_id', businessId).order('name'),
    client.from('loyalty_movements').select('request_id,delta,balance_after,customer_id,created_at')
      .eq('business_id', businessId).order('created_at', { ascending: false }).limit(30),
  ])
  if (rewards.error || movements.error) throw Error('No se pudo consultar el programa.')
  return { customers, rewards: rewards.data, movements: movements.data }
}

const views = [
  ['summary', 'Resumen'], ['customers', 'Clientes'], ['cash', 'Caja'],
  ['rewards', 'Recompensas'], ['history', 'Actividad'], ['settings', 'Configuración'],
] as const
type View = typeof views[number][0]
const formatPoints = new Intl.NumberFormat('es')
const formatDate = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

function ProgramPanel({ client, business, role, onBusinessUpdate }: {
  client: SupabaseClient; business: Business; role: Membership['role'] | undefined; onBusinessUpdate: (business: Business) => void
}) {
  const canManage = role === 'owner' || role === 'admin'
  const [program, setProgram] = useState<Program | null>(null)
  const [view, setView] = useState<View>('summary')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [rewardEdit, setRewardEdit] = useState<Reward | null>(null)
  const [historyFilter, setHistoryFilter] = useState('all')
  const [customerId, setCustomerId] = useState('')
  const [cardCode, setCardCode] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const retry = useRef<{ customer: string; reward: string | null; request: string } | null>(null)
  const id = business.id

  useEffect(() => {
    let live = true
    setLoadError(false)
    loadProgram(client, id).then(data => {
      if (live) setProgram(data)
    }).catch(() => {
      if (live) setLoadError(true)
    })
    return () => { live = false }
  }, [client, id, loadAttempt])

  const customer = program?.customers.find(person => person.id === customerId)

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

  function archive(person: Customer) {
    if (!window.confirm('¿Eliminar a ' + person.display_name + ' de los clientes activos? Se desactivará su tarjeta y se conservará el historial de puntos y canjes.')) return
    void run(async () => {
      const { data, error } = await client.rpc('loyalty_archive_customer', { p_business: id, p_customer: person.id })
      if (error) throw Error('No se pudo retirar al cliente.')
      if (retry.current?.customer === person.id) retry.current = null
      setCustomerId(current => current === person.id ? '' : current)
      setProgram(current => current ? { ...current, customers: current.customers.filter(item => item.id !== person.id) } : current)
      return data ? 'Cliente retirado del programa.' : 'El cliente ya no está activo.'
    })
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

  async function saveReward(event: FormEvent<HTMLFormElement>) {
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
      const rewards = client.from('loyalty_rewards')
      const { error } = rewardEdit
        ? await rewards.update({ name, cost }).eq('business_id', id).eq('id', rewardEdit.id).select('id').single()
        : await rewards.insert({ business_id: id, name, cost })
      if (error) throw Error('No se pudo guardar la recompensa.')
      form.reset()
      setRewardEdit(null)
      return rewardEdit ? 'Recompensa actualizada.' : 'Recompensa creada.'
    })
  }

  function toggleReward(reward: Reward) {
    return run(async () => {
      const { error } = await client.from('loyalty_rewards').update({ active: !reward.active })
        .eq('business_id', id).eq('id', reward.id).select('id').single()
      if (error) throw Error('No se pudo cambiar el estado de la recompensa.')
      return reward.active ? 'Recompensa pausada.' : 'Recompensa activada.'
    })
  }

  async function findCard(code: string) {
    if (pending.current || busy) return
    setCustomerId('')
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
      // The balance may have changed at another checkout since this panel loaded.
      const person = await client.from('loyalty_customers').select('id,display_name,phone,points')
        .eq('business_id', id).eq('id', result.data).single()
      if (person.error) throw Error('No se pudo cargar el cliente de la tarjeta.')
      setProgram(current => {
        if (!current) return current
        const customers = current.customers.filter(customer => customer.id !== person.data.id)
        customers.push(person.data)
        customers.sort((a, b) => a.display_name.localeCompare(b.display_name))
        return { ...current, customers }
      })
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

  if (loadError) return <section className="panel" role="alert">
    <p>No se pudo cargar el programa.</p>
    <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Reintentar</button>
  </section>
  if (!program) return <LoadingSkeleton label="Cargando el panel de fidelización" />

  const activeRewards = program.rewards.filter(reward => reward.active)
  const customers = program.customers.filter(person =>
    (person.display_name + ' ' + person.phone).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const pageSize = 12
  const currentPage = Math.min(page, Math.max(0, Math.ceil(customers.length / pageSize) - 1))
  const entries = program.movements.filter(movement =>
    historyFilter === 'all' || (historyFilter === 'visits' ? movement.delta > 0 : movement.delta < 0))
  const names = new Map(program.customers.map(person => [person.id, person.display_name]))
  const show = (target: View) => { setView(target); setMessage(''); window.scrollTo({ top: 0 }) }
  const showCustomer = (person: Customer, target: View) => { setCustomerId(person.id); show(target) }

  function activity(movements: Movement[]) {
    if (!movements.length) return <p className="muted">Aún no hay movimientos para mostrar.</p>
    return <ul className="loyalty-timeline">
      {movements.map(movement => <li key={movement.request_id}>
        <div>
          <strong>{movement.delta > 0 ? 'Visita' : 'Canje'} · {names.get(movement.customer_id) ?? 'Cliente'}</strong>
          <small>{formatDate.format(new Date(movement.created_at))} · Saldo {formatPoints.format(movement.balance_after)} pts</small>
        </div>
        <strong className={movement.delta > 0 ? 'points-gain' : 'points-spent'}>
          {movement.delta > 0 ? '+' : ''}{formatPoints.format(movement.delta)} pts
        </strong>
      </li>)}
    </ul>
  }

  return <>
    <header className="loyalty-hero">
      <div><h1>{business.name}</h1><p>Fidelización, clientes y recompensas.</p></div>
      <div className="actions">
        <button type="button" onClick={() => show('customers')}>Nuevo cliente</button>
        <button type="button" className="primary" onClick={() => show('cash')}>Abrir caja</button>
      </div>
    </header>
    <nav className="loyalty-nav" aria-label="Herramientas de fidelización">
      {views.filter(([key]) => key !== 'settings' || canManage).map(([key, label]) => <button key={key} type="button" aria-current={view === key ? 'page' : undefined}
        onClick={() => show(key)}>{label}</button>)}
    </nav>
    <p className="loyalty-feedback" role="status">{message}</p>

    {view === 'settings' && canManage && <BusinessSettings client={client} business={business}
      isOwner={role === 'owner'} onUpdate={onBusinessUpdate} />}

    {view === 'summary' && <>
      <div className="stat-grid">
        <button type="button" className="stat loyalty-stat" onClick={() => show('customers')}>
          <span>Clientes registrados</span><strong>{formatPoints.format(program.customers.length)}</strong><small>Ver clientes</small>
        </button>
        <button type="button" className="stat loyalty-stat" onClick={() => show('history')}>
          <span>Puntos acumulados disponibles</span><strong>{formatPoints.format(program.customers.reduce((total, person) => total + person.points, 0))}</strong><small>Ver actividad</small>
        </button>
        <button type="button" className="stat loyalty-stat" onClick={() => show('rewards')}>
          <span>Recompensas activas</span><strong>{formatPoints.format(activeRewards.length)}</strong><small>Ver catálogo</small>
        </button>
      </div>
      <div className="loyalty-columns">
        <section className="panel"><h2>Actividad reciente</h2>{activity(program.movements.slice(0, 5))}</section>
        <section className="panel"><h2>Clientes con más puntos</h2>
          {!program.customers.length && <p className="muted">Registra tu primer cliente para ver su saldo aquí.</p>}
          {program.customers.slice().sort((a, b) => b.points - a.points).slice(0, 4).map(person =>
            <button key={person.id} type="button" className="loyalty-rank" onClick={() => showCustomer(person, 'customers')}>
              <span>{person.display_name}</span><strong>{formatPoints.format(person.points)} pts</strong>
            </button>)}
        </section>
      </div>
    </>}

    {view === 'customers' && <>
      <div className="loyalty-columns">
        <section className="panel">
          <h2>Directorio de clientes</h2>
          <label>Buscar <input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0) }} placeholder="Nombre o teléfono" /></label>
          <p className="muted">{formatPoints.format(customers.length)} resultados</p>
          <div className="loyalty-tiles">{customers.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(person =>
            <article key={person.id} className="loyalty-tile">
              <h3>{person.display_name}</h3><small>{person.phone}</small><strong>{formatPoints.format(person.points)} pts</strong>
              <div className="actions">
                <button type="button" aria-pressed={customer?.id === person.id} onClick={() => setCustomerId(person.id)}>Seleccionar</button>
                <button type="button" onClick={() => showCustomer(person, 'cash')}>Ir a caja</button>
                {canManage && <button type="button" disabled={busy} onClick={() => archive(person)}>Eliminar cliente</button>}
              </div>
            </article>)}</div>
          {!customers.length && <p className="muted">No se encontraron clientes.</p>}
          {customers.length > pageSize && <div className="actions loyalty-pagination">
            <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button>
            <span>Página {currentPage + 1} de {Math.ceil(customers.length / pageSize)}</span>
            <button type="button" disabled={(currentPage + 1) * pageSize >= customers.length} onClick={() => setPage(currentPage + 1)}>Siguiente</button>
          </div>}
        </section>
        <section className="panel">
          <h2>Nuevo cliente</h2>
          <form className="loyalty-form" onSubmit={register}>
            <label>Nombre <input name="name" maxLength={120} required /></label>
            <label>Teléfono <input name="phone" type="tel" autoComplete="off" required /></label>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Registrando…' : 'Registrar cliente'}</button>
          </form>
        </section>
      </div>
      {canManage && customer && <CustomerCard key={customer.id} client={client} businessId={id} customer={customer} />}
    </>}

    {view === 'cash' && <div className="loyalty-columns">
      <section className="panel">
        <h2>Identificar cliente</h2>
        <CardCamera disabled={busy} onCard={code => { setCardCode(code); void findCard(code) }} />
        <form onSubmit={event => { event.preventDefault(); void findCard(cardCode) }}>
          <label>Lector de caja o código de tarjeta <input value={cardCode} onChange={event => setCardCode(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={64} placeholder="Escanea con el lector o pega el código" required /></label>
          <button type="submit" className="primary" disabled={busy}>Buscar tarjeta</button>
        </form>
        <label>Elegir cliente <select value={customer?.id ?? ''} disabled={busy || !program.customers.length} onChange={event => setCustomerId(event.target.value)}>
          <option value="">{program.customers.length ? 'Selecciona un cliente' : 'Sin clientes registrados'}</option>
          {program.customers.map(person => <option key={person.id} value={person.id}>{person.display_name} · {person.phone}</option>)}
        </select></label>
        {customer && <div className="loyalty-balance"><span>{customer.display_name}</span>
          <strong>{formatPoints.format(customer.points)} pts</strong>
          <button type="button" className="primary" disabled={busy} onClick={() => record(null)}>Registrar visita</button>
        </div>}
      </section>
      <section className="panel">
        <h2>Canjear recompensa</h2>
        {!customer && <p className="muted">Identifica al cliente para ver qué puede canjear.</p>}
        <div className="loyalty-tiles">{activeRewards.map(reward => <article className="loyalty-tile" key={reward.id}>
          <h3>{reward.name}</h3><strong>{formatPoints.format(reward.cost)} pts</strong>
          {customer && <small>{customer.points < reward.cost ? 'Faltan ' + formatPoints.format(reward.cost - customer.points) + ' pts' : 'Disponible'}</small>}
          <button type="button" disabled={busy || !customer || (customer.points < reward.cost && retry.current?.reward !== reward.id)} onClick={() => {
            if (window.confirm('¿Canjear ' + reward.name + ' por ' + reward.cost + ' puntos?')) record(reward.id)
          }}>Canjear</button>
        </article>)}</div>
        {!activeRewards.length && <p className="muted">No hay recompensas activas.</p>}
      </section>
    </div>}

    {view === 'rewards' && <div className="loyalty-columns">
      <section className="panel"><h2>Catálogo de recompensas</h2>
        <div className="loyalty-tiles">{(canManage ? program.rewards : activeRewards).map(reward => <article className="loyalty-tile" key={reward.id}>
          <h3>{reward.name}</h3><small>{reward.active ? 'Activa' : 'Pausada'}</small><strong>{formatPoints.format(reward.cost)} pts</strong>
          {canManage && <div className="actions">
            <button type="button" disabled={busy} onClick={() => setRewardEdit(reward)}>Editar</button>
            <button type="button" disabled={busy} onClick={() => toggleReward(reward)}>{reward.active ? 'Pausar' : 'Activar'}</button>
          </div>}
        </article>)}</div>
        {!(canManage ? program.rewards : activeRewards).length && <p className="muted">No hay recompensas para mostrar.</p>}
      </section>
      {canManage && <section className="panel">
        <h2>{rewardEdit ? 'Editar recompensa' : 'Nueva recompensa'}</h2>
        <form key={rewardEdit?.id ?? 'new'} className="loyalty-form" onSubmit={saveReward}>
          <label>Nombre <input name="name" maxLength={120} defaultValue={rewardEdit?.name} required /></label>
          <label>Puntos <input name="cost" type="number" min={1} max={2147483647} defaultValue={rewardEdit?.cost} required /></label>
          <button type="submit" className="primary" disabled={busy}>Guardar recompensa</button>
          {rewardEdit && <button type="button" disabled={busy} onClick={() => setRewardEdit(null)}>Cancelar</button>}
        </form>
      </section>}
    </div>}

    {view === 'history' && <section className="panel">
      <h2>Actividad de fidelización</h2>
      <label>Filtrar los últimos 30 movimientos <select value={historyFilter} onChange={event => setHistoryFilter(event.target.value)}>
        <option value="all">Todos</option><option value="visits">Visitas</option><option value="redemptions">Canjes</option>
      </select></label>
      {activity(entries)}
    </section>}
  </>
}
