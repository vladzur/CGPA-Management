# Prueba Funcional — Khipu en Producción

> **Objetivo:** validar el flujo de pago real contra la cuenta Khipu del CGPA
> directamente en producción, sin depender de un ambiente GCP de staging y sin
> exponer el backend local a internet.
>
> **Estado actual:** el botón está **publicado** desde `v3.5.0`
> (`PAGOS_HABILITADOS = true`). Este procedimiento queda para validar cambios y
> para ocultar el botón temporalmente si fuera necesario.
>
> Contexto técnico: [integracion-pasarelas-pago.md](integracion-pasarelas-pago.md).
> Especificación del proveedor: [boton_de_pago.md](boton_de_pago.md).
> Alternativa local con túnel: [prueba-funcional-khipu-sandbox.md](prueba-funcional-khipu-sandbox.md).

---

## 1. Por qué se prueba en producción

Khipu notifica el pago a una URL HTTPS pública. Si el backend corre en el
notebook, el ISP puede impedir que Khipu lo alcance, por lo que el webhook nunca
llega y el flujo no se puede validar de punta a punta. La alternativa es:

1. desplegar el código real en producción;
2. si se valida un cambio riesgoso, ocultar el botón del menú, pie y sitemap;
3. entrar a `https://cgpagrahambell.cl/pagar` (directo o desde el menú);
4. pagar un monto real;
5. verificar webhook, estado y panel de administración.

La página es la misma que verá el apoderado. El interruptor de publicación solo
controla si el enlace aparece en el menú, el pie y el sitemap.

---

## 2. Requisitos previos

- Cuenta de cobro Khipu del CGPA verificada. El identificador de cobrador del
  CGPA es **532013**; se usa solo como referencia para comprobar que el pago
  pertenece a la cuenta correcta.
- **API Key de producción** creada en el portal de Khipu
  (`https://khipu.com/merchant/profile#instant-notification-data`, sección
  *API Keys*). La tabla de API Keys del documento de identificación del cobrador
  estaba vacía al preparar esta guía.
  - En Khipu v3 la autenticación es `x-api-key: <API Key>`.
  - La **llave de cobrador** (merchant secret) **no** es la API Key; se usa para
    verificar la firma del webhook y no debe copiarse al repositorio.
- GitHub Secret `KHIPU_API_KEY` con la API Key de producción.
- GitHub Secret `VERIFICATION_BASE_URL` = `https://cgpagrahambell.cl`.
- Un usuario ADMIN activo para entrar a `/admin/pagos`.
- Una cuenta bancaria real para pagar un monto bajo de prueba.
- Monto sugerido para QA: entre `$100` y `$1.000` CLP. El dinero entra
  realmente a la cuenta del CGPA.

> El perfil de Khipu puede mostrar la *API de notificación 1.3* a nivel de
> cuenta y la URL de notificación vacía. **No es necesario configurarla** para
> esta integración: cada cobro se crea con su propio `notify_url`
> (`https://cgpagrahambell.cl/api/pagos/khipu/webhook`) y
> `notify_api_version: "3.0"`, y Khipu usa esa configuración por cobro. La
> página de confirmación además reconcilia por API si el webhook demora.

> **Límite temporal de la cuenta.** Khipu puede limitar el monto de las
> transacciones (por ejemplo, `$5.000`) hasta completar la verificación legal.
> Si el límite se agotara de nuevo, oculta el botón temporalmente
> (`PAGOS_HABILITADOS = false`) y espera la verificación: el formulario sugiere
> `$10.000` por familia y un apoderado recibiría un error. Los errores reales
> quedan registrados en `/admin/pagos` → *Errores de pasarelas*.

---

## 3. Despliegue y estado del botón

El interruptor está en
[`apps/client/src/content/public-routes.ts`](../apps/client/src/content/public-routes.ts):

```ts
export const PAGOS_HABILITADOS = true;
```

Con `true` (valor actual), `/pagar` aparece en el menú de escritorio, el menú
móvil, el pie y el `sitemap.xml`.

Con `false`, modo de emergencia, `/pagar` se sigue prerenderizando y se puede
abrir directo, pero no se enlaza ni se publica en el sitemap.

Pasos:

1. Merge del Pull Request a `master` con CI en verde.
2. Crear y empujar un tag de release (por ejemplo `v3.3.0`).
3. Esperar los jobs de frontend (Firebase Hosting) y backend (Cloud Run).
4. Verificar que el servicio `api` de Cloud Run tenga las variables:
   - `KHIPU_API_KEY` (no vacía),
   - `PUBLIC_API_URL=https://cgpagrahambell.cl/api`,
   - `CLIENT_BASE_URL=https://cgpagrahambell.cl`,
   - `PAGOS_COLECCION=pagos`,
   - `KHIPU_API_BASE_URL=https://payment-api.khipu.com/v3`.

