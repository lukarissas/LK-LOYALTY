import { Buffer } from 'node:buffer'
import { PKPass } from 'npm:passkit-generator@3.5.7'
import { importPKCS8, SignJWT } from 'npm:jose@5.10.0'

const env = (name: string) => Deno.env.get(name)?.trim() || ''
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
}
const appleKeys = [
  'LOYALTY_APPLE_PASS_TYPE', 'LOYALTY_APPLE_TEAM', 'LOYALTY_APPLE_WWDR',
  'LOYALTY_APPLE_CERT', 'LOYALTY_APPLE_KEY', 'LOYALTY_APPLE_ICON', 'LOYALTY_APPLE_ICON_2X',
]
const googleKeys = ['LOYALTY_GOOGLE_CLASS_ID', 'LOYALTY_GOOGLE_EMAIL', 'LOYALTY_GOOGLE_KEY']
const tokenFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function json(body: unknown, status = 200) {
  return Response.json(body, { headers, status })
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers })
  if (request.method !== 'POST') return json({ error: 'Método no disponible.' }, 405)

  try {
    const form = request.headers.get('content-type')?.includes('application/x-www-form-urlencoded')
    const data = form ? Object.fromEntries(await request.formData()) : await request.json()
    const token = typeof data?.token === 'string' ? data.token.toLowerCase() : ''
    if (!tokenFormat.test(token)) return json({ error: 'Código de tarjeta inválido.' }, 400)
    const action = data?.action
    if (!['availability', 'apple', 'google'].includes(action)) return json({ error: 'Acción inválida.' }, 400)
    const apple = appleKeys.every(key => env(key))
    const google = googleKeys.every(key => env(key))
    if (!apple && !google && action === 'availability') return json({ apple, google })

    const key = env('SUPABASE_SERVICE_ROLE_KEY')
    const lookup = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/loyalty_wallet_business', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token }),
    })
    if (!lookup.ok) return json({ error: 'No se pudo comprobar la tarjeta.' }, 502)
    const business = await lookup.json()
    if (typeof business !== 'string' || !business) return json({ error: 'Esta tarjeta ya no está activa.' }, 404)
    if (action === 'availability') return json({ apple, google })

    const code = 'LKLOYALTY:' + token
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    const serial = Buffer.from(digest).toString('hex')
    if (action === 'apple' && apple) {
      const pass = new PKPass({
        'icon.png': Buffer.from(env('LOYALTY_APPLE_ICON'), 'base64'),
        'icon@2x.png': Buffer.from(env('LOYALTY_APPLE_ICON_2X'), 'base64'),
        'pass.json': Buffer.from('{}'),
      }, {
        wwdr: env('LOYALTY_APPLE_WWDR'),
        signerCert: env('LOYALTY_APPLE_CERT'),
        signerKey: env('LOYALTY_APPLE_KEY'),
        signerKeyPassphrase: env('LOYALTY_APPLE_KEY_PASSPHRASE') || undefined,
      }, {
        formatVersion: 1, serialNumber: serial, description: 'Tarjeta de fidelización',
        organizationName: 'Lukaris',
        passTypeIdentifier: env('LOYALTY_APPLE_PASS_TYPE'), teamIdentifier: env('LOYALTY_APPLE_TEAM'),
        backgroundColor: 'rgb(25, 26, 30)', foregroundColor: 'rgb(255, 255, 255)',
        labelColor: 'rgb(223, 194, 139)', logoText: 'LK LOYALTY',
      })
      pass.type = 'storeCard'
      pass.primaryFields.push({ key: 'business', label: 'NEGOCIO', value: business })
      pass.setBarcodes({ format: 'PKBarcodeFormatQR', message: code, messageEncoding: 'iso-8859-1' })
      return new Response(new Uint8Array(pass.getAsBuffer()), {
        headers: { ...headers, 'Content-Type': 'application/vnd.apple.pkpass',
          'Content-Disposition': 'attachment; filename="lukaris-loyalty.pkpass"' },
      })
    }
    if (action === 'google' && google) {
      const classId = env('LOYALTY_GOOGLE_CLASS_ID')
      const issuer = classId.split('.')[0]
      const key = await importPKCS8(env('LOYALTY_GOOGLE_KEY').replaceAll('\\n', '\n'), 'RS256')
      const jwt = await new SignJWT({
        typ: 'savetowallet',
        payload: { loyaltyObjects: [{
          id: issuer + '.' + serial, classId, state: 'ACTIVE', accountName: business,
          barcode: { type: 'QR_CODE', value: code },
        }] },
      }).setProtectedHeader({ alg: 'RS256' }).setIssuer(env('LOYALTY_GOOGLE_EMAIL')).setAudience('google')
        .setIssuedAt().setExpirationTime('5m').sign(key)
      return json({ url: 'https://pay.google.com/gp/v/save/' + jwt })
    }
    return json({ error: 'Esta billetera aún no está disponible.' }, 503)
  } catch {
    return json({ error: 'No se pudo preparar la tarjeta. Usa el QR de tu tarjeta web.' }, 500)
  }
})
