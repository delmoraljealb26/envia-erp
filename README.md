# ENVIA ERP

ERP web para la operación venezolana de movilidad y delivery de **ENVIA**:
servicios (carreras y encomiendas), maestros de clientes y conductores,
contabilidad de partida doble, fiscalidad SENIAT, cuentas por pagar, tesorería y
bancos, retenciones,
dashboard ejecutivo, centro de reportes imprimibles/Excel y control de acceso con
roles y permisos granulares.

## Inicio rápido

1. Abre `index.html` con doble clic (funciona con `file://`, sin servidor).
2. Ingresa con las credenciales maestras:

   | Usuario | Clave | Rol |
   |---|---|---|
   | `ENVIA` | `123456789` | `SuperAdmin` |
   | `contador` | `Contador2026` | `Contador / Fiscal` |
   | `tesoreria` | `Tesoreria2026` | `Tesorero / Cuentas por Pagar` |
   | `auditor` | `Auditor2026` | `Auditor / Operaciones` (solo lectura) |

3. La primera vez se carga una base demo con clientes, conductores, servicios,
   proveedores, facturas, retenciones y asientos contables.
4. La base de datos se guarda en `localStorage` y los documentos en IndexedDB,
   con respaldo automático de la base. La app no depende de Supabase para operar.

> No requiere Node, npm, build ni servidor. Es una SPA con scripts clásicos para
> que `file://` funcione en Chrome, Edge o Firefox.

## Módulos

- **Dashboard**: KPIs, ingresos, métodos de pago, vencimientos y actividad.
- **Servicios**: carreras y encomiendas con IVA, IGTF, comisión y asientos.
- **Clientes**: cédula/RIF como PK, wallet, documentos y servicios.
- **Conductores y flota**: expediente, documentos (incluye **Seguro RCV**), fechas
  de vencimiento con alertas, vehículo, niveles Zafiro/Esmeralda/Diamante,
  wallet e liquidaciones.
- **Negocios asociados**: comercios aliados con comisiones por cobrar,
  recaudaciones por pagar y movimientos de cartera.
- **Tienda & inventario**: catálogo de uniformes/equipamiento, stock y compras
  financiadas al conductor con cuotas y abonos.
- **Contabilidad**: plan de cuentas, reglas, asientos, libro diario, libro mayor,
  balance de comprobación, balance general y estado de resultados.
- **Tributos & BCV**: tasa BCV, IVA, IGTF, UT, tarifas ISLR y comprobantes.
- **Cuentas por pagar**: proveedores, facturas, pagos, retenciones y antigüedad.
- **Tesorería y bancos**: disponibilidad multimoneda, bandeja de apps, Kardex
  inmutable, transferencias con diferencial cambiario, reversos espejo,
  conciliación con cierre de período y reportes de tesorería.
- **Bitácora de auditoría**: trazabilidad de cambios por usuario, módulo y fecha.
- **Usuarios del sistema**: roles base y personalizados con permisos por módulo,
  pestaña y acción; permisos personalizados por usuario.
- **Reportes**: botón en cada módulo con impresión y descarga Excel; los usuarios
  con permiso de escritura y reportes pueden crear listados personalizados
  eligiendo tabla, columnas, filtros y orden, limitados a los módulos y tablas
  que su rol o perfil tienen habilitados.
- **Configuración del Sistema**: parámetros de mantenimiento con módulo, nivel y
  tipo de plan; planes y eventos de conductores; integración de APIs; Supabase;
  estado de conexión; mapa de sincronización y respaldos; **Asistente ChatBot (Gemini)**.
- **Navegación por submenús**: el sidebar despliega las opciones de cada módulo y
  **Reportes** siempre queda al final; al elegir una opción se muestra su
  contenido sin repetir el encabezado de estadísticas del módulo. El título del
  módulo y **Dashboard** siempre regresan a la pantalla principal.

## Asistente Inteligente ENVIA (v1.14.0)

- **Lanzador flotante** en la esquina inferior derecha, visible solo con sesión
  activa: círculo con la **“V” del logotipo** y su flecha naranja (sin texto).
  Al abrir la ventana de cristal aparece un **motorizado uniformado de pie** con
  el estilo del personaje del login, junto con el historial y cuatro preguntas
  rápidas que se envían al pulsarlas. Los avisos del sistema se muestran **arriba
  a la derecha** para no tapar el lanzador.
