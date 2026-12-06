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
### Caja y programa

Caja abre al entrar. El personal escanea una tarjeta, busca a un cliente por
nombre o teléfono o registra uno nuevo. Desde el mismo lugar puede emitir la
primera tarjeta, registrar una visita, aplicar una regla de compra o promoción y
canjear una recompensa. La emisión muestra un QR que el cliente escanea una sola
vez para abrir su tarjeta web. En la próxima visita, caja escanea el QR de esa
tarjeta.

En Programa, el propietario o administrador puede crear, editar y pausar reglas
con un motivo y puntos fijos por operación. Los puntos por visita se editan en
Configuración. Los administradores y propietarios pueden sumar o quitar puntos
con un motivo desde Caja. Actividad conserva el motivo aplicado y el saldo
resultante. Reemplazar o revocar una tarjeta también requiere estos roles.

### Apple Wallet y Google Wallet

Aplica las migraciones en orden y publica la función Supabase `loyalty-wallet`
con la configuración de `supabase/config.toml`. La función usa
`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en el servidor para comprobar la
tarjeta. Los secretos de firma se configuran en Supabase por entorno.

| Wallet | Secretos |
| --- | --- |
| Apple | `LOYALTY_APPLE_PASS_TYPE`, `LOYALTY_APPLE_TEAM`, `LOYALTY_APPLE_WWDR`, `LOYALTY_APPLE_CERT`, `LOYALTY_APPLE_KEY`, `LOYALTY_APPLE_ICON`, `LOYALTY_APPLE_ICON_2X`. Usa PEM para los certificados y la clave, y base64 de PNG para los iconos. Si la clave está cifrada, agrega `LOYALTY_APPLE_KEY_PASSPHRASE`. |
| Google | `LOYALTY_GOOGLE_CLASS_ID`, `LOYALTY_GOOGLE_EMAIL` y `LOYALTY_GOOGLE_KEY`. Usa una clase de fidelización del emisor ya creada y una cuenta de servicio autorizada con clave privada PEM PKCS#8. |

La tarjeta web muestra el botón de cada billetera cuando su emisor está
configurado. Los pases contienen el mismo QR que la tarjeta web. Caja verifica
el código y consulta el saldo vigente. Al reemplazar o revocar una tarjeta,
su QR deja de resolver aunque el pase anterior siga visible en la billetera.

### Etiquetas NFC

Emite una tarjeta desde el piloto conectado y graba su enlace como registro URL
NDEF. En un navegador compatible, el piloto puede escribir directamente en una
etiqueta vacía. Para otros dispositivos, copia el enlace a una app de escritura
NFC. Al leer la etiqueta se abre una tarjeta web con el QR y el código. El código
viaja en el fragmento y la vista no consulta datos del cliente.
El personal debe validar el código dentro de su propio negocio. Al reemplazar
una tarjeta, graba el enlace nuevo en la etiqueta. La etiqueta anterior seguirá
abriendo su página, pero su código ya no se puede validar.

### Lectura en caja

El cliente abre su tarjeta web en el celular. En la pantalla Operación, el
empleado puede escanear el QR con la cámara de su equipo. Un lector 2D con modo
teclado también funciona al enfocar el campo Lector de caja. Si el lector no
envía Enter, pulsa Buscar tarjeta. En ambos casos, la aplicación valida la
tarjeta dentro del negocio de la sesión. Registrar una visita o un canje sigue
siendo una acción del empleado.

Los despliegues conectados son `/piloto/` para staging y `/comercial/` para
producción. El enlace de cliente conserva el entorno donde se emitió. La
emulación de tarjeta NFC del celular y los pases NFC de Wallet requieren una
integración nativa o un terminal y emisor compatibles.

### Acceso unificado con LK ONE

Para entrar usa **Mis aplicaciones** en LK ONE. Cloudflare Pages sirve el
piloto o la versión comercial bajo `/loyalty/` en el mismo origen que su portal
y con el mismo proyecto Supabase. Así se reutiliza la sesión sin transferir
credenciales entre dominios. La aplicación comprueba la licencia y la membresía
del negocio. Los enlaces directos de GitHub Pages abren el login del entorno
correspondiente. Las tarjetas públicas siguen abriendo desde sus enlaces QR/NFC.

### Planes y sedes

Basic y Pro permiten una sede. Pro y Business incluyen estadísticas ampliadas.
Business habilita la creación de sedes desde el panel de administración de la
sede principal. Cada sede tiene clientes, puntos, reglas, QR e historial propios.
Los propietarios y administradores activos de la sede principal se sincronizan
con las sedes creadas. Una reducción de plan conserva sus datos y suspende la
operación de las sedes adicionales.

El backend administrativo asigna el plan mediante
`loyalty_assign_plan(organization_id, business_id, plan, state, ends_at)` con
el rol de servicio. La sede principal y su dueño deben existir. El dueño
también debe tener un acceso activo de propietario o administrador en la
organización. Los planes son `basic`, `pro` y `business`. El estado
`trial` inicia siete días y conserva el vencimiento si se cambia el plan
durante la prueba. Para asignar una licencia vigente usa `active` y,
si corresponde, una fecha final. Este flujo asigna acceso comercial y no
procesa pagos.

La migración conserva Pro en las licencias anteriores y vincula los negocios
cuya organización se puede identificar de forma inequívoca. Aplica la migración
antes de publicar una compilación conectada que use estas funciones.
