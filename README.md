# Plataforma de Transparencia Financiera CGPA

Este repositorio contiene la plataforma de transparencia financiera para el Centro General de Padres (CGPA), desarrollada utilizando una arquitectura de monorepo gestionada con **pnpm**.

El objetivo de este proyecto es permitir a la directiva del CGPA gestionar y publicar reportes financieros, mientras que los apoderados pueden visualizarlos en tiempo real y con total transparencia.

## 🚀 Stack Tecnológico

- **Gestor de Paquetes:** [pnpm](https://pnpm.io/) (Workspaces)
- **Frontend (Cliente):** [Vue 3](https://vuejs.org/) + [Vite](https://vitejs.dev/) + TypeScript + Tailwind CSS / DaisyUI
- **Backend (API):** [NestJS](https://nestjs.com/) + TypeScript
- **Base de Datos y Storage:** Google Cloud Firestore (NoSQL) y Firebase Storage
- **Autenticación:** Firebase Auth
- **Entorno de Desarrollo:** [Google Project IDX](https://idx.dev/) (Definido con Nix)
- **CI/CD:** GitHub Actions

## 📂 Estructura del Monorepo

```text
/
├── apps/
│   ├── client/       # Aplicación Vue 3 (SPA/PWA) a desplegar en Firebase Hosting.
│   └── api/          # Servidor NestJS a desplegar en Google Cloud Run.
├── packages/
│   └── shared/       # Lógica compartida, tipos de TypeScript y esquemas de validación Zod.
├── .idx/
│   └── dev.nix       # Entorno preconfigurado para Project IDX.
├── Dockerfile        # Build multi-stage para containerizar la API.
├── firebase.json     # Configuración para Firebase Hosting y Emuladores locales.
└── firestore.rules   # Reglas de Seguridad (Zero Trust).
```

---

## 🌐 Sitio institucional (Google Workspace for Nonprofits)

El cliente dejó de ser solo el tablero de transparencia: ahora es el **sitio web institucional
oficial** del Centro General de Padres y Apoderados del Liceo Alexander Graham Bell, publicado en
`https://cgpagrahambell.cl`.

### Rutas públicas

| Ruta | Contenido |
|---|---|
| `/` | Portada institucional: nombre legal, personalidad jurídica, misión, programas, resumen de rendición de cuentas y últimos comunicados. |
| `/nosotros` | Misión, visión, objetivos, programas, historia, ficha legal y directiva vigente (`#directiva`). |
| `/proyectos` | Proyectos financiados con su ejecución presupuestaria. |
| `/transparencia` | Saldo del fondo general y detalle de movimientos con respaldo e integridad verificable. |
| `/comunicados` | Comunicados oficiales de la directiva. |
| `/pagar` | Botón de pago Khipu para pagar la cuota anual 2027 por familia o realizar una donación voluntaria mediante transferencia bancaria. |
| `/contacto` | Datos de la organización y formulario que persiste el mensaje en la bandeja de la directiva. |

Las rutas internas (`/login`, `/registro-interno-agb`, `/validar/:uuid`, `/admin/**`) y los
retornos de pago (`/pagar/confirmacion`, `/pagar/cancelado`) quedan fuera del catálogo público y
no se indexan.

### Origen del contenido

El texto legal, la misión y la directiva viven en `apps/client/src/content/institutional.ts` y se
editan por Pull Request. Las noticias y avisos se gestionan desde el panel de administración
(colección `comunicados`).

La lista canónica de páginas públicas está en `apps/client/src/content/public-routes.ts` y alimenta
el menú de navegación, los metadatos, el prerender y el `sitemap.xml`.

### Prerender estático

`pnpm --filter @cgpa/client build` ejecuta, después de `vite build`,
`apps/client/scripts/prerender.mjs`, que renderiza cada ruta pública en Chrome headless y escribe
`dist/<ruta>.html` junto con un `sitemap.xml` actualizado. Con `cleanUrls` habilitado en
`firebase.json`, `/nosotros` se sirve desde `nosotros.html`. Esto garantiza que el contenido
institucional esté presente en el HTML sin depender de JavaScript.

| Variable | Uso |
|---|---|
| `CHROME_PATH` | Ruta al binario de Chrome cuando no se detecta automáticamente. |
| `PRERENDER_STRICT=1` | Hace fallar el build si no hay Chrome disponible. |
| `PRERENDER_SETTLE_MS` | Espera adicional antes de capturar el HTML (por defecto 400 ms). |
| `PRERENDER_DATA_TIMEOUT_MS` | Espera máxima a que se resuelvan los bloques con datos dinámicos, para no grabar un indicador de carga en el HTML estático (por defecto 8000 ms). |

Los runners `ubuntu-latest` de GitHub Actions ya incluyen Chrome. Si el script no encuentra un
navegador, omite el prerender con una advertencia y el build continúa (salvo `PRERENDER_STRICT=1`).

El script guarda en `dist/.prerender-shell.html` una copia normalizada de la plantilla generada por
Vite, que reutiliza mientras no se vuelva a compilar. Eso lo hace determinista: ejecutarlo dos veces
seguidas produce exactamente los mismos archivos. `vite build` vacía el directorio, así que la
plantilla siempre se regenera tras cada compilación. Firebase Hosting no publica ese archivo porque
las reglas de `firebase.json` ignoran los nombres que empiezan por punto.

> Checklist de cumplimiento para la postulación: [google-workspace-nonprofits-checklist.md](docs/google-workspace-nonprofits-checklist.md)

---

## 💳 Botón de pago

La página `/pagar` permite pagar la **cuota anual 2027** o realizar una **donación voluntaria**
mediante **transferencia bancaria simplificada**. La implementación actual usa **Khipu (API v3)**.

- **Cuota anual:** `$10.000` por familia, no por estudiante. El monto viene sugerido y se puede
  ajustar para un pago parcial. Puede indicar familia o estudiante de forma opcional.
- **Donación voluntaria:** cualquier persona puede aportar un monto libre.
- **Comprobante:** al confirmarse el pago, la página de confirmación muestra un enlace al
  comprobante oficial emitido por Khipu. La aplicación no envía correo.

> **Documentación técnica completa:** [docs/integracion-pasarelas-pago.md](docs/integracion-pasarelas-pago.md)
> — arquitectura, modelo de datos, contrato `PasarelaPago` y **procedimiento paso a paso para
> agregar una pasarela nueva** (incluye notas de Webpay Plus).
> Prueba funcional real en producción: [docs/prueba-funcional-khipu-produccion.md](docs/prueba-funcional-khipu-produccion.md).
> Alternativa local con sandbox: [docs/prueba-funcional-khipu-sandbox.md](docs/prueba-funcional-khipu-sandbox.md).
> Especificación del proveedor vigente: [boton_de_pago.md](docs/boton_de_pago.md).

### Flujo

1. El pagador elige **cuota anual** o **donación**, completa nombre, correo, monto y, si es cuota,
   familia o estudiante opcional en `/pagar`.
2. `POST /api/pagos/:proveedor` valida el payload, deriva el asunto en el servidor (el pagador no
   puede cambiarlo), genera el `transaction_id` interno y crea el cobro en la pasarela. El backend
   devuelve `payment_url` y el frontend redirige al portal de pago.
3. El pagador paga y vuelve a `/pagar/confirmacion?transaction_id=…` o
   `/pagar/cancelado?transaction_id=…`.
4. La pasarela notifica a `POST /api/pagos/:proveedor/webhook`.
5. El backend **nunca confía en el cuerpo de la notificación**: cada pasarela verifica el pago
   servidor a servidor y solo entonces se actualiza el registro local. El proceso es idempotente y
   valida que el monto y la moneda coincidan con el cobro original.
6. Si el pago queda `PAGADO`, la confirmación muestra el enlace **“Descargar comprobante”**
   (`recibo_url`). Los pagos antiguos sin comprobante se completan al abrir la confirmación.
7. La directiva revisa el cobro en `/admin/pagos` y lo concilia manualmente con la contabilidad.

### Endpoints

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| `POST` | `/api/pagos/:proveedor` | Público | Crea el cobro y devuelve `payment_url`. |
| `POST` | `/api/pagos/:proveedor/webhook` | Público | Recibe la notificación y verifica el pago. |
| `GET` | `/api/pagos/:transactionId` | Público | Estado del cobro (sin datos personales ni tokens; incluye `recibo_url` si está `PAGADO`). |
| `GET` | `/api/pagos` | `ADMIN` activo | Últimos 200 cobros para la directiva. |

Valores de `:proveedor`: `khipu`.

### Arquitectura

El orquestador ([pagos.service.ts](apps/api/src/pagos/pagos.service.ts)) concentra la persistencia,
la idempotencia y las transiciones de estado; no conoce detalles de ningún proveedor. Cada pasarela
implementa el contrato [PasarelaPago](apps/api/src/pagos/pasarelas/pasarela-pago.interface.ts)
(`crearCobro`, `extraerReferenciaNotificacion`, `verificarPago`) y se registra en
[pagos.module.ts](apps/api/src/pagos/pagos.module.ts).

Agregar un método de pago nuevo no requiere tocar el orquestador, las reglas de Firestore ni las
páginas de confirmación. El procedimiento completo está en
[integracion-pasarelas-pago.md § 8](docs/integracion-pasarelas-pago.md#8-procedimiento-agregar-una-nueva-pasarela).

### Persistencia

Los cobros se guardan en la colección `pagos`, usando el `transaction_id` como id del documento y
con un campo `proveedor` que indica la pasarela. Además de los datos del pagador y del cobro, cada
registro guarda `tipo_aporte` (`CUOTA_ANUAL`/`DONACION`), `periodo` (año de la cuota),
`estudiante` (opcional, solo cuota) y `recibo_url` (comprobante oficial, solo pagos `PAGADO`). Los
estados internos son `PENDIENTE`, `PAGADO`, `CANCELADO` y `FALLIDO`; cada pasarela los traduce desde
su propio vocabulario (`done`, `verifying`, `pending` en Khipu).

La directiva revisa los cobros en **`/admin/pagos`**: fecha, tipo, monto, estado, pagador,
familia o estudiante, banco, referencia y enlace al comprobante. Los pagos `PENDIENTE` se ocultan
por defecto en la tabla; se pueden mostrar con la casilla **“Mostrar pagos pendientes”** o con el
filtro de estado, sin borrar ni cambiar su estado. La misma vista incluye los errores reales de las
pasarelas.

> El pago confirmado **no** crea automáticamente una transacción de ingreso: la directiva decide
> cuándo conciliarlo en la contabilidad del CGPA con su respaldo correspondiente.

### Errores de pasarelas

Los errores reales de creación y verificación de cobros se guardan en la colección
**`pagos_errores`** (configurable con `PAGOS_ERRORES_COLECCION`). Cada registro incluye la pasarela,
la operación (`CREAR_COBRO`/`VERIFICAR_PAGO`), el origen (`API`/`WEBHOOK`/`CONSULTA_ESTADO`), el
estado HTTP, el código y un mensaje saneado del proveedor. No se guarda el cuerpo crudo ni datos
personales.

El registro es agnóstico a la pasarela: cualquier implementación de `PasarelaPago` que lance
`ErrorPasarela` queda registrada por el orquestador. La directiva los revisa en la sección
**“Errores de pasarelas”** de `/admin/pagos`.

### Variables de entorno (`apps/api`)

| Variable | Obligatoria | Descripción |
|---|---|---|
| `KHIPU_API_KEY` | Sí (si Khipu está activo) | API Key de producción creada en el portal de Khipu (cabecera `x-api-key`). Sin ella, `/pagos/khipu` responde `503`. |
| `KHIPU_API_BASE_URL` | No | Base de la API v3 (por defecto `https://payment-api.khipu.com/v3`). |
| `PUBLIC_API_URL` | No | URL pública de la API; de ella se deriva `<…>/pagos/<proveedor>/webhook`. En producción: `https://cgpagrahambell.cl/api`. |
| `CLIENT_BASE_URL` | No | URL del frontend para `return_url` y `cancel_url`. En producción: `https://cgpagrahambell.cl`. |
| `PAGO_TTL_DIAS` | No | Vigencia de cada cobro en días (por defecto `7`). |
| `PAGOS_COLECCION` | No | Colección de Firestore (por defecto `pagos`). En producción se fija a `pagos`; `pagos_sandbox` queda solo para pruebas locales aisladas. |
| `PAGOS_ERRORES_COLECCION` | No | Colección de errores de pasarelas (por defecto `pagos_errores`). |
| `REGISTRO_HABILITADO` | No | `false` por defecto. Solo con `true` se permite `POST /api/usuarios/registro`; el sitio muestra el aviso de invitación. |

Variables del cliente (`apps/client`):

| Variable | Obligatoria | Descripción |
|---|---|---|
| `VITE_REGISTRO_HABILITADO` | No | Espejo de `REGISTRO_HABILITADO`. Si no vale `true`, `/registro-interno-agb` muestra el aviso y oculta el formulario. |

> La **llave de cobrador** (merchant secret) no es la API Key. Se usa para verificar la firma HMAC
> del webhook y no se guarda en el repositorio. Esta entrega no implementa la verificación de
> `x-khipu-signature`; la verificación servidor a servidor es el control principal.

### Seguridad

- Las credenciales, el asunto y las URLs de retorno se generan solo en el backend; el cliente no
  puede alterarlas.
- El webhook solo aporta una referencia; el estado real siempre se obtiene desde la pasarela.
- Un pago `PAGADO` nunca retrocede por una notificación duplicada o fuera de orden.
- Una notificación de una pasarela distinta a la del cobro se descarta.
- Las reglas de Firestore bloquean toda lectura/escritura directa a `pagos` y a `pagos_errores`.
- La consulta pública omite correo, nombre, familia o estudiante y `token_notificacion`; esos datos
  solo se ven en `/admin/pagos` con un ADMIN activo.
- Los errores de comunicación con la pasarela se registran en `pagos_errores` y se consultan solo
  desde `/admin/pagos` con un ADMIN activo.

### Publicación del botón

El botón está publicado desde el inicio del período de cuotas. El interruptor está en
[`apps/client/src/content/public-routes.ts`](apps/client/src/content/public-routes.ts):

```ts
export const PAGOS_HABILITADOS = true;
```

Si se necesita ocultarlo temporalmente, cambiar a `false` y hacer un nuevo release: `/pagar` se
sigue prerenderizando y se puede abrir directo, pero no aparece en el menú, el pie ni el
`sitemap.xml`. El procedimiento completo está en
[docs/prueba-funcional-khipu-produccion.md](docs/prueba-funcional-khipu-produccion.md).

---

## 🛠️ Puesta en Marcha (Desde Cero)

Sigue estos pasos para configurar el proyecto en un entorno local o de desarrollo.

### 1. Prerrequisitos
- **Node.js 24** o superior.
- **pnpm** instalado globalmente (`npm install -g pnpm`).
- **Java** (necesario para levantar los emuladores locales de Firebase).
- **Firebase CLI** instalado globalmente (`npm install -g firebase-tools`).

*(Nota: Si usas Google Project IDX, el entorno y las extensiones se configuran automáticamente).*

### 2. Instalación de Dependencias
Instala todas las dependencias del monorepo ejecutando el siguiente comando en la raíz del proyecto:
```bash
pnpm install
```

### 3. Configuración de Variables de Entorno
Copia los archivos de ejemplo de variables de entorno del cliente y de la API:
```bash
cp apps/client/.env.example apps/client/.env
cp apps/api/.env.example apps/api/.env
```
Edita `apps/client/.env` con las claves correspondientes de tu proyecto en la Consola de Firebase.
En `apps/api/.env` configura `DOCUMENT_SALT` y, si vas a probar el botón de pago, las variables
`KHIPU_*` y `PUBLIC_API_URL` descritas en [Botón de pago](#-botón-de-pago).

> El pago con Khipu no funciona en modo offline: su webhook debe ser accesible desde internet. En
> local, expón la API con un túnel (por ejemplo `ngrok http 3000`) y usa esa URL en `PUBLIC_API_URL`.

### 4. Iniciar Emuladores de Firebase (Desarrollo Local)
Para probar todo en local de forma aislada (sin afectar producción), inicia los emuladores:
```bash
firebase emulators:start --project demo-cgpa-platform
```
> **Nota:** Usar el prefijo `demo-` en el ID de proyecto permite trabajar 100% offline sin necesidad de tener credenciales de Google Cloud configuradas en local.

### 5. Levantar los Servicios (Frontend y Backend)
En una nueva terminal en la raíz del proyecto, ejecuta:
```bash
pnpm run dev
```
Este comando levantará en paralelo el backend (API en NestJS) y el frontend (Cliente en Vue).

---

## 🔑 Configuración del Primer Administrador (Producción)

El sistema utiliza una arquitectura **Zero Trust** validando no solo en la base de datos, sino también mediante **Custom Claims** de Firebase Auth. Por defecto, los nuevos registros quedan en estado `PENDIENTE`.

Para asignar el rol de Administrador Principal (`ADMIN`) a la primera cuenta y poder gestionar la plataforma:

1. El registro público está cerrado por defecto. Para crear la primera cuenta, abre
   temporalmente el registro con `REGISTRO_HABILITADO=true` y `VITE_REGISTRO_HABILITADO=true`,
   regístrate en `/registro-interno-agb` y vuelve a dejar ambas variables en `false`.
2. Abre una terminal en la carpeta `apps/api`.
3. Configura tus credenciales de servicio de Google Cloud para apuntar a producción y ejecuta el script `set-admin.ts`:
   ```bash
   # Exporta la variable apuntando a tu archivo de clave de servicio JSON
   export GOOGLE_APPLICATION_CREDENTIALS="/ruta/a/tu/firebase-adminsdk.json"
   
   # Ejecuta el script pasándole tu correo electrónico registrado
   npx ts-node set-admin.ts tu_correo@ejemplo.com
   ```
4. Recibirás un mensaje confirmando: `✅ Roles asignados exitosamente`.
5. **Inicia Sesión** de nuevo en el Frontend. A partir de ahora tendrás acceso completo como `ADMIN` y podrás aprobar a futuros usuarios desde el panel de "Usuarios Pendientes".

---

## 🔒 Seguridad y Consistencia

- **CSP en Report-Only:** `firebase.json` publica `Content-Security-Policy-Report-Only` con `report-uri /api/csp-report`; la API aplica cabeceras de endurecimiento con Helmet. El estado inicial del prerender viaja como JSON no ejecutable.
- **Zero Trust en Firestore:** Por defecto, las reglas de Firestore (`firestore.rules`) bloquean cualquier intento de escritura directa desde el cliente web.
- **Acceso administrativo:** la API aplica la matriz de acceso de forma global. Toda ruta administrativa exige token válido, cuenta activa y rol `ADMIN`; las rutas públicas (QR, transparencia y contacto) no exigen token.
- **Registro contenido:** `REGISTRO_HABILITADO=false` mantiene cerrado el registro público mientras la directiva define la política definitiva de invitaciones.
- **Backend Centralizado:** Toda la creación, modificación y subida de archivos se realiza mediante el backend `apps/api`, donde NestJS utiliza el *Firebase Admin SDK* y valida los Custom Claims.
- **Tipos Compartidos:** El paquete `packages/shared` actúa como la única fuente de la verdad para las interfaces (por ejemplo, esquemas de transacciones), impidiendo desajustes entre la API y el Frontend.

### Política de contenido de los comunicados

Los comunicados se guardan como Markdown y no admiten HTML crudo (RN-09). La API
rechaza con `400` las etiquetas HTML y los protocolos no seguros, y el cliente
sanea el HTML renderizado antes de mostrarlo. La [guía de autoría](docs/guia-autoria-comunicados.md)
describe lo que se puede usar; para revisar contenido antiguo existe la auditoría
de solo lectura `pnpm --filter @cgpa/api audit:markdown`.

### Informe de pentest y plan de remediación

El [informe de prueba de penetración](docs/INFORME-PENTEST-CGPA-2026-11-23.md) del 23 de noviembre de 2026 y su [plan de remediación](docs/PLAN-REMEDIACION-PENTEST-CGPA-2026-11-23.md) documentan los hallazgos, las reglas de negocio afectadas, los PRs de corrección y los criterios de verificación. El plan se ejecuta en PRs separados y ninguna remediación que modifique una regla de negocio se mergea sin la aprobación registrada.

---

## 🧪 Tests

El backend (`apps/api`) cuenta con una suite de tests completa ejecutada con **Jest** y **ts-jest**.

### Estrategia

| Tipo | Herramientas | Ubicación |
|------|-------------|-----------|
| Unitarios | Jest + `jest-mock-extended` | `apps/api/src/**/*.spec.ts` |
| E2E / Integración | Jest + Supertest | `apps/api/test/**/*.e2e-spec.ts` |

### Cobertura mínima exigida (gate del pipeline)

| Métrica | Umbral |
|---------|--------|
| Líneas | ≥ 80 % |
| Ramas | ≥ 75 % |
| Funciones | ≥ 80 % |
| Sentencias | ≥ 80 % |

### Tests E2E disponibles

- **`csp-report.e2e-spec.ts`** — Reportes CSP públicos y límite de tasa.
- **`proyectos.e2e-spec.ts`** — CRUD completo de proyectos con validación de presupuesto.
- **`transactions.e2e-spec.ts`** — Creación, listado y filtrado de transacciones financieras.
- **`usuarios.e2e-spec.ts`** — Registro, aprobación y gestión de roles de usuarios.
- **`documentos.e2e-spec.ts`** — QR público y matriz de acceso de documentos.
- **`libro-balance.e2e-spec.ts`** — Generación del libro de balance solo para ADMIN.
- **`registro.e2e-spec.ts`** — Contención del registro público.
- **`comunicados.e2e-spec.ts`** — Endpoint público, autenticación y CRUD de comunicados.
- **`mensajes.e2e-spec.ts`** — Formulario público de contacto, validación, filtro anti-spam y control de acceso por rol de la bandeja de la directiva.
- **`pagos.e2e-spec.ts`** — Botón de pago Khipu: creación pública de cuota y donación, validación, webhook JSON y form-urlencoded, consulta de estado e historial solo para ADMIN.
- **`app.e2e-spec.ts`** — Salud del servidor (`/health`).

### Ejecutar los tests localmente

```bash
# Desde la raíz del monorepo

# Tests unitarios (con cobertura)
pnpm --filter @cgpa/api test:cov

# Tests E2E
pnpm --filter @cgpa/api test:e2e

# Tests en modo watch (desarrollo)
pnpm --filter @cgpa/api test:watch
```

### Tests del cliente

El cliente (`apps/client`) usa **Vitest** con `happy-dom` y cubre el contenido institucional, los
utilidades de formato y de formulario, los metadatos por ruta, el layout público, las vistas
públicas y la estructura del router.

```bash
# Tests del cliente
pnpm --filter @cgpa/client test

# Modo watch
pnpm --filter @cgpa/client test:watch
```

> Los umbrales de cobertura están configurados en el campo `"jest"` del `apps/api/package.json`. Si no se alcanzan, el comando retorna código de salida ≠ 0 y bloquea el pipeline de CI.

---

## 🚀 Despliegue (CI/CD)

Todo el despliegue del proyecto está automatizado con tres flujos de trabajo de **GitHub Actions**.

### Diagrama de flujo

```
Pull Request abierto
       │
       ▼
┌─────────────────────────────────┐
│  PR — Verify & Preview          │
│  1. Unit Tests & Coverage ≥80%  │
│  2. Firebase Hosting Preview    │   ← URL de preview en el PR
└─────────────────────────────────┘

Merge a master
       │
       ▼
┌─────────────────────────────────┐
│  CI — Merge to master           │
│  1. Build verification          │   ← sanity-check de compilación
└─────────────────────────────────┘

Push de tag vX.Y.Z
       │
       ▼
┌──────────────────────────────────────────────┐
│  Release — Deploy to Production              │
│  1. Unit Tests & Coverage ≥80%               │
│  2. Firestore Rules Tests                    │
│  3. Deploy Frontend → Firebase Hosting live  │
│  4. Deploy Backend  → Google Cloud Run       │
│  5. Deploy Firebase Rules                    │
└──────────────────────────────────────────────┘
```

### `PR — Verify & Preview` (`firebase-hosting-pull-request.yml`)

Se ejecuta en cada **Pull Request** hacia cualquier rama.

1. **Unit Tests & Coverage** — Corre `pnpm test:cov --ci` en `apps/api`. Falla si algún umbral no se alcanza. El reporte de cobertura se sube como artefacto de GitHub Actions (retención 7 días).
2. **Firestore Rules Tests** — Levanta el emulador con Temurin 17 y ejecuta los casos permitidos y denegados de `apps/api/test/rules/`.
3. **Firebase Hosting Preview** — Si los tests pasan, despliega el frontend en un canal temporal de Firebase Hosting y publica la URL de preview como comentario en el PR.

### `CI — Merge to master` (`firebase-hosting-merge.yml`)

Se ejecuta en cada **push directo a `master`**.

1. **Build verification** — Instala dependencias y compila todo el monorepo (`pnpm install && pnpm run build`). Sirve como sanity-check; el despliegue a producción lo gestiona el flujo de Release.

### `Release — Deploy to Production` (`release-deploy.yml`)

Se ejecuta al hacer **push de un tag semántico** (`v*.*.*`).

1. **Unit Tests & Coverage** — Gate de calidad previo al deploy. El reporte de cobertura se guarda como artefacto de GitHub Actions durante 30 días.
2. **Firestore Rules Tests** — Prueba las reglas contra el emulador antes de publicarlas.
3. **Deploy Frontend → Firebase Hosting (live)** — Construye el cliente con Vite y lo publica en el canal `live` de Firebase Hosting.
4. **Deploy Backend → Cloud Run** — Despliega la imagen del backend en Google Cloud Run (`southamerica-west1`) usando `gcloud run deploy --source .` autenticado con `GCP_CREDENTIALS`. El tag de Cloud Run replica el semver del release (`.` → `-`, ej: `v1.2.3` → `v1-2-3`).
5. **Deploy Firebase Rules** — Publica `firestore.rules` y `storage.rules` con `firebase deploy --only firestore:rules,storage`; si el despliegue falla, el release falla.

> Los jobs de frontend, backend y reglas corren en paralelo una vez que pasan los tests. El despliegue de reglas no se salta: producción debe coincidir con el repositorio.

### Dockerfile (build multi-stage)

El backend se containeriza con un **Dockerfile multi-stage** en la raíz del monorepo para producir una imagen final mínima:

| Etapa | Base | Propósito |
|-------|------|-----------|
| `base` | `node:24-slim` | Activa `corepack` / pnpm |
| `build` | `base` | Instala deps, compila `shared` y `api`, crea bundle auto-contenido con `pnpm deploy --prod --legacy` |
| `prod` | `node:24-slim` | Imagen final mínima — sólo copia `/prod/api`, expone puerto 8080 |

```bash
# Build local de la imagen (desde la raíz del monorepo)
docker build -t cgpa-api .

# Ejecutar localmente
docker run -p 8080:8080 -e NODE_ENV=production cgpa-api
```

### Secretos requeridos en GitHub

| Secreto | Usado en |
|---------|----------|
| `VITE_FIREBASE_API_KEY` | PR Preview, CI Merge, Release |
| `VITE_FIREBASE_AUTH_DOMAIN` | PR Preview, CI Merge, Release |
| `VITE_FIREBASE_PROJECT_ID` | PR Preview, CI Merge, Release |
| `VITE_FIREBASE_STORAGE_BUCKET` | PR Preview, CI Merge, Release |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | PR Preview, CI Merge, Release |
| `VITE_FIREBASE_APP_ID` | PR Preview, CI Merge, Release |
| `FIREBASE_SERVICE_ACCOUNT_CGPA_LICEO_AGB` | PR Preview, Release (Hosting) |
| `GCP_CREDENTIALS` | Release (Cloud Run) |
| `KHIPU_API_KEY` | Release (Cloud Run) |

> `VITE_FIREBASE_MEASUREMENT_ID` (Google Analytics) se define como **Variable de repositorio**, no como secreto: su valor es público y viaja en el bundle del cliente. Si falta, el sitio no registra analítica.