No hace falta imprimir el valor de la API Key. El workflow
[`release-deploy.yml`](../.github/workflows/release-deploy.yml) inyecta estas
variables en cada release.

---

## 4. Verificaciones previas (sin pagar)

```bash
# La página existe y responde 200 aunque no esté enlazada
curl -sI https://cgpagrahambell.cl/pagar | head -3

# El sitio no enlaza el botón mientras está oculto
curl -s https://cgpagrahambell.cl | grep -i "Pagar / Donar" || echo "oculto"

# El sitemap no publica /pagar mientras está oculto
curl -s https://cgpagrahambell.cl/sitemap.xml | grep -i "/pagar" || echo "no publicado"

# El webhook es alcanzable desde internet (Firebase Hosting → Cloud Run)
curl -s -X POST https://cgpagrahambell.cl/api/pagos/khipu/webhook \
  -H 'Content-Type: application/json' \
  -d '{}'
# Esperado: {"recibido":true,"estado":null}
```

Si el webhook devuelve `404`, revisar el rewrite `/api/**` de
[`firebase.json`](../firebase.json) y que el servicio Cloud Run se llame `api`
en `southamerica-west1`.

---

## 5. Casos de prueba

### 5.1 Cuota anual

1. Abrir `https://cgpagrahambell.cl/pagar`.
2. Dejar seleccionada **Cuota anual 2027**.
3. Completar nombre y correo reales.
4. Usar un monto bajo (por ejemplo `$100`), o el monto sugerido si se quiere
   validar el importe real. Si la cuenta tiene un límite temporal, usa un monto
   permitido y regístralo como pago parcial de la cuota.
5. Opcional: indicar familia o estudiante.
6. Pulsar **Pagar con Khipu** y pagar en el portal.

Resultado esperado:

- retorno a `/pagar/confirmacion?transaction_id=…`;
- estado `PAGADO` (puede pasar por `PENDIENTE` unos segundos);
- en Firestore `pagos/<transaction_id>`:
  - `tipo_aporte = CUOTA_ANUAL`,
  - `periodo = 2027`,
  - `estado = PAGADO`,
  - `referencia_externa`, `pagado_en`, `banco`,
  - `recibo_url` (comprobante oficial de Khipu),
  - `estudiante` si se informó;
- la confirmación muestra el botón **“Descargar comprobante”** y el PDF abre en
  una pestaña nueva;
- en `/admin/pagos` aparece la fila y suma al total confirmado.

### 5.2 Donación voluntaria

1. Abrir `/pagar` y seleccionar **Donación voluntaria**.
2. Completar nombre y correo de cualquier persona (no necesita ser apoderado).
3. Indicar un monto libre bajo y pagar.

Resultado esperado:

- `tipo_aporte = DONACION`;
- sin `periodo` ni `estudiante`;
- el asunto es `CGPA - Donación voluntaria`;
- aparece en `/admin/pagos`.

### 5.3 Idempotencia del webhook

Con el `payment_id` real del pago confirmado (se ve en
`pagos/<transaction_id>.referencia_externa` o en los logs):

```bash
curl -s -X POST https://cgpagrahambell.cl/api/pagos/khipu/webhook \
  -H 'Content-Type: application/json' \
  -d '{"payment_id":"<payment_id>"}'
```

Esperado: `200` con estado `PAGADO`; en logs `actualizado: false`; el documento
no cambia.

### 5.4 Cancelación

1. Iniciar otro cobro y abandonar el portal de Khipu.
2. Verificar el retorno a `/pagar/cancelado`.

Khipu **no** notifica cancelaciones: el cobro queda `PENDIENTE` hasta su
`expires_date`. La página de cancelación explica que no se realizó ningún cargo.

### 5.5 Consulta pública sin webhook

La página de confirmación consulta `GET /api/pagos/:transaction_id` cada 3
segundos y, si el cobro sigue `PENDIENTE`, reconcilia contra Khipu con
`GET /v3/payments/{payment_id}`. Esto cubre el caso en que el webhook demore o
falle; no es necesario esperar la notificación para ver el estado. Si el pago
ya está `PAGADO` pero aún no tiene `recibo_url`, la consulta también reconcilia
una vez para completar el comprobante.

### 5.6 Comprobante y filtro visual de pendientes

1. Con un pago `PAGADO`, abrir `/pagar/confirmacion?transaction_id=…` y
   verificar que aparece **“Descargar comprobante”**; el enlace debe abrir el
   PDF de Khipu en una pestaña nueva.
2. Abrir la confirmación de un pago antiguo `PAGADO` sin `recibo_url`; al
   reconciliar debe aparecer el enlace sin cambiar el estado.
