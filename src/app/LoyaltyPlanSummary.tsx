export const loyaltyPlans = {
  basic: { name: 'Basic', monthly: 10, annual: 108, analytics: false, locations: 'Una sede' },
  pro: { name: 'Pro', monthly: 20, annual: 216, analytics: true, locations: 'Una sede' },
  business: { name: 'Business', monthly: 40, annual: 432, analytics: true, locations: 'Varias sedes' },
} as const

export type LoyaltyPlanAccess = {
  business_id: string
  organization_id: string
  plan: keyof typeof loyaltyPlans
  state: 'active' | 'trial'
  ends_at: string | null
  can_add_location: boolean
}

const date = new Intl.DateTimeFormat('es', { dateStyle: 'medium' })

export function LoyaltyPlanSummary({ access }: { access?: LoyaltyPlanAccess }) {
  return <details className="panel">
    <summary>{access ? 'Plan ' + loyaltyPlans[access.plan].name : 'Comparar planes'}
      {access?.state === 'trial' && access.ends_at && ' · Prueba hasta el ' + date.format(new Date(access.ends_at))}
    </summary>
    <p>Todos incluyen clientes ilimitados, tarjeta con QR, puntos, recompensas e historial.</p>
    <div className="loyalty-tiles">
      {Object.entries(loyaltyPlans).map(([id, plan]) => <article className="loyalty-tile" key={id}>
        <h3>{plan.name}{access?.plan === id && ' · Tu plan'}</h3>
        <p>US${plan.monthly} al mes o US${plan.annual} al año</p>
        <ul>
          <li>{plan.locations}</li>
          {plan.analytics && <li>Estadísticas ampliadas</li>}
          {id === 'business' && <li>Administración de sedes desde el mismo panel</li>}
        </ul>
      </article>)}
    </div>
  </details>
}
