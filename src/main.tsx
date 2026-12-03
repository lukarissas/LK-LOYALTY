import React from 'react'
import ReactDOM from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import { HashRouter } from 'react-router-dom'
import App from './app/App'
import ConnectedLoyalty from './app/ConnectedLoyalty'
import { ContactlessCardPage } from './app/ContactlessCard'
import { cardCodeFromFragment } from './app/cardCode'
import './styles/global.css'

const url = import.meta.env.VITE_LOYALTY_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY?.trim()
const connected = import.meta.env.MODE === 'loyalty-connected'
const publicCard = connected ? cardCodeFromFragment(window.location.hash) : null
const portalApp = window.location.pathname === '/loyalty/'
const environment = import.meta.env.VITE_LOYALTY_ENVIRONMENT || 'Pruebas'
const loginOrigin = environment === 'Comercial' ? 'https://lk-one-production.pages.dev' : 'https://staging.lukaris.one'
const loginLink = loginOrigin + '/?portal=1&producto=loyalty'
const client = connected && portalApp && !publicCard && url && key?.startsWith('sb_publishable_')
  ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null

if (connected && !portalApp && !publicCard) window.location.replace(loginLink)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {publicCard ? <ContactlessCardPage code={publicCard} /> : connected ?
      !portalApp ? <main className="main"><a href={loginLink}>Entrar con tu cuenta Lukaris</a></main> :
      client ? <ConnectedLoyalty client={client} environment={environment} /> :
      <main className="main"><p role="alert">Falta configurar el proyecto de LK LOYALTY.</p></main> :
      <HashRouter><App /></HashRouter>}
  </React.StrictMode>,
)