3. En `/admin/pagos`, confirmar que los pagos `PENDIENTE` no aparecen en la
   tabla por defecto, pero el contador de **Pendientes** los sigue mostrando.
4. Activar **“Mostrar pagos pendientes”** o seleccionar **Pendiente de
   confirmación** en el filtro de estado; los intentos deben aparecer sin
   borrarse ni cambiar de estado.
5. Verificar que un pago con comprobante muestra el enlace **Comprobante** en
   `/admin/pagos`.

---

## 6. Evidencias a revisar

### Logs de Cloud Run

En la consola de Cloud Run (`api`, `southamerica-west1`) o con:

```bash
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="api" AND ("CGPA-PAY" OR "Notificación khipu")' \
  --limit=50 \
  --format='value(timestamp,textPayload,jsonPayload.message)'
```

Buscar, en orden:

```
Cobro khipu creado transaction_id=CGPA-PAY-… referencia=…
Notificación khipu recibida
Cobro CGPA-PAY-… actualizado: PENDIENTE → PAGADO
```

La línea `Notificación khipu recibida` distingue el webhook de la reconciliación
por polling. Nunca se registran tokens completos ni credenciales.

### Firestore

En la consola de Firebase → Firestore → colección `pagos`, abrir el documento
`CGPA-PAY-…` y revisar los campos de la sección 5.1/5.2.

> Las reglas de Firestore bloquean la lectura/escritura directa desde el cliente;
> la consola y el backend (Admin SDK) sí pueden leer.

### Panel de administración

Entrar como ADMIN a `https://cgpagrahambell.cl/admin/pagos`. La tabla muestra
fecha, tipo, monto, estado, pagador, familia o estudiante, banco, referencia y
el enlace **Comprobante** cuando existe. Los pagos `PENDIENTE` se ocultan por
defecto y se muestran con la casilla **Mostrar pagos pendientes** o el filtro de
estado; no se borran ni cambian de estado.

---

## 7. Estado del botón

El botón está publicado con `PAGOS_HABILITADOS = true` desde `v3.5.0`.

Para ocultarlo temporalmente:

1. Cambiar a `false` en
   [`public-routes.ts`](../apps/client/src/content/public-routes.ts).
2. Ejecutar tests y build:
   ```bash
   pnpm --filter @cgpa/client test
   pnpm --filter @cgpa/client build
   ```
3. PR + merge + nuevo tag.
4. Verificar que el menú, el pie y el sitemap ya no lo enlazan.

Para volver a publicarlo, repetir el proceso con `true`.

---

## 8. Rollback

- **Sitio:** volver `PAGOS_HABILITADOS = false` y hacer un release. El botón
  desaparece de menú/pie/sitemap; `/pagar` sigue disponible para diagnóstico.
- **Backend:** en Cloud Run → *Revisions*, enrutar el 100 % a la revisión
  anterior. El webhook y la consulta pública siguen funcionando con el código
  anterior.
- **Webhook caído:** la confirmación reconcilia por API; Khipu reintenta la
  notificación hasta por dos días. Revisar `PUBLIC_API_URL`, el rewrite de
  Hosting y los logs de Cloud Run.

---

## 9. Limpieza y conciliación

Los pagos de prueba son **reales** y quedan en la colección `pagos` como
primeros aportes del CGPA (decisión de la directiva). No es necesario borrarlos.

La conciliación contable sigue siendo manual: un pago confirmado **no** crea
automáticamente una transacción de ingreso. La directiva registra el ingreso en
el formulario de transacciones existente, con su respaldo, cuando corresponda.

---

## 10. Diagnóstico de errores de pasarela

Los errores reales de Khipu (status, código y mensaje) se guardan en
`pagos_errores` y se ven en `/admin/pagos` → **Errores de pasarelas**. No se
guarda el cuerpo crudo ni datos personales.

Si `POST /api/pagos/khipu` responde `502`:

1. Entrar como ADMIN a `/admin/pagos` y revisar la última fila de errores.
2. Interpretar `http_status` y `codigo`:
   - `403` sin detalle: API Key inválida, vencida o de otra cuenta. Crear una
     nueva, actualizar el secret y redesplegar.
   - `400`/`403` con mensaje de límite: cuenta con límite temporal; completar la
     verificación legal de Khipu.
   - `500`: error temporal de Khipu; reintentar.
   - `NETWORK`: no hubo respuesta; revisar conectividad de Cloud Run y el estado
     de Khipu.
3. Corregir la causa y reintentar. Si el error se repite, adjuntar
   `http_status`, `codigo` y `mensaje` al soporte de Khipu, sin compartir la API
   Key.

La colección está bloqueada para clientes; solo el backend (Admin SDK) escribe y
solo un ADMIN activo la lee a través de `GET /api/pagos/errores`.