- **Google Gemini** con `system_instruction` corporativo: solo responde sobre
  ENVIA ERP y rechaza temas generales, política, clima, recetas o programación
  ajena al sistema.
- **Contexto filtrado por RBAC**: el asistente solo recibe datos de los módulos
  que el rol o usuario tiene habilitados. Las consultas de módulos bloqueados se
  rechazan antes de llamar a Gemini y el prompt refuerza la restricción.
- **Configuración**: en producción el asistente usa la clave guardada **en el
  servidor** (proxy serverless `api/chatbot.js`), de modo que ningún usuario
  tiene que pegar una clave y esta nunca queda expuesta en el repositorio
  público. El widget muestra **Gemini · servidor**. Sin el proxy (por ejemplo
  abriendo `index.html` en `file://`), se usa la configuración local de
  `Configuración → Asistente ChatBot`, que guarda API Key y modelo
  (`gemini-3.5-flash` por defecto) en `localStorage` (`envia_chatbot_v1`).
- **Modelos**: `gemini-3.5-flash` es el predeterminado. Si Google no lo tiene
  disponible, el servicio prueba en orden `gemini-3.6-flash`,
  `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` y `gemini-flash-lite-latest`,
  porque Google retiró `gemini-1.5-pro` y los modelos más recientes pueden
  devolver 503 por demanda.
- **Cuota**: el plan gratuito de Gemini permite unas **20 consultas por día y
  por modelo**. Como la cuota es por modelo, agotar uno activa el siguiente.
  Para uso intensivo hace falta una API Key de pago: revisa el consumo en
  <https://ai.dev/rate-limit>.
- **Markdown seguro**: negritas, énfasis, listas, encabezados y código en línea
  se generan después de escapar el texto. Indicador **Pensando...** durante la
  solicitud y mensajes de error legibles sin exponer la clave.
- **Archivos**: `js/services/chatbotService.js` (Gemini, contexto RBAC, widget
  y Markdown seguro) y `api/chatbot.js` (proxy serverless). No alteran la
  lógica contable, fiscal ni el RBAC.

No se agregaron tablas ni columnas a `sql/supabase_schema.sql`: la configuración
del asistente y el historial de conversación permanecen en el navegador.

### Proxy serverless del asistente

