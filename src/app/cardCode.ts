export const cardPrefix = 'LKLOYALTY:'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function readCardToken(value: string) {
  const code = value.trim()
  const token = code.slice(cardPrefix.length)
  return code.startsWith(cardPrefix) && uuid.test(token) ? token : null
}

export function cardLink(page: string, code: string, portal?: string) {
  const token = readCardToken(code)
  if (!token) throw Error('Código de tarjeta inválido.')
  const url = new URL(page)
  url.search = ''
  url.hash = 'tarjeta=' + token + (portal && uuid.test(portal) ? '&acceso=' + portal : '')
  return url.href
}

export function cardCodeFromFragment(fragment: string) {
  const token = /^#tarjeta=([0-9a-f-]+)(?:&acceso=[0-9a-f-]+)?$/i.exec(fragment)?.[1]
  return token && uuid.test(token) ? cardPrefix + token : null
}

export function cardPortalFromFragment(fragment: string) {
  const portal = new URLSearchParams(fragment.slice(1)).get('acceso')
  return portal && uuid.test(portal) ? portal : null
}
