import { LoyaltyPlanSummary, loyaltyPlans } from './LoyaltyPlanSummary'
import type { LoyaltyPlanAccess } from './LoyaltyPlanSummary'
import { LoyaltyAnalytics } from './LoyaltyAnalytics'
import { useResolvedMode } from '../theme/EcosystemTheme.jsx'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { BusinessEnrollment } from './BusinessEnrollment'
import { BusinessSettings, businessFields } from './BusinessSettings'
import type { Business } from './BusinessSettings'
import { PointRules } from './PointRules'
import type { PointRule } from './PointRules'
import { CustomerCard } from './CustomerCard'
import { CardCamera } from './CardCamera'
import { LoadingSkeleton } from './LoadingSkeleton'
import { readCardToken } from './cardCode'

type Membership = { business_id: string; role: 'owner' | 'admin' | 'staff' }
type Customer = { id: string; display_name: string; phone: string; points: number }
type Reward = { id: string; name: string; cost: number; active: boolean }
type Movement = { request_id: string; delta: number; balance_after: number; customer_id: string; created_at: string; kind: string | null; reason: string | null; reward_id: string | null }
type Program = { customers: Customer[]; rewards: Reward[]; movements: Movement[]; rules: PointRule[] }

export default function ConnectedLoyalty({ client, environment }: { client: SupabaseClient; environment: string }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [message, setMessage] = useState('')
  const userId = session?.user.id
  const resolvedMode = useResolvedMode()
  const [signingOut, setSigningOut] = useState(false)
  useEffect(() => {
    if (!userId) return
    try {
      const theme = JSON.parse(sessionStorage.getItem('lk-ecosystem-theme:' + userId) || 'null')
      if (!theme) return
      if (['normal', 'soft', 'large'].includes(theme.radius)) document.documentElement.dataset.radius = theme.radius
      for (const token of ['--brand', '--on-brand', '--soft']) {
        if (theme.mode === resolvedMode && /^#[0-9a-f]{3,6}$/i.test(theme[token])) document.body.style.setProperty(token, theme[token])
        else document.body.style.removeProperty(token)
      }
      if (typeof theme.font === 'string') document.body.style.fontFamily = theme.font
      if (['14px', '15px', '17px'].includes(theme.scale)) document.body.style.fontSize = theme.scale
    } catch { /* Graphite remains available if session storage is disabled. */ }
  }, [userId, resolvedMode])

  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => data.subscription.unsubscribe()
  }, [client])

  useEffect(() => {
    if (session === null) {
      window.location.replace('/?portal=1&producto=loyalty')
    }
  }, [session])

  return <div className="shell">
    <header className="topbar">
      <div className="brand"><img className="brand-mark" src={import.meta.env.BASE_URL + 'lk-logo.png'} alt="" width="38" height="38" /> LOYALTY</div>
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
      {session && <BusinessPicker key={session.user.id} client={client} />}
    </main>
  </div>
}

