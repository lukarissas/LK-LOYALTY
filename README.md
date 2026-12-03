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
En el panel conectado, propietarios y administradores pueden emitir, descargar,
reemplazar y revocar la tarjeta QR de un cliente. El personal puede pegar el
código o usar un lector que escriba en el campo de búsqueda de tarjeta. El QR
lleva un identificador aleatorio y la base conserva su huella. Una tarjeta
reemplazada o revocada deja de resolver de inmediato.

La lectura con la cámara integrada, la vista pública del cliente, los planes y
el panel interno se incorporan en fases posteriores.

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
