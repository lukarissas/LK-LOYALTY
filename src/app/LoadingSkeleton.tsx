export function LoadingSkeleton({ label = 'Cargando información' }: { label?: string }) {
  return <div className="lk-skeleton" role="status">
    <span className="lk-sr-only">{label}</span>
    <div className="lk-skeleton-content" aria-hidden="true">
      <i />
      <div>{[0, 1, 2].map(index => <article key={index}><i /><i /></article>)}</div>
    </div>
  </div>
}