function BusinessPicker({ client }: { client: SupabaseClient }) {
  const [members, setMembers] = useState<Membership[]>([])
  const [businesses, setBusinesses] = useState<Business[] | null>(null)
  const [selected, setSelected] = useState('')
  const [plans, setPlans] = useState<LoyaltyPlanAccess[]>([])
  const [refresh, setRefresh] = useState(0)
  const [creating, setCreating] = useState(false)
  const [locationMessage, setLocationMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    Promise.all([
      client.rpc('loyalty_list_plan_locations'),
      client.from('loyalty_members').select('business_id,role'),
      client.from('loyalty_businesses').select(businessFields).order('name'),
    ]).then(([licenses, membership, business]) => {
      if (!live) return
      if (licenses.error || membership.error || business.error) {
        setError('No se pudieron consultar tus negocios.')
        return
      }
      setPlans(licenses.data ?? [])
      setMembers(membership.data)
      setBusinesses(business.data)
    }).catch(() => { if (live) setError('No se pudieron consultar tus negocios.') })
    return () => { live = false }
  }, [client, refresh])

  async function addLocation(event: FormEvent<HTMLFormElement>, businessId: string) {
    event.preventDefault()
    if (creating) return
    const name = String(new FormData(event.currentTarget).get('location') ?? '').trim()
    if (!name) return
    setCreating(true)
    setLocationMessage('')
    try {
      const { data, error } = await client.rpc('loyalty_add_location', { p_business: businessId, p_name: name })
      if (error || !data) throw Error()
      setSelected(data)
      setRefresh(count => count + 1)
      setLocationMessage('Sede creada.')
    } catch {
      setLocationMessage('No se pudo crear la sede.')
    } finally {
      setCreating(false)
    }
  }

  if (error) return <p role="alert">{error}</p>
  if (businesses === null) return <LoadingSkeleton label="Cargando negocios" />
  const available = businesses.filter(business => plans.some(plan => plan.business_id === business.id))
  if (!available.length) return <section className="panel">
    <p>Tu cuenta aún no tiene una sede con un plan vigente de LK LOYALTY.</p>
    <LoyaltyPlanSummary />
  </section>
  const active = available.find(business => business.id === selected) ?? available[0]
  const license = plans.find(plan => plan.business_id === active.id)!
  const primary = plans.find(plan => plan.can_add_location && plan.organization_id === license.organization_id)
  const role = members.find(member => member.business_id === active.id)?.role

  return <>
    <LoyaltyPlanSummary access={license} />
    <label>{license.plan === 'business' ? 'Sede' : 'Negocio'} <select value={active.id} onChange={event => setSelected(event.target.value)}>
      {available.map(business => <option key={business.id} value={business.id}>{business.name}</option>)}
    </select></label>
    {primary && <details>
      <summary>Agregar sede</summary>
      <form onSubmit={event => void addLocation(event, primary.business_id)}>
        <label>Nombre de la sede <input name="location" minLength={1} maxLength={120} required /></label>
        <button type="submit" disabled={creating}>{creating ? 'Creando…' : 'Crear sede'}</button>
      </form>
    </details>}
    {locationMessage && <p role="status">{locationMessage}</p>}
    <ProgramPanel key={active.id + ':' + license.plan} client={client} business={active} role={role}
      analyticsEnabled={loyaltyPlans[license.plan].analytics}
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
  const [customers, rewards, movements, rules] = await Promise.all([
    loadCustomers(client, businessId),
    client.from('loyalty_rewards').select('id,name,cost,active').eq('business_id', businessId).order('name'),
    client.from('loyalty_movements').select('request_id,delta,balance_after,customer_id,created_at,kind,reason,reward_id')
      .eq('business_id', businessId).order('created_at', { ascending: false }).limit(30),
    client.from('loyalty_point_rules').select('id,name,points,active').eq('business_id', businessId).order('name'),
  ])
  if (rewards.error || movements.error || rules.error) throw Error('No se pudo consultar el programa.')
  return { customers, rewards: rewards.data, movements: movements.data, rules: rules.data }
}

const views = [
  ['cash', 'Caja'], ['customers', 'Clientes'], ['rewards', 'Programa'], ['enrollment', 'QR del negocio'],
  ['history', 'Actividad'], ['analytics', 'Estadísticas'], ['settings', 'Configuración'],
] as const
type View = typeof views[number][0]
const formatPoints = new Intl.NumberFormat('es-CO', { useGrouping: true })
const historyOptions = [
  ['all', 'Todos'], ['visits', 'Visitas'], ['redemptions', 'Canjes'],
  ['rule', 'Compras y promociones'], ['adjustment', 'Ajustes'],
] as const
const formatDate = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

