# LK LOYALTY v0.2.0
Demostración React de fidelización. Solo datos ficticios, almacenados localmente. No incluye autenticación ni backend activo.

`npm install` y `npm run dev` para desarrollo. GitHub Actions publica `dist` en Pages.

## Piloto conectado

La compilación normal sigue publicando la demo. Para probar el piloto con un
proyecto independiente de Supabase, aplica la migración en `supabase/migrations`,
crea el usuario de prueba en Supabase Auth y asígnale una membresía activa en
`loyalty_members` para un negocio en `loyalty_businesses`. Esa asignación se hace
desde el entorno administrativo, con un rol `owner`, `admin` o `staff`.

En `.env.loyalty-connected.local`, configura
`VITE_LOYALTY_SUPABASE_URL` y `VITE_LOYALTY_SUPABASE_PUBLISHABLE_KEY` con la URL
y clave pública del proyecto de fidelización. Ejecuta:

```sh
npm ci
npm run typecheck
npm test
npm run dev -- --mode loyalty-connected
```

Para compilar ese modo usa `npm run build -- --mode loyalty-connected`.
El piloto admite ingreso, registro de clientes, creación de recompensas,
puntos por visita, canjes e historial. Usa datos ficticios durante la validación.
La tarjeta QR, los planes y el panel interno se incorporan en fases posteriores.