`api/chatbot.js` se despliega como función de Vercel y lee la variable de
entorno `GEMINI_API_KEY`:

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/api/chatbot?action=status` | `{ ok, configured, models }` |
| `POST` | `/api/chatbot` | `{ ok, reply, model }` |

La clave nunca se devuelve al cliente, el proxy aplica su propio prompt
corporativo, limita a 20 consultas por minuto y por IP y recorta las entradas.
Para activarlo:

```bash
vercel env add GEMINI_API_KEY production --sensitive
vercel redeploy <deployment-url>
```

El repositorio es estático: **no debe añadirse `package.json`**, porque Vercel
dejaría de tratarlo como sitio estático y el build fallaría.

## Tesorería y Bancos

- **Solo VES y USD.** No se opera con criptomonedas: se eliminaron el método
  Binance Pay, la cuenta Binance USDT y cualquier conversión con USDT. Al
  arrancar se limpian los catálogos antiguos que aún los contuvieran.
- **Saldo inicial por cuenta.** Al registrar un banco o caja se indica su saldo
  inicial; a partir de ahí el motor calcula el saldo actual con cada movimiento.
  En el Kardex, el saldo final del mes es `saldo inicial + entradas − salidas`.
- **Kardex Bancario por mes.** Se elige banco/caja y un mes (`input type=month`);
  no hay rango desde/hasta. La tabla cabe en la ventana: fecha, referencia/
  documento, concepto+descripción+observaciones, método/origen, entrada, salida,
  saldo y estado. El tercero, la tasa BCV y el saldo anterior están en el detalle.
- **Detalle del movimiento.** El formulario captura N° de documento,
  observaciones y enlace del comprobante; el Kardex muestra referencia/documento,
  tercero y observaciones. Requiere la migración
  `supabase/migrations/20261203000000_treasury_movement_details.sql`.
- **Datos de prueba.** El botón *Cargar datos de prueba* crea las cuentas
  «Banco Prueba VES» y «Banco Prueba USD» con **cuatro movimientos distintos por
  mes** (dos entradas y dos salidas) durante los últimos tres meses, sin tocar
  las cuentas reales.
- **Reapertura de períodos.** Un mes cerrado bloquea movimientos con fecha igual
  o anterior al corte. El **SuperAdmin** puede reabrirlo desde
  *Mantenimientos → Períodos cerrados*; la reapertura es en cascada (también
  abre los cierres posteriores de esa cuenta) y queda registrada en la bitácora
  con usuario, fecha y motivo.
- **Resumen de Tesorería.** Sustituye al antiguo «Mix de métodos · 30 días»: una
  tabla histórica completa por método (operaciones, entradas, salidas y neto),
  sin necesidad de hover.

## Experiencia visual

- **ENVIA Spatial OS**: dock flotante de cristal, dashboard Bento asimétrico,
  tablas convertidas en *smart cards* y fichas documentales con vista previa.
- **Temas persistente**: `Dark Fintech` (por defecto) y `Light Spatial`. La
  preferencia se guarda en `localStorage` (`envia_theme_v2`) y se aplica antes
  del primer render.
- **Command palette global**: `Ctrl + K` / `⌘ + K` busca módulos, cédulas/RIF,
  facturas, servicios y productos. Navegación con flechas y `Enter`.
- **Cápsula BCV Live**: la tasa oficial muestra estado `LIVE` y conversión
  rápida `1 USD = Bs …` / `1.000 Bs = $ …` al pasar el cursor.
- **Login centrado**: una sola tarjeta de cristal con la marca y el formulario,
  sin panel lateral. En móvil se adapta al ancho y permite desplazamiento
  vertical cuando el formulario supera el alto de la pantalla.
- **Inventario consultable**: al pulsar la fila de un producto se abre una ficha
  de solo lectura con disponibilidad, economía, financiamientos y kardex
  resumido. La edición se habilita únicamente con **Editar producto**.
- **Navegación y sincronización**: el acordeón del menú se recoge al pulsarlo de
  nuevo; las ventanas de alta/asignación se cierran y vuelven al módulo; la
  sincronización con Supabase tiene timeout de 20 s y libera el botón con el
  detalle del error. Los campos opcionales vacíos (fechas y nivel de evento) se
  envían como `NULL` para que PostgreSQL acepte el registro.
- **Resumen de errores de sincronización**: si una o más tablas fallan, se abre
  una ventana con la tabla afectada, el mensaje técnico, la pista de corrección
  y el detalle de los registros concretos que deben corregirse (cédula/RIF,
  campos faltantes u origen inválido). El mapa marca en **Error** cada tabla no
  actualizada y, al pulsar ese estado, abre el detalle del registro. La ventana
  se cierra con la X, con **Entendido** o haciendo clic fuera.
- **Respaldo del diseño anterior**: `_backup_diseno_original/` contiene
  `index.html`, `css/` y `js/` originales. Para volver atrás:

  ```powershell
  powershell -ExecutionPolicy Bypass -File .\revertir_diseno.ps1
  ```

- **Archivo nuevo**: `js/services/experienceService.js` (tema, command palette y
  sincronización visual). No altera datos, sesión, RBAC ni cálculos fiscales.

## Contabilidad y fiscalidad

- Moneda funcional **VES**; operaciones en **USD** a la tasa **BCV**.
- Partida doble estricta: **DEBE = HABER** (tolerancia 0,01 VES).
- IVA **16 % / 8 % / exento**.
- IGTF **3 %** cuando aplique.
- Retención de IVA **75 % / 100 %**.
- Retención de ISLR (Decreto 1.808): **3 % + 10 UT**, **5 %**, **34 %**.
- Parámetros editables: tasa BCV, UT y tarifas.

Las reglas completas están en [`docs/constitution.md`](docs/constitution.md) y las
instrucciones para agentes en [`AGENTS.md`](AGENTS.md).

## Supabase (opcional)

La app funciona sin Supabase. Para habilitar la nube:

1. Crea un proyecto en Supabase.
2. Ejecuta [`sql/supabase_schema.sql`](sql/supabase_schema.sql) en el SQL Editor.
   El script crea tablas, índices, triggers, políticas RLS, los buckets
   `documentos-clientes`, `documentos-conductores` y `fotos-vehiculos`, y sus
   políticas de Storage.
3. Ejecuta [`supabase/migrations/20261202000000_treasury_module.sql`](supabase/migrations/20261202000000_treasury_module.sql)
   para habilitar el módulo de **Tesorería y Bancos** (tablas, cuentas contables,
   RPCs, RLS y semillas). Es idempotente y debe correr **después** del esquema base.
4. En **Configuración Supabase**, ingresa la URL del proyecto y la `anon key`.
5. Prueba la conexión y usa **Sincronizar**.

### Rutas de archivos

```
documentos-clientes/{cedula_rif}/{tipoDocumento}_{timestamp}.{ext}
documentos-conductores/{cedula_rif}/{tipoDocumento}_{timestamp}.{ext}
fotos-vehiculos/{cedula_rif}/{tipoDocumento}_{timestamp}.{ext}
```

Si Supabase no está configurado o falla, el archivo se guarda localmente en
IndexedDB y se mantiene la vista previa. Los archivos antiguos en `localStorage`
se migran automáticamente para liberar espacio para la base de datos.

> **Seguridad:** las políticas RLS del script son de demostración y permiten
> `anon` para que la demo funcione con la clave pública. En producción deben
> restringirse a usuarios autenticados y propietarios.

## Despliegue

- **Producción:** <https://envia-erp.vercel.app>
- **Repositorio:** <https://github.com/delmoraljealb26/envia-erp>
- **Supabase:** proyecto `vnxmztvkrskppznaaenq`, esquema 1.1 con el origen
  contable `tienda` habilitado. La sincronización es idempotente: reenvía el
  estado completo de cada tabla y sanea los asientos que arrastran líneas de
  versiones anteriores, de modo que los reportes nunca duplican importes.
- Vercel publica automáticamente cada push a `main`.
- **Asistente:** la API Key de Gemini vive en la variable de entorno
  `GEMINI_API_KEY` de Vercel y se consume por el proxy `/api/chatbot`. Todos
  los usuarios de la URL pública usan el asistente sin pegar claves.
- **Cierre de cambios:** toda implementación debe terminar siguiendo
  [`docs/checklist_publicacion.md`](docs/checklist_publicacion.md): código,
  Supabase, Vercel, GitHub, URL, `MEMORY.md`, `README.md`, manual de usuario y
  limpieza de temporales.
- La configuración de **Supabase** sí se guarda por navegador en `localStorage`
  (`envia_supabase`), porque la `anon key` es pública por diseño y la
  protección real son las políticas RLS.

## Validación realizada

- `node --check` sobre los archivos JS modificados.
- Login y recorrido de los 13 módulos con los 4 roles base, sin errores de consola.
- Alta/edición de cliente, servicio, factura y pago con asientos cuadrados.
- Asignación de productos con descuento de stock, cartera del conductor y abonos.
- Movimientos de negocios asociados y alertas documentales (vencido / por vencer).
- Tesorería: movimiento manual con asiento automático, transferencia con diferencial cambiario, reverso espejo, aprobación de bandeja, conciliación con bloqueo de período y referencia duplicada rechazada.
- Reportes por módulo, incluidos asociados e inventario; impresión y Excel disponibles; reportes personalizados por el administrador con tabla, columnas, filtro y orden.
- Creación de roles y usuarios con permisos granulares; rechazo de acciones no permitidas.
- Subida de documento con fallback local, migración a IndexedDB y persistencia tras recarga.
- Diseño responsive verificado a 1440 px y 390 px.

## Estructura

```
index.html
css/styles.css
js/app.js
js/services/{store,supabaseService,exchangeRateService,sessionService,routerService,treasuryService,errorService,ocrService}.js
js/modules/{login,ui,dashboard,clients,drivers,partners,inventory,services,accounting,taxes,payables,treasury,reports,audit,users,settings}.js
sql/supabase_schema.sql
supabase/migrations/20261202000000_treasury_module.sql
docs/constitution.md
docs/manual_usuario.md
manual.html
MEMORY.md
.opencode/agents/*.md
```