function ProgramPanel({ client, business, role, analyticsEnabled, onBusinessUpdate }: {
  client: SupabaseClient; business: Business; role: Membership['role'] | undefined; analyticsEnabled: boolean; onBusinessUpdate: (business: Business) => void
}) {
  const canManage = role === 'owner' || role === 'admin'
  const [program, setProgram] = useState<Program | null>(null)
  const [view, setView] = useState<View>('cash')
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
  const retry = useRef<{ customer: string; action: string; request: string } | null>(null)
  const [lookup, setLookup] = useState('')
  const [newCustomer, setNewCustomer] = useState(false)
  const [ruleId, setRuleId] = useState('')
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
      setNewCustomer(false)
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
      return reward.active ? 'Recompensa retirada del catálogo de Caja.' : 'Recompensa activada.'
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

  function record(operation: { reward?: string; rule?: string; delta?: number; reason?: string } = {}) {
    if (!customer || pending.current) return
    const action = JSON.stringify(operation)
    const existing = retry.current
    if (existing && (existing.customer !== customer.id || existing.action !== action)) {
      setMessage('Hay una operación pendiente. Repite la misma acción con el cliente anterior.')
      return
    }
    const request = existing ?? { customer: customer.id, action, request: crypto.randomUUID() }
    retry.current = request
    return run(async () => {
      const base = { p_business: id, p_customer: request.customer, p_request: request.request }
      const { data, error } = operation.rule || operation.delta
        ? await client.rpc('loyalty_record_points', {
          ...base, p_rule: operation.rule ?? null, p_delta: operation.delta ?? null, p_reason: operation.reason ?? null,
        })
        : await client.rpc('loyalty_record_movement', { ...base, p_reward: operation.reward ?? null })
      if (error) {
        if (error.code === '22023' || error.code === '42501') {
          retry.current = null
          throw Error(error.message)
        }
        throw Error('Resultado sin confirmar. Repite la misma operación para comprobarla sin duplicar puntos.')
      }
      retry.current = null
      setProgram(current => current ? {
        ...current,
        customers: current.customers.map(person => person.id === request.customer
          ? { ...person, points: data.balance_after } : person),
      } : current)
      const balance = formatPoints.format(data.balance_after)
      const points = formatPoints.format(Math.abs(data.delta))
      const direction = data.delta < 0 ? 'Se descontaron' : 'Se sumaron'
      return `${direction} ${points} puntos a ${customer.display_name}. Saldo: ${balance} puntos.`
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
    historyFilter === 'all' || (movement.kind ?? (movement.reward_id ? 'redemptions' : 'visits')) === historyFilter)
  const names = new Map(program.customers.map(person => [person.id, person.display_name]))
  const show = (target: View) => { setView(target); setMessage(''); window.scrollTo({ top: 0 }) }
  const showCustomer = (person: Customer, target: View) => { setCustomerId(person.id); show(target) }

  function activity(movements: Movement[]) {
    if (!movements.length) return <p className="muted">Aún no hay movimientos para mostrar.</p>
    return <ul className="loyalty-timeline">
      {movements.map(movement => <li key={movement.request_id}>
        <div>
          <strong>{movement.reason ?? (movement.reward_id ? 'Canje' : 'Visita')} · {names.get(movement.customer_id) ?? 'Cliente'}</strong>
          <small>{formatDate.format(new Date(movement.created_at))} · Saldo {formatPoints.format(movement.balance_after)} pts</small>
        </div>
        <strong className={movement.delta > 0 ? 'points-gain' : 'points-spent'}>
          {movement.delta > 0 ? '+' : ''}{formatPoints.format(movement.delta)} pts
        </strong>
      </li>)}
    </ul>
  }

  return <>
    <header className="loyalty-hero" style={{ borderTop: "4px solid " + business.brand_color }}>
      {business.logo_url && <img src={business.logo_url} width="48" height="48" alt="" referrerPolicy="no-referrer" />}
      <h1>{business.name}</h1>
    </header>
    <nav className="loyalty-nav" aria-label="Herramientas de fidelización">
      {views.filter(([key]) => key === 'analytics' ? canManage && analyticsEnabled : !['settings', 'enrollment'].includes(key) || canManage).map(([key, label]) => <button key={key} type="button" aria-current={view === key ? 'page' : undefined}
        onClick={() => show(key)}>{key === 'cash' ? business.checkout_title || label : label}</button>)}
    </nav>
    <p className="loyalty-feedback" role="status">{message}</p>

    {view === 'analytics' && canManage && analyticsEnabled && <LoyaltyAnalytics client={client} businessId={id} />}

    {view === 'enrollment' && canManage && <BusinessEnrollment client={client} businessId={id} />}

    {view === 'settings' && canManage && <BusinessSettings client={client} business={business}
      isOwner={role === 'owner'} onUpdate={onBusinessUpdate} />}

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

    </>}

    {view === 'cash' && <>
      {!customer && <section className="panel">
        <h2>Identificar cliente</h2>
        <CardCamera disabled={busy} onCard={code => { setCardCode(code); void findCard(code) }} />
        <form className="loyalty-form" onSubmit={event => { event.preventDefault(); void findCard(cardCode) }}>
          <label>Código de tarjeta <input autoFocus value={cardCode} onChange={event => setCardCode(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={64} placeholder="Escanea con el lector o pega el código" required /></label>
          <button type="submit" disabled={busy}>Buscar tarjeta</button>
        </form>
        <label>Buscar por nombre o teléfono <input type="search" value={lookup} onChange={event => setLookup(event.target.value)} /></label>
        {lookup.trim() && <div className="actions">
          {program.customers.filter(person => (person.display_name + ' ' + person.phone).toLocaleLowerCase()
            .includes(lookup.trim().toLocaleLowerCase())).slice(0, 8).map(person =>
            <button key={person.id} type="button" disabled={busy} onClick={() => { setCustomerId(person.id); setLookup('') }}>
              {person.display_name} · {person.phone}
            </button>)}
        </div>}
        <button type="button" className="primary" onClick={() => setNewCustomer(!newCustomer)}>{newCustomer ? 'Cancelar registro' : 'Nuevo cliente'}</button>
        {newCustomer && <form className="loyalty-form" onSubmit={register}>
          <label>Nombre <input name="name" maxLength={120} required /></label>
          <label>Teléfono <input name="phone" type="tel" autoComplete="off" required /></label>
          <button className="primary" disabled={busy}>Registrar cliente</button>
        </form>}
      </section>}
      {customer && <div className="loyalty-columns" key={customer.id}>
        <section className="panel">
          <div className="loyalty-balance"><h2>{customer.display_name}</h2><strong>{formatPoints.format(customer.points)} pts</strong>
            <button type="button" disabled={busy} onClick={() => { setCustomerId(''); setMessage(''); setCardCode(''); setRuleId('') }}>Cambiar cliente</button>
          </div>
          <button type="button" className="primary" disabled={busy} onClick={() => void record()}>
            Registrar visita · +{business.points_per_visit} pts
          </button>
          {program.rules.some(rule => rule.active) && <form className="loyalty-form" onSubmit={event => {
            event.preventDefault()
            if (ruleId) void record({ rule: ruleId })
          }}>
            <label>Compra o promoción <select value={ruleId} onChange={event => setRuleId(event.target.value)}>
              <option value="">Elige el motivo</option>
              {program.rules.filter(rule => rule.active).map(rule => <option key={rule.id} value={rule.id}>{rule.name} · +{rule.points} pts</option>)}
            </select></label>
            <button disabled={busy || !ruleId}>Aplicar puntos</button>
          </form>}
          {activeRewards.length > 0 && <details>
            <summary>Canjear recompensa</summary>
            <div className="loyalty-tiles">{activeRewards.map(reward => <article className="loyalty-tile" key={reward.id}>
              <h3>{reward.name}</h3><strong>{formatPoints.format(reward.cost)} pts</strong>
              <button type="button" disabled={busy || (customer.points < reward.cost && retry.current?.action !== JSON.stringify({ reward: reward.id }))} onClick={() => {
                if (window.confirm('¿Canjear ' + reward.name + ' por ' + reward.cost + ' puntos?')) void record({ reward: reward.id })
              }}>Canjear</button>
            </article>)}</div>
          </details>}
          {canManage && <details>
            <summary>Ajustar puntos</summary>
            <form className="loyalty-form" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const delta = Number(data.get('points')) * (data.get('direction') === 'remove' ? -1 : 1)
              const reason = String(data.get('reason')).trim()
              if (reason) void record({ delta, reason })
              else setMessage('Escribe el motivo del ajuste.')
            }}>
              <label>Operación <select name="direction"><option value="add">Sumar</option><option value="remove">Quitar</option></select></label>
              <label>Puntos <input name="points" type="number" min={1} max={100000} required /></label>
              <label>Motivo <input name="reason" maxLength={200} required /></label>
              <button disabled={busy}>Guardar ajuste</button>
            </form>
          </details>}
        </section>
        <CustomerCard client={client} businessId={id} customer={customer} canManage={canManage} />
      </div>}
    </>}

    {view === 'rewards' && <><PointRules client={client} businessId={id} rules={program.rules}
      visitPoints={business.points_per_visit} canManage={canManage} busy={busy} run={run} /><div className="loyalty-columns">
      <section className="panel"><h2>Catálogo de recompensas</h2>
        <div className="loyalty-tiles">{(canManage ? program.rewards : activeRewards).map(reward => <article className="loyalty-tile" key={reward.id}>
          <h3>{reward.name}</h3><small>{reward.active ? 'Activa' : 'Retirada'}</small><strong>{formatPoints.format(reward.cost)} pts</strong>
          {canManage && <div className="actions">
            <button type="button" disabled={busy} onClick={() => setRewardEdit(reward)}>Editar</button>
            <button type="button" disabled={busy} onClick={() => toggleReward(reward)}>{reward.active ? 'Retirar' : 'Activar'}</button>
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
    </div></>}

    {view === 'history' && <section className="panel">
      <h2>Actividad de fidelización</h2>
      <label>Filtrar los últimos 30 movimientos <select value={historyFilter} onChange={event => setHistoryFilter(event.target.value)}>
        {historyOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {historyFilter !== 'all' && <div className="actions">
        <button type="button" onClick={event => {
          event.currentTarget.closest('section')?.querySelector('select')?.focus()
          setHistoryFilter('all')
        }} aria-label="Quitar filtro de actividad">
          {historyOptions.find(([value]) => value === historyFilter)?.[1]} <span aria-hidden="true">×</span>
        </button>
      </div>}
      <p className="muted" role="status">{formatPoints.format(entries.length)} {entries.length === 1 ? 'movimiento' : 'movimientos'}</p>
      {activity(entries)}
    </section>}
  </>
}
