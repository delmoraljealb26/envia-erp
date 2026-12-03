# MEMORY.md - ENVIA ERP
## Registro del proyecto para continuación de tareas

**Fecha:** 2 de diciembre de 2026

**Estado:** Proyecto completo y funcional

**Versión:** 1.15.0

---

## 1. Estructura del proyecto

```
EnVia/
├── index.html                     # Punto de entrada (file://)
├── css/styles.css                 # Estilos visuales
├── js/
│   ├── app.js                     # Arranque, RBAC global y errores
│   ├── services/
│   │   ├── store.js               # Datos, contabilidad, CRUD, seed, roles y permisos
│   │   ├── supabaseService.js     # REST/Storage, IndexedDB, sync, fallback
│   │   ├── exchangeRateService.js # Tasa BCV oficial (DolarVZLA), caché e históricos
│   │   ├── ocrService.js          # Lectura IA opcional de fechas de documentos
│   │   ├── chatbotService.js      # Asistente Gemini, contexto RBAC y widget flotante
│   │   ├── treasuryService.js    # Tesorería: Kardex, transferencias, reversos, conciliación y RPCs
│   │   ├── sessionService.js      # Sesión, RBAC y expiración
│   │   ├── routerService.js       # Rutas, shell, topbar, sidebar y tasa BCV
│   │   ├── experienceService.js   # Tema, command palette y experiencia visual
│   │   └── errorService.js        # Errores centralizados y feedback
│   └── modules/
│       ├── ui.js                  # Helpers, modales, print/CSV, gráficos, validación
│       ├── login.js               # Pantalla de acceso
│       ├── dashboard.js           # Dashboard ejecutivo con KPIs, alertas y gráficos
│       ├── clients.js             # Maestro de clientes
│       ├── drivers.js             # Conductores, flota, RCV, vencimientos y wallet
│       ├── partners.js            # Negocios asociados y cartera de comisiones
│       ├── inventory.js           # Tienda del conductor, stock y financiamientos
│       ├── services.js            # Servicios (carreras y encomiendas)
│       ├── accounting.js          # Contabilidad: asientos, libros, reportes
│       ├── taxes.js               # Tributos: IVA, IGTF, ISLR, retenciones
│       ├── payables.js            # Cuentas por pagar: proveedores, facturas, pagos
│       ├── treasury.js            # Tesorería y Bancos: resumen, bandeja, Kardex, reportes, maestros
│       ├── reports.js             # Centro de reportes, impresión y Excel por módulo
│       ├── audit.js               # Bitácora de auditoría
│       ├── users.js               # Usuarios del sistema, roles y permisos granulares
│       └── settings.js            # Configuración Supabase, sistema y Asistente ChatBot
├── sql/supabase_schema.sql        # Esquema SQL completo (tablas, buckets, RLS, seeds)
├── supabase/migrations/
│   └── 20261202000000_treasury_module.sql        # Módulo de Tesorería: tablas, RPCs, RLS y seeds (ejecutar después del esquema base)
├── docs/
│   ├── constitution.md            # Constitución vinculante del proyecto
│   └── manual_usuario.md          # Manual de usuario final (este se mantiene actualizado)
├── AGENTS.md                      # Guía operativa para agentes
├── imagen/                        # 5 imágenes de marca (logos, paleta)
├── opencode.json                  # Configuración de OpenCode
└── README.md                      # Quick start, credenciales, Supabase setup
```

---

## 2. Credenciales de acceso

| Usuario | Clave | Rol |
|---------|-------|-----|
| ENVIA | 123456789 | SuperAdmin (maestro - no se puede eliminar ni cambiar rol) |
| contador | Contador2026 | Contador / Fiscal |
| tesoreria | Tesoreria2026 | Tesorero / Cuentas por Pagar |
| auditor | Auditor2026 | Auditor / Operaciones (solo lectura) |

---

## 3. Módulos implementados (13 rutas)

1. **Dashboard** - Tablero de operación: banda de 14 días, ritmo de ingresos, composición/cobros, CxP, alertas documentales, stock y cartera de asociados
2. **Servicios** - Carreras y encomiendas con IVA/IGTF/comisión, asientos automáticos
3. **Clientes** - Maestro de clientes (clave: cedula_rif V-/E-/J-)
4. **Conductores y Flota** - Conductores, vehículos, documentos, RCV, vencimientos, wallet y liquidaciones
5. **Negocios Asociados** - Comercios aliados, comisiones por cobrar, recaudaciones por pagar y movimientos
6. **Tienda & Inventario** - Catálogo, stock, asignación a conductores y financiamiento por cuotas
7. **Contabilidad** - Plan de cuentas, asientos, libro diario, mayor, balance, resultados, libros SENIAT
8. **Tributos & BCV** - IVA (16%/8%/0%), IGTF (3%), ISLR (Decreto 1.808), retenciones
9. **Cuentas por Pagar** - Proveedores, facturas, retenciones IVA/ISLR, pagos, envejecimiento
10. **Tesorería y Bancos** - Resumen de disponibilidad, bandeja de apps, Kardex inmutable, transferencias, reversos, conciliación y reportes
11. **Bitácora de Auditoría** - Quién modificó qué, cuándo, usuario, fecha y hora
12. **Usuarios del sistema** - Usuarios, roles base/personalizados, permisos por módulo/pestaña/acción
13. **Configuración Supabase** - Conexión opcional a Supabase

---

## 4. Reglas de negocio clave (Constitución vinculante)

- **Moneda funcional:** VES (Bolívares). Operativos capturan en USD, convierten a tasa BCV.
- **Partida doble:** DEBE = HABER (tolerancia 0,01 VES). `postEntryInternal` auto-ajusta redondeo.
- **IVA:** 16% general, 8% reducido, 0% exento.
- **IGTF:** 3% sobre pagos en divisas.
- **Retención IVA:** 75% (PN residente), 100% (PJ domiciliada/no domiciliada).
- **ISLR:** PN_RES 3% (sustraendo 10 UT), PJ_DOM 5%, PN/PJ no residente 34%.
- **UT:** 90 VES (configurable).
- **Tasa BCV:** Parametrizable, configurable en Tributos & BCV.
- **Claves primarias:** clientes y conductores = `cedula_rif`; proveedores = `rif`.
- **Formatos válidos:** V-12345678, E-12345678, J-123456789.
- **Roles base:** SuperAdmin, Contador/Fiscal, Tesorero/CxP, Auditor/Operaciones (solo lectura). Se pueden crear roles personalizados y permisos por usuario.
- **Sesión:** 12 horas expiración, sessionStorage. Cada inicio de sesión abre el Dashboard.
- **Documentos:** ruta `/{bucket}/{cedula_rif}/{tipoDocumento}_{timestamp}.{ext}`, máximo 10 MB, PDF/JPG/PNG/WEBP; IndexedDB con fallback local.
- **Supabase:** Opcional. App funciona 100% en local con `localStorage` y archivos en IndexedDB.
- **Kardex de tesorería inmutable:** no se elimina ningún movimiento (ni local ni remoto). Las correcciones se hacen con anulación + reverso espejo, que genera su propio asiento.
- **Saldos de tesorería:** solo los calcula el motor (local) o PostgreSQL (RPC). Nunca se editan a mano; el saldo inicial solo se modifica si la cuenta no tiene movimientos.
- **Período cerrado:** una conciliación `CERRADA` bloquea movimientos y anulaciones con fecha ≤ corte.
- **Disponibilidad neta:** saldo de bancos − fondos de clientes (wallet) − fondos de conductores por liquidar.

---

## 4. Decisiones de diseño tomadas

1. **Login centrado:** Un solo fondo oscuro (#0F1E36), panel centrado con logo ENVIA + "Bienvenido a" + texto "ERP".
2. **Botón "Ingresar":** Texto simple sin flechas ni adornos.
3. **Botón "Manual de usuario":** Junto a "Credenciales maestras", color azul #005FFF, abre `manual.html`.
4. **Tasa BCV:** Automática vía DolarVZLA (`https://rates.dolarvzla.com/bcv/...`), de solo lectura, con selección por fecha y caché de sesión de 15 minutos.
5. **Validación SENIAT:** Eliminada por completo (no hay API pública gratuita del SENIAT).
6. **Sidebar:** Línea de color naranja → azul → blanco sobre el logotipo.
7. **Datos de seed:** 10 clientes, 8 conductores, 16 servicios, 63 cuentas, 50 asientos, trial balance balanceado.

---

## 5. Archivos modificados recientemente (sesión 05/11/2026)

| Archivo | Cambio |
|---------|--------|
| `index.html` | Login centrado, logo ENVIA más grande, botón "Manual de usuario", quitó textos de impuestos y fichas IVA/IGTF |
| `css/styles.css` | Estilos del login centrado, sidebar línea naranja-azul-blanco, logo 64px |
| `js/modules/clients.js` | Cliente María Fernanda → Jesús Alberto Mendoza Quintero (V-19654872), quitó botón SENIAT |
| `js/modules/drivers.js` | Quitó botón SENIAT |
| `js/modules/payables.js` | Quitó botón SENIAT de proveedores |
| `js/services/store.js` | Quitó todo lo de SENIAT y bcvEndpoint, migración limpia |
| `js/modules/audit.js` | **NUEVO** - Módulo de Bitácora de Auditoría |
| `js/app.js` | Ruta de auditoría registrada, listener del botón Manual de usuario |
| `js/modules/ui.js` | Agregó `ui.prompt()` |
| `manual.html` | **NUEVO** - Manual gráfico e interactivo aparte del ERP |
| `docs/manual_usuario.md` | **NUEVO** - Manual de usuario en Markdown |

---

## 5.1 Integración DolarVZLA BCV (05/11/2026)

| Archivo | Cambio |
|---------|--------|
| `js/services/exchangeRateService.js` | **NUEVO** — `fetchBcvRate()`, `fetchBcvRateByDate()`, `getAvailableDates()`, caché en `sessionStorage`, `convertirMoneda()` global y `start()`. Fuente: `https://rates.dolarvzla.com` (BCV público, sin API key). |
| `js/services/store.js` | `setRate(rate, when, source)` recibe fecha y fuente para la bitácora. |
| `js/modules/ui.js` | `ui.rate()` lee la tasa activa del servicio; `ui.toBs`/`ui.fromBs` usan `convertirMoneda`. |
| `js/app.js` | Indicador de solo lectura en el header + icono de calendario para tasa por fecha + refresco. Sin edición manual. |
| `js/modules/taxes.js` | Botón **Sincronizar BCV**; campo de tasa bloqueado (solo lectura); calculadora con tasa viva. |
| `js/modules/dashboard.js` | La tasa mostrada usa `ui.rate()`. |
| `css/styles.css` | Estilos de `rate-value`, `rate-calendar`, modo histórico y responsive. |
| `docs/manual_usuario.md` | Sección 7: tasa solo lectura, calendario histórico y fallback. |

**Endpoints DolarVZLA (CDN público, CORS `*`):**
- `GET https://rates.dolarvzla.com/bcv/current.json` → `{ current:{date,usd,eur}, previous, changePercentage }`
- `GET https://rates.dolarvzla.com/bcv/available-dates.json` → `["YYYY-MM-DD", ...]`
- `GET https://rates.dolarvzla.com/bcv/{yyyy}/{m}/{d}.json` → `{ date, usd, eur }` (mes/día sin cero a la izquierda)

**Comportamiento:**
- Al iniciar sesión: `Integración DolarVZLA BCV iniciada. Tasa actual: Bs [tasa] / USD · DolarVZLA`.
- Caché de sesión: `tasaBcv`, `tasaBcvFecha`, `tasaBcvFuente`, `tasaBcvTimestamp`, `tasaBcvModo` (TTL 15 min).
- La tasa es **solo lectura**; no hay inputs numéricos ni botones de guardar tasa.
- Calendario: selecciona fecha → `fetchBcvRateByDate()` aplica la tasa histórica y marca `DolarVZLA · histórica`.
- Si la API falla, conserva la última tasa y avisa; no se habilita edición manual.
- `x-dolarvzla-key` **no se usa ni se incrusta**: la documentación del sitio indica que las tasas BCV son públicas y la key es solo para USDT (Binance).

---

## 5.2 Rediseño del Dashboard (06/11/2026)

**Concepto:** tablero de operación en lugar de grid de KPIs. Una sola pieza protagonista (banda navy) y el resto en paneles planos con separadores finos.

| Archivo | Cambio |
|---------|--------|
| `js/modules/dashboard.js` | Reescrito: banda de 14 días (ingresos, comisión, servicios, hoy), ritmo diario, CxP vencida, panel unificado composición + cobros y tabla de servicios. |
| `css/styles.css` | Nuevas clases `ops-band`, `ops-grid`, `panel`, `rhythm-*`, `payable-*`, `money-*`, `pay-*`, `dash-table`; responsive 900/760/520. |

**Datos calculados en vivo:**
- Período = `store.iso(13)` a `store.today()` (14 días inclusivos).
- `pGross`, `pCommission`, `pTax` se suman solo sobre los servicios del período.
- Hoy = servicios con `fecha === store.today()`.
- Vencimientos: `diff` en días contra hoy → `Vencida`, `Vence hoy`, `Mañana`, `En N d` o fecha corta.
- Mejor día y promedio diario se calculan de la serie de 14 días.
- Ticket promedio de cobros = `methodTotal / period.length`.

**Decisiones visuales:**
- Navy `#0F1E36` para la banda; naranja `#F05A24` reservado para hoy, vencidas y alertas.
- Sin sombras en los paneles; borde `#E4EAF3` y radios 14 px.
- Cifras con `font-variant-numeric: tabular-nums` y Sora; etiquetas en Inter.
- Se eliminaron los puntos medios en la copy nueva; fechas y estados usan texto explícito.
- La tabla del dashboard usa encabezados en sentence case (no mayúsculas).

---

## 5.3 Sidebar sin bloque de usuario (06/11/2026)

**Objetivo:** quitar el avatar, nombre, rol y botón de logout del pie del sidebar; el cierre de sesión ya está en la barra superior. Ganar altura para mostrar los 10 módulos sin scrollbar. **Nota 07/11:** se revirtió parcialmente en 5.6; el usuario pidió recuperar un botón de **Cerrar sesión** al final del menú, con separación después de Configuración Supabase.

| Archivo | Cambio |
|---------|--------|
| `index.html` | Se eliminó `#sidebar-user`; el pie conserva solo `#sidebar-status`. |
| `js/app.js` | Se eliminó el render del avatar/nombre/rol y el listener de `#sidebar-logout`. El logout queda solo en `#topbar-logout`. |
| `css/styles.css` | Se eliminaron `.sidebar-user-*` y `.sidebar-logout`; brand, caption, grupos e ítems más compactos. |
| `docs/manual_usuario.md` | Sección 1 actualizada; versión 1.2. |

**Densidad adaptativa por altura:**
- Normal: logo 152 px, ítems con padding 8 px, grupos con 14 px.
- `max-height: 820px`: logo 140 px, ítems 6 px, grupos 8 px, footer más corto.
- `max-height: 640px`: se oculta el caption, logo 128 px, ítems 5 px.

**Medición (Chrome headless, 1366 px de ancho):**
- 650, 700, 768, 800, 900 y 1050 px de alto: 10 ítems visibles, `scrollbar: false`.
- 600 px: entra con el caption oculto y sin scrollbar.
- `#sidebar-user` y `#sidebar-logout`: ausentes. `#topbar-logout`: presente.

---

## 5.4 Manual gráfico, capturas y limpieza de secciones (06/11/2026)

**Objetivo:** hacer el manual más amigable para usuarios nuevos, con capturas reales de los procesos; retirar del instructivo la configuración de bases de datos y los respaldos/exportación JSON (uso exclusivo de administradores); eliminar el bloque “Ir a sección” para que el capítulo elegido se muestre directamente.

| Archivo | Cambio |
|---------|--------|
| `manual.html` | Se eliminó el índice rápido `.quick-index` y su CSS/JS. El contenido principal inicia directamente en la sección activa. Se quitaron las secciones de Supabase y respaldos; Reglas pasó a `sec-11`. Se agregaron 15 capturas y se actualizó la sección BCV a tasa automática de solo lectura. Versión v1.3. |
| `docs/manual_usuario.md` | Versión 1.3. Se agregaron las mismas capturas en Markdown, se quitaron Respaldos y Sincronización con Supabase, y Reglas pasó a ser la sección 11. |
| `imagen/manual/` | 15 capturas PNG de 1440×900: login, dashboard, clientes, conductores, servicios, contabilidad, tributos, CxP, auditoría y usuarios, incluyendo formularios y expediente. |

**Decisiones:**
- El manual de usuario final no documenta configuración de Supabase, `anon key`, RLS, buckets ni exportación/importación JSON.
- Se conservan las exportaciones CSV de reportes operativos (Libro Diario, auditoría, etc.) porque son parte del trabajo diario, no respaldos de la base.
- El capítulo 04 ya no muestra el bloque “Ir a sección”; al hacer clic en el menú se renderiza su contenido de inmediato y el encabezado “04 Conductores y Flota” flota con el contenido.
- `showSection()` reinicia `scrollTop` del panel `.manual-main` y un `setTimeout` corrige la carga directa con hash (`manual.html#sec-4`) para que nunca se oculte el encabezado del capítulo.
- La tasa BCV del manual ahora se describe como automática, de solo lectura, con calendario histórico y fallback a la última tasa conocida.

**Validación (Chrome headless):**
- 11 secciones y 11 ítems de navegación; sin `.quick-index` ni texto “Ir a sección”.
- `#sec-4` activo y visible; `#sec-3` oculto.
- Las 16 imágenes del manual cargan (`naturalWidth > 0`), incluidas las 15 capturas nuevas.
- Recorrido por clic en las 11 secciones: `sec-1` a `sec-11`, sin errores de consola.
- Búsqueda “conductor” filtra correctamente las secciones relacionadas.

---

## 5.5 Permisos granulares, reportes, niveles y persistencia (06/11/2026)

**Objetivo:** convertir el RBAC fijo en roles administrables, agregar reportes imprimibles/Excel en todos los módulos, incorporar el nivel del conductor, mejorar la navegación de pestañas y corregir la pérdida de clientes por falta de persistencia.

| Archivo | Cambio |
|---------|--------|
| `js/services/store.js` | Catálogo de 10 módulos, pestañas y acciones; roles base y personalizados en `db.roles`; `permissionsFor()`, `can()`, `canAction()`, CRUD de roles y auditoría. Migración de `nivel`; corrección de `deleteClient()`; verificación de escritura y errores de cuota. |
| `js/app.js` | Inicio de sesión siempre en Dashboard; helpers `canAction`, `canTab`, `isAdmin`; botón Reportes inyectado como respaldo; etiqueta “Usuarios del sistema”. |
| `js/modules/users.js` | Reescrito: tarjetas de roles, “Nuevo rol”, editor de permisos por módulo/pestaña/acción, permisos personalizados por usuario, cambio de clave y borrado seguro de roles. |
| `js/modules/reports.js` | **NUEVO**: registro de 34 reportes en 10 módulos, catálogo modal, impresión con `ui.printHTML` y descarga Excel `.xls`. Botón reutilizable `NS.reports.button(module)`. |
| `js/modules/clients.js`, `drivers.js`, `services.js`, `accounting.js`, `taxes.js`, `payables.js`, `audit.js`, `settings.js`, `dashboard.js` | Botones y acciones condicionados por permisos granulares; botón Reportes persistente tras cambiar pestañas o filtros. |
| `js/modules/drivers.js` | Campo `nivel` con opciones exactas `Plata`, `Oro` y `Platium`; visible en formulario, listado, detalle, CSV y reportes. |
| `js/services/supabaseService.js` | Documentos en IndexedDB (`envia_files_db`) con migración desde `envia_files_v1`; límite de archivo alineado a 10 MB; sincronización de `erp_roles`. |
| `sql/supabase_schema.sql` | `drivers.nivel`, `erp_roles`, `erp_users.permisos`, migraciones idempotentes, RLS y seeds de roles base. |
| `css/styles.css` | Pestañas en cuadrícula sin scroll horizontal; estilos del centro de reportes, tarjetas de roles, editor de permisos y checkbox de línea. |
| `index.html`, `manual.html`, `docs/manual_usuario.md`, `README.md` | Manual v1.4, nuevas capturas y documentación de roles, reportes, niveles y persistencia. |

**Permisos:**
- Permiso por módulo (`ver`) y acciones: `crear`, `editar`, `eliminar`, `exportar`, `imprimir`, `reportes`, `billetera`, `documentos`, `liquidar`, `pagar`, `roles`.
- Pestañas internas por módulo (Contabilidad y CxP) seleccionables por separado.
- Los permisos personalizados de un usuario sustituyen los del rol solo para ese usuario.
- SuperAdmin conserva acceso total y no puede degradarse; los roles del sistema no se eliminan.
- La UI oculta lo no permitido y `store`/`app` rechazan la acción en la capa de datos.

**Reportes:**
- Dashboard 3 · Servicios 3 · Clientes 3 · Conductores 3 · Contabilidad 7 · Tributos 4 · CxP 4 · Auditoría 3 · Usuarios 3 · Configuración 1.
- La impresión usa el diálogo del navegador; Excel descarga un `.xls` HTML en UTF-8 con BOM.
- Todos los reportes muestran tasa BCV, usuario y fecha; los contables incluyen el período consultado.

**Persistencia (causa probable del cliente perdido):**
- La base se guarda en `localStorage` con clave `envia_db_v1` y respaldo `envia_db_v1_backup`; se relee y verifica después de guardar.
- Los documentos ya no consumen el cupo de `localStorage`: viven en IndexedDB y se migran automáticamente.
- Si la escritura falla por cuota, ahora se lanza un error visible en lugar de cerrar el formulario silenciosamente.
- `deleteClient()` ya calcula `hasSvc` localmente antes de borrar; antes referenciaba una variable inexistente.

**Validación (Chrome headless/CDP):**
- `node --check` en todos los archivos JS sin errores.
- 12 módulos renderizados (incluye Negocios Asociados y Tienda & Inventario), botón Reportes presente y persistente al cambiar pestañas de Contabilidad y CxP.
- Reportes de asociados e inventario construyen columnas y filas sin excepciones; la descarga Excel genera el archivo y registra auditoría.
- Pestañas de Contabilidad (10) y CxP (3) sin scroll horizontal, en cuadrícula.
- Login tras logout abre `#/dashboard`; recarga conserva cliente creado.
- Rol personalizado solo con acceso a Clientes: no puede entrar a Contabilidad, no puede crear clientes y sí puede abrir reportes.
- 64 checkboxes de acciones y 13 pestañas en el editor de roles; “Acceso” solo concede `ver` y las pestañas, “Todo” concede todas las acciones.
- Documento de prueba guardado como `local://` en IndexedDB, resuelto como Data URL y eliminado correctamente.
- Manual con 12 secciones, 17 imágenes cargadas y cero errores de consola.
- Capturas nuevas: `16-centro-reportes.png` y `17-editor-roles-permisos.png`; manual con 12 secciones.

---

## 5.6 Móvil, asociados, tienda, RCV y vencimientos (07/11/2026)

**Objetivo:** mejorar el uso en teléfono, recuperar el cierre de sesión en el menú, renombrar los niveles, agregar negocios aliados, incorporar el Seguro RCV, controlar vencimientos documentales y crear la tienda del conductor con financiamiento y wallet.

| Archivo | Cambio |
|---------|--------|
| `js/services/routerService.js` | Nuevas rutas `partners` e `inventory`; menú de usuario en el topbar (perfil y logout); botón **Cerrar sesión** al final del sidebar con separación; corrección de `available2` en el calendario BCV. |
| `js/services/store.js` | Niveles `Zafiro/Esmeralda/Diamante`; estado `Inactivo por Documentos Vencidos`; cuentas 1.1.2.03, 1.1.6.01, 2.1.1.03, 4.2.1.02, 4.2.1.03, 5.2.2.01; reglas de asociados y tienda; CRUD de negocios, productos, financiamientos y movimientos; wallet del conductor; alertas y metadatos documentales; asientos demo. |
| `js/modules/drivers.js` | Documento **Seguro RCV**; fechas emisión/vencimiento por documento; lectura IA opcional; badges de vencimiento; inactivación/reactivación; wallet con ganancias, comisiones, compras y deuda; botón para asignar producto. |
| `js/modules/partners.js` | **NUEVO**: negocios asociados, cartera por cobrar/pagar, movimientos y asientos. |
| `js/modules/inventory.js` | **NUEVO**: catálogo, stock, ajustes, asignación a conductores, cuotas y abonos. |
| `js/services/ocrService.js` | **NUEVO**: lectura opcional de fechas vía endpoint compatible con OpenAI Vision; fallback manual. |
| `js/modules/dashboard.js` | Panel **Alertas operativas**: documentos vencidos/por vencer, stock bajo y comisiones de asociados. |
| `css/styles.css` | Menú de usuario, logout lateral, wallet, alertas documentales, cálculo de asignación, grilla de alertas y mejoras móviles (touch, tipografía, logout visible). |
| `index.html` | Carga de `ocrService.js`, `partners.js` e `inventory.js`. |
| `js/services/supabaseService.js` | Sincronización de `partners`, `partner_movements`, `products`, `driver_charges` y `driver_movements`. |
| `sql/supabase_schema.sql` | Nuevas tablas, columnas RCV/docs_meta, niveles, estado de inactividad, índices, triggers y RLS. |
| `docs/manual_usuario.md`, `MEMORY.md` | Manual v1.5 y registro de la sesión. |

**Decisiones de negocio:**
- **Negocios Asociados es un módulo independiente** (no una pestaña de proveedores). El asociado puede deber comisiones (CxC) y ENVIA puede deberle recaudaciones (CxP); separar las carteras evita mezclar antigüedad de CxP con ingresos por comisión.
- **Seguro RCV** se maneja como documento del conductor y como producto de tienda de $25; son dos controles distintos: el documento acredita la cobertura y el producto registra la venta/financiamiento.
- **Tienda:** toda asignación descuenta stock, genera CxC al conductor (1.1.2.02), ingreso por tienda (4.2.1.03) y costo (5.2.2.01). El saldo se muestra en la wallet y puede abonarse.
- **IA:** la lectura automática es opcional y configurable; si no hay endpoint o falla, se capturan las fechas manualmente. No se hardcodean claves ni se bloquea la carga.

---

## 5.7 Navegación, parámetros, planes y configuración (07/11/2026)

**Objetivo:** convertir el sidebar en acordeón con submenús, hacer que cada
subitem cambie el contenido real del módulo, ordenar Configuración del Sistema,
añadir planes/eventos de conductores, integraciones de APIs y tarifa fija o
porcentual por conductor.

**Cambios principales:**

| Archivo | Cambio |
|---------|--------|
| `js/services/routerService.js` | Submenús por módulo con **Reportes** al final; `getSubroute()` y `currentSubquery`; los subitems navegan con `?sub=...`; el sub `*-reports` abre el centro de reportes; oculta el `stat-strip` al entrar por subitem; orden de Configuración sincronizado con la pantalla. |
| `js/services/store.js` | `systemParams` con `nivel` y `tipo_plan`; `driverPlans` y `driverEvents`; `apiIntegrations`; `tipo_tarifa` en conductores; `applyDriverWeeklyPlan()` elige el plan por nivel + tarifa; migración `schemaVersion` 3 con blindaje de colecciones. |
| `js/modules/settings.js` | Orden definitivo: parámetros → planes → eventos → APIs → Supabase → estado → sincronización → respaldo; cada subitem se desplaza a su sección con margen para la barra sticky; CRUD de planes, eventos y APIs; formulario de parámetros con módulo, nivel y tipo de plan. |
| `js/modules/drivers.js` | Selector **Tarifa del conductor** (fija/porcentual), plan semanal acorde al nivel y tarifa, y detalle del plan en la tabla y el expediente. |
| `js/modules/inventory.js` | Se retiró la banda de estadísticas del encabezado (valor, unidades, financiado y alertas). |
| `css/styles.css` | `scroll-margin-top` y resaltado de sección para Configuración; ajustes del sidebar acordeón y responsive. |
| `sql/supabase_schema.sql` | `system_params.nivel`, `system_params.tipo_plan`, `drivers.tipo_tarifa` y migraciones idempotentes. |
| `docs/manual_usuario.md`, `README.md`, `MEMORY.md` | Manual y documentación alineados con la navegación y la configuración actual. |

**Decisiones:**
- **Reportes** es siempre el último subitem y abre el modal del módulo, no una
  pantalla repetida.
- El encabezado con estadísticas pertenece al módulo principal; los subitems
  muestran directamente su contenido.
- **Descripción** de un parámetro es informativa; la lógica se define por
  `key`, `tipo`, `value`, `module`, `nivel` y `tipo_plan`.
- **Tarifa del conductor:** `fijo` usa el plan de monto semanal; `porcentaje`
  usa el plan porcentual del mismo nivel. Si no existe el plan del tipo elegido,
  se usa el primer plan activo del nivel como respaldo.
- La migración sube a `schemaVersion = 3` y crea las colecciones faltantes aunque
  la base ya estuviera en la versión anterior.

**Validación:**
- `node --check` en todos los JS modificados.
- CDP en `file://`: reportes del sidebar abren el modal, subitems ocultan el
  `stat-strip`, inventario sin estadísticas, sin errores de consola.
- Cambio de subitem en Contabilidad modifica el tab activo (Libro Diario, Libro
  Mayor, Balance de Comprobación).

---

## 5.8 Navegación directa, topbar y reportes personalizados (07/11/2026)

**Objetivo:** corregir el regreso al Dashboard desde cualquier parte del menú,
simplificar la barra superior y permitir que el administrador cree listados a la
medida con la información ya almacenada.

**Cambios principales:**

| Archivo | Cambio |
|---------|--------|
| `js/services/routerService.js` | El título de cada módulo navega siempre a su pantalla principal y abre el acordeón; **Dashboard** vuelve al inicio desde cualquier ruta; se retiró el menú desplegable de perfil/logout del topbar y se conserva el icono de salida. |
| `js/modules/reports.js` | Catálogo de tablas y columnas; constructor **Nuevo reporte a la medida** para el administrador (módulo, tabla, columnas, filtro y orden); sección **Reportes personalizados** con editar/eliminar; impresión y Excel usan el mismo motor. |
| `js/services/store.js` | Colección `customReports` con CRUD, auditoría y persistencia; migración `schemaVersion = 4` con blindaje de la colección. |
| `js/services/supabaseService.js` | `customReports` → `custom_reports` en `TABLE_MAP` para la sincronización opcional. |
| `js/modules/settings.js` | `customReports` incluido en las tablas de respaldo/sincronización. |
| `css/styles.css` | Estilos del constructor (columnas, filtros, orden), insignia **Personalizado** y responsive. |
| `sql/supabase_schema.sql` | Tabla `custom_reports`, índices, RLS y política demo; migraciones idempotentes de sus columnas. |
| `docs/manual_usuario.md`, `manual.html`, `README.md`, `MEMORY.md` | Documentación del constructor, navegación y cierre de sesión actualizados. |

**Decisiones:**
- El constructor trabaja sobre **una tabla base** por reporte y guarda solo la
  definición (tabla, columnas, filtro, orden); no duplica datos.
- Los reportes personalizados se muestran en el módulo elegido. En esta versión
  solo el administrador podía crearlos, editarlos o eliminarlos; la sección 5.9
  amplía la creación a usuarios con permiso de reportes y escritura.
- Los roles con permiso de **Centro de reportes** pueden ejecutar los listados
  personalizados del módulo, pero no modificarlos.
- El menú de perfil del topbar se elimina; el cierre de sesión queda en el icono
  de la barra superior y en el pie del sidebar móvil.

**Validación:**
- `node --check` en los JS modificados.
- CDP en `file://`: Dashboard regresa desde un submódulo; el título del módulo
  abre su pantalla principal; `stat-strip` oculto en subitems.
- Creación de reportes de conductores (correo/dirección) y usuarios
  (nombre/correo), filtro y orden; Excel generado con las columnas y filas
  esperadas.
- Sin errores de consola.

---

## 5.9 Reportes según acceso, pestañas contables y título del Dashboard (08/11/2026)

**Objetivo:** alinear el constructor de reportes con el RBAC, reparar la
navegación interna de Contabilidad y ajustar el título del tablero.

**Cambios principales:**

| Archivo | Cambio |
|---------|--------|
| `js/modules/reports.js` | El constructor solo ofrece módulos y tablas a los que el usuario tiene acceso; los reportes personalizados se ocultan si la tabla pertenece a un módulo no permitido; `Nuevo reporte` aparece solo con permiso de reportes y escritura; cada usuario gestiona sus reportes y el administrador todos. |
| `js/services/store.js` | `customReports` guarda `creado_por` para controlar la edición/eliminación por propietario. |
| `js/services/routerService.js` | Nuevo `setSubroute()` para sincronizar pestaña, URL y sidebar sin re-renderizar el módulo. |
| `js/modules/accounting.js` | Las pestañas internas (Asientos, Plan de cuentas, Libro Mayor, Balance, etc.) actualizan la subruta y ya no vuelven a la pestaña anterior del sidebar. |
| `js/modules/dashboard.js` | El título **Así va la operación.** pasa a **Resumen de operaciones**. |
| `sql/supabase_schema.sql` | `custom_reports.creado_por` y migración idempotente. |
| `docs/manual_usuario.md`, `manual.html`, `README.md`, `MEMORY.md` | Documentación del acceso por rol/perfil y de la gestión de reportes por propietario. |

**Decisiones:**
- Crear reportes requiere permiso de **Centro de reportes** y capacidad de
  escritura; los roles de solo lectura solo ejecutan reportes existentes.
- El desplegable de módulos solo muestra módulos con permiso de reportes; el de
  tablas solo incluye datos de módulos accesibles para el rol o perfil.
- Un reporte personalizado solo se muestra si el usuario tiene acceso a su
  módulo y a la tabla de origen, evitando exponer datos de otras áreas.
- El propietario puede editar/eliminar su reporte; el administrador puede
  gestionar todos. Los reportes antiguos sin `creado_por` quedan bajo control
  del administrador.

**Validación:**
- `node --check` en los JS modificados.
- CDP en `file://`: las pestañas de Contabilidad cambian de contenido aun
  entrando por un subitem del sidebar; URL y subitem activo quedan sincronizados.
- SuperAdmin ve los 12 módulos y las 9 tablas; Contador no ve Usuarios ni
  Configuración; Auditor no ve el botón de creación y no puede editar/eliminar.
- El reporte creado por `contador` guarda `creado_por: contador` y solo muestra
  acciones de gestión a su propietario y al administrador.
- Dashboard muestra **Resumen de operaciones**. Sin errores de consola.

---

## 5.10 Sidebar toggle, endpoint BCV y detalle de auditoría (08/11/2026)

**Objetivo:** mejorar la usabilidad del menú lateral, corregir el endpoint de la API BCV y enriquecer la bitácora de auditoría.

**Cambios principales:**

| Archivo | Cambio |
|---------|--------|
| `js/services/routerService.js` | La flecha del módulo solo expande/recoge el acordeón sin navegar; el título del módulo sigue abriendo su pantalla principal. Se agregó `setSidebarModuleOpen()` y `aria-expanded` en toggle. |
| `css/styles.css` | Estilos del botón `.nav-toggle` (posición absoluta, rotación al abrir, colores). |
| `js/services/store.js` | Endpoint predeterminado de `bcv_tasa_dolar` pasa de `https://bcv.org.ve` a `https://rates.dolarvzla.com` (servicio real usado por `exchangeRateService.js`). `addAuditLog` acepta `extras` con `antes`/`después`; upsert/delete de clientes, conductores, proveedores, negocios asociados, planes, eventos, parámetros, APIs y usuarios guardan el diff. |
| `js/modules/audit.js` | Las filas de la bitácora son clicables y abren un modal con detalle del movimiento, tabla de cambios campo a campo (antes → después) y registro JSON completo. |

**Decisiones:**
- El endpoint `https://bcv.org.ve` solo era una referencia descriptiva; el consumo real de tasa BCV se hace desde `https://rates.dolarvzla.com` (CDN público, sin API key) en `js/services/exchangeRateService.js`.
- El detalle de auditoría se guarda como `extras.antes` / `extras.después` en cada entrada; las filas antiguas sin el campo se muestran sin tabla de cambios.
- Al pulsar una fila de auditoría se abre una ventana (modal) con el detalle completo, no solo el texto resumido.

**Validación:**
- `node --check` en JS modificados.
- CDP en `file://`: clic en flecha de Conductores abre y cierra el acordeón; URL y estado `aria-expanded` se mantienen consistentes.
- CDP en `file://`: abrir Bitácora de Auditoría, pulsar una fila y se abre el modal con detalle; sin errores de consola.

---

## 5.11 Rediseño visual ENVIA Spatial OS (08/11/2026)

**Objetivo:** transformar la interfaz en una plataforma fintech de vanguardia sin
tocar la lógica de negocio, los identificadores del DOM ni los cálculos SENIAT.

**Cambios principales:**

| Archivo | Cambio |
|---------|--------|
| `css/styles.css` | Capa visual 2.0: tokens de tema, fondo ambiental, dock flotante, topbar de cristal, Bento Grid, smart tables, fichas documentales, modales, command palette y login cinematográfico (simplificado a tarjeta centrada en 5.12). |
| `index.html` | `data-theme="dark"`, composición de login (simplificada a tarjeta centrada en 5.12), capas ambientales y raíz de la command palette. Se conservaron todos los `id`, `name`, `data-*` y eventos. |
| `js/services/experienceService.js` | Nuevo servicio: tema persistente `Dark Fintech` / `Light Spatial`, command palette global (`Ctrl/Cmd+K`), búsqueda de módulos, cédulas/RIF, facturas, servicios y productos. |
| `js/services/routerService.js` | Topbar con buscador global, botón de tema y cápsula BCV `LIVE` con conversión rápida. Sin cambios en rutas, RBAC ni sesión. |
| `js/modules/ui.js` | Iconos nuevos `sun`, `moon`, `command`, `sparkles`, `layers`. |
| `js/modules/settings.js` | Versión visible actualizada a `1.13.2`. |
| `_backup_diseno_original/` | Copia exacta de `index.html`, `css/` y `js/` del diseño anterior. |
| `revertir_diseno.ps1` | Restaura el diseño anterior desde el respaldo. |
| `.agents/skills/avant-garde-ui.md` | Directivas permanentes de diseño para futuras iteraciones. |

**Decisiones:**
- Tema oscuro por defecto por identidad de marca; `Light Spatial` conserva la
  legibilidad de oficina. La preferencia vive en `envia_theme_v2`.
- El dock lateral se mantiene oscuro en ambos temas para preservar el logo blanco
  de `/imagen`.
- Las tablas se transforman en filas-tarjeta con desplazamiento horizontal
  cuando el ancho no alcanza; no se elimina ninguna columna.
- La command palette abre fichas existentes mediante los métodos públicos de
  cada módulo (`openDetail`), sin duplicar lógica.
- La app sigue funcionando con `file://`, sin build, sin módulos ES y sin
  Supabase.

**Validación:**
- `node --check` en `experienceService.js`, `routerService.js`, `ui.js`,
  `settings.js` y `store.js`.
- CDP en `file://`: login, tema oscuro/claro persistente tras recarga,
  navegación por módulos, command palette con búsqueda de cédula y apertura de
  ficha, dock móvil, menú móvil, modales y tablas; `0` errores de consola.
- Sin desbordamiento horizontal del documento en escritorio 1440 px ni móvil
  390 px.
- Imágenes de marca cargadas; no se modificaron datos ni asientos.

---

## 5.12 Login centrado y ajuste móvil (08/11/2026)

**Objetivo:** simplificar el acceso a una sola tarjeta centrada, eliminando el
panel visual izquierdo, sin perder la identidad de marca.

**Cambios:**
- `index.html`: retirado el bloque `<aside class="login-visual">`; el formulario
  queda como único contenido dentro de `.login-panel`.
- `css/styles.css`: el `.login-panel` vuelve a ser una columna flex centrada;
  `.login-form-side` y `.login-card` se limitan a 470 px y se centran.
- La pantalla de login permite `overflow-y: auto` y usa `margin: auto` en el
  panel, de modo que en móvil el formulario se puede desplazar sin recortes.
- Las auroras y glows pasan a `position: fixed` para no crear espacio de scroll.
- Ajustes móviles: padding reducido, ancho completo y ocultación de la tarjeta
  lateral ya retirada.

**Validación:**
- Escritorio 1440×960: tarjeta centrada (470 px), sin scroll vertical.
- Móvil 390×844: tarjeta de 366 px, botón visible, sin overflow horizontal.
- Móvil 360×640: scroll vertical disponible (708 px de alto), botón visible.
- Login con `ENVIA` / `123456789` y entrada al Dashboard en móvil: correcto.
- `node --check` sin fallos; `0` errores de consola.

---

## 5.13 Inventario consultable, navegación y sincronización (11/11/2026)

**Objetivo:** resolver siete ajustes de usabilidad sin tocar datos, RBAC ni
cálculos fiscales.

**Cambios:**
- `js/modules/inventory.js`: al pulsar una fila se abre la **Ficha del producto**
  de solo lectura con disponibilidad, economía, financiamientos y **kardex
  resumido** (saldo inicial + asignaciones + ajustes de auditoría). La edición
  solo se habilita con **Editar producto**; los botones de la fila no abren la
  ficha y la fila responde a `Enter`/`Espacio`.
- El botón **Nuevo producto** usa el icono circular `refresh`. Las altas y
  asignaciones cierran la ventana y navegan al inventario para evitar que la
  subruta reabra el formulario.
- `js/modules/drivers.js`: al guardar un conductor se cierra la ventana y se
  navega a `#/drivers`; el alta ya no se reabre desde `envia_subroute`.
- `js/services/routerService.js`: el acordeón del sidebar se cierra al pulsar de
  nuevo el módulo; `renderRoute` limpia `envia_subroute` cuando no hay `?sub=`.
- `js/services/supabaseService.js`: timeout de **20 s** por solicitud REST y
  prueba de conexión; `syncAll` corta tras un fallo de red y devuelve reporte.
- `js/modules/settings.js`: `finally` libera el botón; el toast incluye el primer
  error; versión visible **1.13.2**.
- `css/styles.css`: contraste explícito de `rate-refresh` en ambos temas, hover
  de filas y kardex compacto con tarjetas en móvil.

**Validación:**
- `node --check` en los seis archivos JS modificados.
- CDP `file://` 1440×960: ficha sin inputs, kardex con 2 líneas, edición desde el
  botón, icono `refresh`, tema claro, acordeón abre/cierra, alta de conductor y
  asignación cierran sin reabrir.
- Subrutas `drivers?sub=drivers-new`, `inventory?sub=inventory-assign` e
  `inventory?sub=inventory-new`: guardan, navegan al módulo y dejan
  `envia_subroute=null`.
- Timeout simulado con un servidor local que no responde: el botón vuelve a
  **Sincronizar ahora** a los 21,6 s, con toast de detalle y `lastSync` sin
  actualizar.
- Móvil 390×844: ficha dentro del viewport (370 px), kardex en tarjetas,
  `docW=390` y 0 errores; barrido de 320 px en los 12 módulos sin overflow.
- Consola del navegador: 0 errores.

---

## 5.14 Sincronización remota completa y ajuste de esquema (11/11/2026)

**Objetivo:** dejar la base de Supabase alineada con los datos locales y corregir
las diferencias de esquema que bloqueaban la sincronización completa.

**Cambios:**
- `sql/supabase_schema.sql`: se agregó la columna `creado_por` a `driver_plans`,
  se alineó la restricción de niveles con `Zafiro`/`Esmeralda`/`Diamante`, se
  aseguró la columna `nivel` en instalaciones existentes y se movieron los
  comentarios de columnas migradas después de sus `ALTER TABLE`.
- `js/services/supabaseService.js`: `driverEvents` normaliza `nivel_aplicar`,
  `fecha_inicio` y `fecha_fin` vacíos a `NULL` antes del upsert.
- Se aplicó el esquema actualizado al proyecto `vnxmztvkrskppznaaenq` y se
  ejecutó una sincronización completa.
- Se eliminaron **155 líneas contables duplicadas** que no existían en la base
  local; antes se guardó un respaldo en
  `%TEMP%\opencode\remote-lines-backup.json`.

**Validación:**
- 22 tablas remotas comparadas contra la base local: todas coinciden.
- 50 asientos y 155 líneas contables remotas; sin faltantes ni duplicados.
- `node --check js/services/supabaseService.js` sin errores.

---

## 5.15 Resumen visual de errores de sincronización (11/11/2026)

**Objetivo:** evitar que el usuario vea solo un toast corto con el primer error
de Supabase y no sepa qué tablas corregir antes de volver a sincronizar.

**Cambios:**
- `js/modules/settings.js`: al terminar una sincronización con errores se abre
  un modal con el resumen de tablas rechazadas, cantidad de registros locales,
  mensaje técnico y pista de corrección. Incluye **Ver mapa de sincronización**
  y **Entendido**; la X y el clic fuera también cierran.
- Se agregó **Ver resumen de errores** en el resultado de la última
  sincronización para reabrir el modal sin repetir el proceso.
- El toast de fallo se sustituyó por el modal; el toast de éxito se conserva.
- `css/styles.css`: estilos del resumen, tarjetas de error, foco del mapa y
  ajustes responsive para 390 px.
- `README.md`, `docs/manual_usuario.md` y versión visible actualizados a
  **1.13.3**.

**Validación:**
- `node --check js/modules/settings.js` sin errores.
- Prueba en Chrome headless `file://` con reporte simulado de 3 tablas:
  modal abierto, 3 errores visibles, cierre con X, clic fuera y reapertura.
- Captura móvil 390×844 sin solapamiento del pie del modal.

---

## 5.16 Detalle por registro y estado de error en el mapa (11/11/2026)

**Objetivo:** que el resumen de sincronización indique el registro exacto que
debe corregirse y que el mapa muestre qué tablas no se actualizaron.

**Cambios:**
- `js/modules/settings.js`: el resumen detecta registros con firmas de campos
  distintas (faltantes/sobrantes), cédulas/RIF con formato inválido y asientos
  con `origen` no permitido. Muestra cédula/RIF, nombre o descripción, campos
  afectados y valores permitidos.
- El mapa usa `lastReport` para pintar el estado real: **Error** en tablas
  rechazadas, **Sincronizado** en tablas actualizadas y **Listo/Local** cuando
  aún no hay una sincronización.
- El estado **Error** es un botón: abre el resumen filtrado a esa tabla y a sus
  registros concretos.
- Se muestra un aviso sobre el mapa con la cantidad de tablas no actualizadas.
- Al abrir el resumen se retiran los toasts visibles para que no tapen el pie
  del modal.
- `css/styles.css`: estilos del aviso del mapa, estado Error, filas rechazadas
  y bloque de registros a corregir.
- Versión visible y documentación actualizadas a **1.13.4**.

**Validación:**
- `node --check js/modules/settings.js` sin errores.
- Prueba con datos simulados: cliente sin `url_foto_cedula`/`url_foto_rif` y
  cédula `V11144455`, conductor sin cinco campos y dos asientos con
  `origen: tienda`.
- El resumen mostró los registros exactos; el mapa mostró 3 estados **Error**;
  al pulsar Clientes se abrió el detalle filtrado; **Ver mapa** cerró el modal y
  enfocó la sección.
- Sin errores de consola en Chrome headless.

---

## 5.17 Asistente Inteligente ENVIA con Google Gemini (11/11/2026)

**Objetivo:** integrar un chat flotante conectado a Google Gemini, con contexto
operativo filtrado por RBAC y credenciales guardadas solo en el navegador.

**Cambios:**
- `js/services/chatbotService.js`: servicio nuevo con `enviarMensajeGemini`,
  `probarConexion`, configuración local, historial, Markdown seguro, widget y
  bloqueo previo de consultas sobre módulos no permitidos.
- `index.html`: widget flotante en la esquina inferior derecha, cuatro preguntas
  rápidas, ventana de cristal, formulario y carga de `chatbotService.js`.
- `js/modules/settings.js`: sección **Configuración de Asistente ChatBot** con API
  Key, modelo, guardado, prueba de conexión, estado y acceso al asistente.
- `js/services/routerService.js`: subitem **Asistente ChatBot** en Configuración.
- `css/styles.css`: estilos del widget, ventana, burbujas, Markdown, sugerencias,
  estados de carga/error, responsive 390 px y temas claro/oscuro.
- `README.md`, `docs/manual_usuario.md` y `manual.html`: documentación y versión
  visible actualizadas a **1.14.0** (manual 1.6.0).
- `sql/supabase_schema.sql`: esquema 1.1; se habilitó el origen `tienda` y se
  agregó una migración idempotente para la restricción de `accounting_entries`.
  La API Key y el historial del asistente siguen siendo locales y no se
  sincronizan con Supabase.

**Seguridad:**
- La API Key se guarda en `localStorage` (`envia_chatbot_v1`) y se envía
  directamente a Google Gemini desde el navegador. Para producción debe usarse
  un proxy backend; nunca una `service_role` ni secretos en el frontend.
- El contexto se construye con los módulos que `NS.session.can` / `canAction`
  permiten. El bloqueo local rechaza consultas de módulos no autorizados y el
  `system_instruction` refuerza la restricción y la prohibición de temas ajenos
  al ERP.
- Markdown seguro: se escapa el texto y solo se generan `<strong>`, `<em>`,
  listas, encabezados y `<code>`.

**Validación:**
- `node --check` sobre `chatbotService.js`, `settings.js` y `routerService.js`.
- Chrome headless `file://`: login, dashboard, apertura del widget, 4 sugerencias,
  flujo sin API Key, navegación a Configuración, sección visible y versión 1.14.0.
- Guardado de credenciales con clave inválida: `localStorage`, badge **Requiere
  atención**, resultado de prueba y sin excepciones.
- Envío con clave inválida: indicador **Pensando...**, botones deshabilitados,
  error legible y sin excepciones.
- Markdown, contexto de servicios/ranking y guard de contabilidad simulado.
- Temas claro/oscuro y viewport 390×844 sin desbordamiento horizontal.
- CORS desde `file://` verificado con respuesta 400 controlada de Gemini.

## 5.18 Producción Vercel y sincronización Supabase (12/11/2026)

**Objetivo:** publicar v1.14.0 en la URL de producción y completar la
sincronización del esquema y los datos con Supabase.

**Producción:**
- URL: <https://envia-erp.vercel.app>
- Commits desplegados: `9530d64`, `f941b23`, `13a4c54`, `228d5df` y `deafca2`
  sobre `main`.
- Vercel publicó el asistente Gemini y el widget flotante.
- Smoke test en Chrome headless: login, dashboard, widget, 4 sugerencias,
  Configuración ChatBot y versión 1.14.0 sin excepciones.

**Supabase:**
- Proyecto: `vnxmztvkrskppznaaenq`.
- Esquema actualizado a 1.1: `accounting_entries_origen_check` incluye `tienda`.
  Migración aplicada con `supabase db query --remote`.
- `supabaseService.js`: normaliza cédula/RIF antes del upsert, homogeneiza las
  columnas de cada lote y completa `fecha_registro` en clientes/conductores
  antiguos.
- `settings.js`: `ACCOUNTING_ORIGINS` incluye `tienda`.
- Sync completo: 11 clientes, 9 conductores, 58 asientos, 171 líneas, 0
  desbalanceados y 0 asientos sin líneas.
- Nota: la configuración de Supabase y la API Key de Gemini siguen siendo
  locales por navegador.

## 5.19 Saneamiento de líneas contables y reintentos REST (12/11/2026)

**Problema 1 — líneas contables duplicadas en Supabase.** Cuando un asiento
conserva su número pero cambia su id local, la FK `on update cascade` de
`accounting_entry_lines.entry_id` reasigna las líneas antiguas al asiento nuevo
conservando su id viejo. Quedaban dos juegos de líneas por asiento (326 líneas
para 58 asientos) y los reportes duplicaban los importes.

**Problema 2 — timeouts de la sincronización.** El proyecto Supabase (plan
gratuito) se suspende tras un tiempo de inactividad; la petición REST podía
superar los 20 s de timeout y abortar toda la sincronización.

**Cambios en `js/services/supabaseService.js`:**
- `syncAll` resuelve el id remoto por `numero` de asiento y reutiliza ese id
  al enviar cabecera y líneas, de modo que la PK ya no cambia y no se arrastran
  las líneas antiguas.
- `cleanupStaleEntryLines()` detecta los asientos con líneas obsoletas (id que
  no corresponde al prefijo del asiento), los vacía por completo y permite que
  la sincronización reenvíe el juego completo de líneas. El vaciado debe ser
  total: el trigger diferido `trg_lines_balanced` valida el asiento al cerrar
  la transacción y rechaza un borrado parcial por descuadre.
- `rest()` reintenta hasta 3 veces con espera creciente (2 s / 5 s / 12 s) y
  timeout de 30 s, solo ante fallos de red o tiempo de espera.

**Validación:**
- Sync completo en producción: 20/20 tablas OK, 50 asientos saneados
  (`cleaned: 50`), 58 asientos y 171 líneas en Supabase.
- Segunda sync idempotente: `cleaned: 0`, `lastSync` actualizado.
- Integridad en Supabase: 0 asientos desbalanceados, 0 asientos sin líneas,
  0 desbalanceados en el origen `tienda`.
- Orígenes presentes: apertura 1, compra 7, gasto 4, liquidacion 16, pago 2,
  servicio 16, tienda 8, wallet 4.

## 5.20 API Key de Gemini en el servidor y modelo vigente (12/11/2026)

**Problema 1 — el modelo por defecto ya no existe.** El chatbot usaba
`gemini-1.5-pro`, que Google retiró: toda consulta devolvía HTTP 404
("This model is no longer available"). Los modelos `gemini-3.8-flash` y
`gemini-3.7-flash` responden 503 por demanda alta.

**Problema 2 — la clave no podía ir en el frontend.** El repositorio es
público, así que la API Key no puede escribirse en `js/`. Se creó un proxy
serverless que la mantiene en el servidor.

**Cambios:**
- `api/chatbot.js` (nuevo, serverless Vercel): expone `GET ?action=status` y
  `POST`. Lee `GEMINI_API_KEY` de las variables de entorno, nunca la devuelve
  al cliente, aplica su propio prompt corporativo (ignora el del cliente),
  límite de 20 consultas por minuto y por IP, y recorta las entradas.
- `chatbotService.js`: `DEFAULT_MODEL` = `gemini-3.5-flash`; lista
  `MODEL_FALLBACKS` (`gemini-3.5-flash` → `gemini-3.5-flash-lite` →
  `gemini-3.1-flash-lite`) que se prueban en orden; `proxyAvailable()` detecta
  el proxy y lo prioriza sobre la clave local; `thinkingBudget: 0` para evitar
  gastar tokens en razonamiento; timeout de prueba 40 s.
- `settings.js`: la sección refleja el modo servidor (estado "Configurado en el
  servidor", modelo "Servidor (Gemini)") y ya no sugiere `gemini-1.5-pro`.
- `vercel.json` se dejó **sin tocar**: Vercel resuelve `/api/*` antes de aplicar
  el rewrite `/(.*)` → `/index.html`.

**Vercel (proyecto `jealb/envia-erp`):**
- Variable `GEMINI_API_KEY` creada como **Secret** para el entorno Production.
- CLI de Vercel autenticado; `.vercel/` y `.env.local` están en `.gitignore`.

**Lecciones de despliegue (importantes):**
- Añadir `package.json` al repo **rompe el build**: Vercel deja de tratar el
  proyecto como sitio estático y exige un `buildCommand`. El repo es estático
  puro, sin `package.json`.
- El bloque `"functions"` en `vercel.json` no es necesario para un proyecto
  estático con `api/`.
- Tras cambiar variables de entorno hay que **redesplegar** (`vercel redeploy`);
  un push nuevo no basta.

**Validación en producción:**
- `GET /api/chatbot?action=status` → `{"ok":true,"configured":true}`.
- `POST /api/chatbot` con una consulta real → respuesta correcta de Gemini.
- Navegador con perfil **sin** API key local: widget en "Gemini · servidor",
  consulta respondida con `gemini-3.5-flash`, sin excepciones ni errores de
  consola.
- Guard RBAC: con el módulo de Contabilidad revocado, la consulta se bloquea
  con el mensaje de módulos permitidos y el contexto enviado **excluye** los
  datos de Contabilidad.
- Camino local (clave en `localStorage`) también verificado respondiendo.

## 5.21 Corrección del modo servidor en el widget (12/11/2026)

**Síntoma:** con el proxy configurado, el widget mostraba el badge
"Gemini · servidor" pero al enviar un mensaje respondía *"necesito que
primero configures la API Key"*, aunque la conexión aparecía verificada.

**Causa raíz (bug de código, no de configuración):** en `sendMessage()` la
guarda `if (!getConfig().apiKey)` miraba **solo** la clave local del navegador
y bloqueaba la consulta **antes** de llegar a `enviarMensajeGemini()`, que sí
sabe usar el proxy. En modo servidor la clave local no existe por diseño, así
que el chat quedaba inutilizable. La verificación anterior no lo detectó
porque probó la API interna (`enviarMensajeGemini()`) y no el flujo del widget
(`sendMessage()`) que usa el usuario: **falta de cobertura de la prueba**.

**Correcciones en `js/services/chatbotService.js`:**
- `sendMessage()`: espera `proxyAvailable()` y usa `isConfigured()`.
- `isConfigured()`: ahora cubre clave local **o** proxy. Se añadió `hasLocalKey()`
  para los casos específicos del navegador.
- `resetConversation()`: el saludo usa `isConfigured()`.
- `addNoKeyNotice()`: texto coherente con el modo servidor.
- `buildContext()`: informa al modelo "asistente Gemini configurado en el
  servidor" en vez de "sin credenciales".
- `saveConfig()`: ya no exige clave local si el servidor está configurado.
- `probarConexion()`: sin clave local cae al proxy (`probarConexionServidor()`).
- `initWidget()`: repinta el greeting cuando el proxy resuelve.

**Correcciones en `js/modules/settings.js`:**
- Campo de API Key deshabilitado con placeholder "Gestionada en el servidor"
  y nota de que es opcional cuando hay proxy.
- "Probar conexión" y "Guardar" funcionan sin clave local en modo servidor.
- `render()` espera la resolución del proxy y se vuelve a pintar.
- El "última prueba" heredado solo se muestra si la credencial sigue presente
  (evita el "Conexión verificada" engañoso).

## 5.22 Cuota de Gemini: es POR MODELO (12/11/2026)

**Hallazgo:** el plan gratuito de Gemini permite **20 requests/día por modelo**
(métrica `generate_content_free_tier_requests`, cuota
`GenerateRequestsPerDayPerProjectPerModel-FreeTier`). Agotar un modelo **no**
afecta a los demás: `gemini-3.5-flash` y `gemini-3.6-flash` agotaron su cuota
mientras `gemini-3.5-flash-lite` seguía respondiendo 200.

**Bug asociado:** `thinkingConfig: { thinkingBudget: 0 }` es **inválido** en los
modelos `lite` (responden HTTP 400 "Request contains an invalid argument"), y
el código abortaba la lista de respaldo en cualquier 400. Se quitó
`thinkingConfig` y ahora solo 401/403 (y un 400 que mencione la API Key) son
definitivos; un 400 por argumento inválido pasa al siguiente modelo.

**Cambios:**
- `api/chatbot.js`: lista ampliada a `gemini-3.5-flash`, `gemini-3.6-flash`,
  `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-flash-lite-latest`;
  se continúa ante 400/404/429/503; mensaje de 429 con enlace a
  <https://ai.dev/rate-limit>; `friendlyError` distingue "API key not valid" de
  "invalid argument".
- `js/services/chatbotService.js`: misma lista y misma regla de fallback.

**Validación:** con la cuota de `3.5-flash` y `3.6-flash` agotada, el proxy de
producción respondió 200 con `gemini-3.5-flash-lite` y el widget mostró la
respuesta real (10 clientes, 6 activos).

**Advertencia para el usuario:** la cuota gratuita es muy baja (20/día por
modelo) y se comparte entre todos los usuarios del proxy. Para uso intensivo
se necesita una API Key de pago.

---

## 5.23 Módulo Tesorería y Bancos + compactación segura (02/12/2026)

**Objetivo:** incorporar el módulo de Tesorería en tres fases (compactación,
módulo completo con Supabase, documentación) sin romper los módulos existentes,
el chatbot ni el workflow de keep-alive.

### Fase 1 · Compactación segura
- `exchangeRateService.start()`: eliminados `console.log` de depuración y
  variables sin uso.
- `store.js`: extraído `DEFAULT_SYSTEM_PARAMS` (una sola fuente de parámetros
  por defecto en lugar de literales repetidos en el seed y la migración).
- `ui.js`: nuevo helper `ui.shortDate()` reutilizado por el Dashboard y la
  Tesorería, en lugar de formateos de fecha duplicados.
- `dashboard.js`: usa `ui.shortDate()`.
- **Ahorro estimado:** ~35–40 líneas netas y 3 bloques duplicados menos
  (≈1,5 % del JS de servicios/módulos); sin cambios funcionales.

### Fase 2 · Módulo Tesorería y Bancos
**Archivos nuevos**
- `js/services/treasuryService.js` — motor local (espejo de las invariantes de
  los RPC) + puente remoto: catálogos y seeds, movimientos, transferencias,
  reversos, bandeja, conciliaciones, métricas, datos de reportes, CRUD de
  maestros, captura de tasas, publicación de catálogos y `pullEntry` para
  cachear el asiento generado.
- `js/modules/treasury.js` — UI de cinco pestañas, modales, exportación
  CSV/Excel, impresión y detalle de movimientos.
- `supabase/migrations/20261202000000_treasury_module.sql` — tablas, índices, trigger de
  inmutabilidad, seeds, RLS, helpers y RPCs. **Se ejecuta después de
  `sql/supabase_schema.sql`.**

**Archivos modificados**
- `store.js`: permisos (`treasury` con pestañas y acciones), roles por defecto,
  cuentas contables nuevas (`1.1.1.05`, `1.1.1.06`, `1.1.1.07`, `4.2.1.04`,
  `4.2.1.05`, `6.1.2.07`, `6.1.2.08`), colecciones y guardas de esquema.
- `routerService.js`: ruta `treasury`, menú y contador de pendientes.
- `supabaseService.js`: expuestos `rest`, `rpc` y `select`.
- `index.html`: carga de `treasuryService.js` y `treasury.js`.
- `css/styles.css`: estilos de KPIs, filtros, Kardex, reportes, grids y
  responsive/tema oscuro.
- `chatbotService.js`: conocimiento de Tesorería y entrada en `MODULE_ORDER`.
- `manual.html`, `docs/manual_usuario.md`, `MEMORY.md`.

### Arquitectura de Tesorería
- Pestañas: **Resumen · Bandeja Apps · Kardex y operaciones · Reportes ·
  Mantenimientos**.
- Tablas remotas: `banks`, `bank_accounts`, `payment_methods`,
  `treasury_concepts`, `exchange_rates`, `bank_movements`, `treasury_app_queue`,
  `bank_reconciliations`, `treasury_audit_logs`.
- `cuenta_contable_id` es `text` y referencia `chart_of_accounts(codigo)`.
- RPCs: `rpc_register_bank_movement`, `rpc_transfer_between_accounts`,
  `rpc_reverse_bank_movement`, `rpc_process_app_queue_item`,
  `rpc_reconcile_bank_account`.
- Retornos: registro/bandeja `{ok,movement_id,entry_id,saldo_actual,warning}`;
  transferencia `{ok,group_id,origen_id,destino_id,entry_id,diferencial,warning}`;
  reverso `{ok,mirror_id,entry_id,saldo_actual,warning}`; conciliación
  `{ok,reconciliation_id,estado}`.
- En modo remoto la mutación va por RPC y luego se refrescan las tablas de
  tesorería y el asiento (`pullEntry`) para que Contabilidad quede consistente.
- Sin Supabase el motor local aplica las mismas reglas: bloqueo de período
  cerrado, antiduplicado de referencias de entrada, secuencia de saldos,
  prohibición de fechas anteriores al último movimiento confirmado y asiento
  automático por cada operación.
- IGTF: en `ENTRADA` reduce el depósito neto; en `SALIDA` aumenta el egreso.
- Transferencias con monedas distintas: diferencial a `4.2.1.04` (ganancia) o
  `6.1.2.07` (pérdida); comisiones a `6.1.2.05`.

### Validación ejecutada
- `node --check` en todos los JS modificados.
- Chrome headless: 13 módulos y 5 pestañas sin errores de consola.
- Flujos probados: movimiento manual con asiento, transferencia misma moneda,
  transferencia con diferencial, reverso espejo, aprobación de bandeja,
  bloqueo de período cerrado y bloqueo de referencia duplicada.

## 5.24 Ajustes de Tesorería, cripto y experiencia (03/12/2026)

**1. Configuración del ChatBot/Gemini persistente.** El formulario se comporta
igual que el de Supabase: la API Key y el modelo se guardan en `localStorage`
(`envia_chatbot_v1`), se rellenan al recargar y ahora el campo es editable aun
con proxy activo. Si existe clave local, este navegador la usa; si no, se usa la
clave del servidor. Se añadió el botón **Usar clave del servidor**.

**2. Sin criptomonedas + textos reparados.**
- Eliminados Binance Pay, la cuenta Binance USDT y las conversiones USDT.
  `normalizeCurrency` solo admite VES/USD.
- `sanitizeLegacy()` corre en cada arranque y tras `pullRemote()`: elimina
  catálogos/ movimientos cripto heredados y renombra cuentas contables con
  «Binance/USDT».
- `fixText()` + `repairDeep()` reparan mojibake (`Pago MÃ³vil` → `Pago Móvil`)
  en todo el `db`, incluidas las descripciones de asientos, y se persiste.

**3. Saldo inicial y Kardex mensual.**
- Cada cuenta guarda `saldo_inicial` y el motor calcula `saldo_actual`.
- `accountMonth(accountId, mes)` devuelve saldo inicial, entradas, salidas y
  saldo final del mes usando la variación de saldo (segura entre monedas).
- La pestaña pasó a llamarse **Kardex Bancario** y se filtra por banco y mes
  (`input type=month`), sin rango desde/hasta.

**4. Reapertura de períodos.** `closedPeriods()` y `reopenPeriod(id, motivo)`.
La reapertura es **en cascada** (abre también cierres posteriores de la cuenta),
devuelve a CONFIRMADO los movimientos conciliados y registra auditoría con
usuario, fecha y motivo. UI en *Mantenimientos → Períodos cerrados*, visible y
operativa solo para SuperAdmin.

**5. Resumen de Tesorería.** Se retiró el donut «Mix de métodos · 30 días»
(requería hover) y el flujo de caja pasó a histórico. Ahora hay una tabla
completa por método con operaciones, entradas, salidas y neto.

**6. Datos de prueba.** `loadDemoData()` crea «Banco Prueba VES» y
«Banco Prueba USD» con movimientos de los últimos 3 meses (cuentas dedicadas,
para no chocar con la regla de fechas secuenciales de las cuentas reales).

**7. Flecha del menú lateral.** Se añadió `.nav-row` como contenedor de la fila
y el `.nav-toggle` se ancla a ella (antes usaba `top:50%` sobre `.nav-module`,
que crece al abrir el acordeón y desplazaba la flecha hasta un subitem).
`setSidebarModuleOpen`, el clic del módulo y el resaltado activo usan
`closest('.nav-module')`.

**Validación:** 14 rutas sin errores de consola; reparación de mojibake;
resumen sin «30 días» ni USDT; Kardex con saldo inicial/final y cambio de mes;
18 movimientos demo; cierre de mes bloquea (`El período contable está cerrado`),
reapertura lo libera y deja 1 registro en `treasuryAuditLogs` y 1 en la
bitácora; flecha del sidebar centrada (delta 0 px).

## 5.25 Limpieza remota de cripto y checklist de cierre (03/12/2026)

**DELETE ejecutado en Supabase** (`vnxmztvkrskppznaaenq`) con el CLI y PAT:

- Eliminados en una transacción: 1 banco (`Binance / USDT`), 1 método
  (`Binance Pay`), 1 cuenta (`Binance USDT`) y la cuenta contable `1.1.1.05`
  (renombrada a `Banco / Billetera USD` si tuviera referencias).
- Orden seguro por FKs: `treasury_app_queue` → `bank_reconciliations` →
  `bank_movements` → `bank_accounts` → `payment_methods` → `banks` →
  `chart_of_accounts`.
- Resultado verificado: **0 filas** con Binance/USDT; totales 8 bancos,
  6 métodos y 5 cuentas.

**Regla permanente de cierre.** Se creó `docs/checklist_publicacion.md` y se
añadió la sección **6.1** en `AGENTS.md`: al terminar cualquier implementación
hay que actualizar Supabase, Vercel, GitHub, la URL, `MEMORY.md`, `README.md`,
`docs/manual_usuario.md` y `manual.html`, validar y limpiar temporales, sin que
el usuario tenga que pedirlo.

## 5.26 Detalle de movimientos, móvil y caché (03/12/2026)

**1. Más información en el Kardex.** El formulario de movimiento captura ahora
**N° documento / comprobante**, **observaciones** y **enlace del comprobante**,
además de referencia, tercero, descripción, método y tasa. El Kardex muestra
columnas de **referencia/documento**, **tercero** (tipo + cédula/RIF) y, bajo el
concepto, las **observaciones**; el comprobante se abre como enlace. El detalle
también aparece en el modal del movimiento.

- **Supabase:** migración `supabase/migrations/20261203000000_treasury_movement_details.sql`
  aplicada al proyecto remoto. Añade `bank_movements.observaciones` y la RPC
  `rpc_register_bank_movement_v2` (envoltura de la original que guarda documento
  y observaciones). La app usa v2 y cae a v1 si la migración no estuviera.

**2. Kardex por mes.** La pestaña ya filtraba por banco + mes; ahora el reporte
**Estado de cuenta / Kardex** también usa selector de **mes** (sin desde/hasta).

**3. Flecha del sidebar.** El chevron está anclado a `.nav-row` y quedó centrado
en ambos estados (0 px de desfase medido). La causa de que el usuario siguiera
viéndolo mal era **caché del navegador**: se añadió `?v=1.16.0` a `css/styles.css`
y a todos los scripts de `index.html`. **Al cambiar CSS/JS hay que subir ese
`?v=`.**

**4. Menú móvil.** El overlay (z-index 55) tapaba la topbar (40) y no tenía
manejador. Ahora la topbar va en z-index 56, el overlay cierra el menú al
tocarlo, **Escape** también lo cierra y se bloquea el scroll del body
(`body.nav-open`). El botón ☰ abre y cierra.

**5. Tasa BCV en móvil.** Se eliminó el `display:none` del widget en ≤520 px;
ahora se muestra compacto (solo el valor) y se ocultan fecha, conversión, "Live"
y botones. Verificado a 375 px sin desbordamiento horizontal.

**Validación:** formulario con los 3 campos nuevos; movimiento guarda
observaciones/documento/comprobante/tercero; Kardex los muestra; reporte con
selector de mes; flecha a 0 px cerrada y abierta; móvil 375 px con tasa visible,
menú que cierra por overlay, Escape y botón, sin overflow ni errores de consola.
El enlace del comprobante solo se renderiza si es `http(s)` (evita `javascript:`).
Versión visible **1.16.1**; `index.html` referencia los assets con `?v=1.16.1`.

## 5.27 Asistente con casco y Kardex sin desbordamiento (03/12/2026)

**1. El aviso chocaba con el asistente.** `#toast-root` estaba abajo a la derecha
y el chatbot tiene `z-index: 99999`, así que el aviso quedaba tapado. Se movieron
los avisos a **arriba a la derecha** (`top: 92px`, responsive 86/82). Verificado:
sin solapamiento con el lanzador.

**2. Nuevo lanzador del asistente.**
- Botón **circular de 62 px**, solo **icono de casco** (SVG), sin el texto
  "Asistente ENVIA / Consultas del ERP"; conserva el punto de estado y añade un
  pulso suave (`chatPulse`).
- El encabezado de la ventana muestra un **motorizado uniformado de pie** (SVG
  con el uniforme navy/naranja), en lugar del avatar "E".
- Se actualizaron `index.html` y el `widgetMarkup()` de `chatbotService.js`.

**3. Kardex más compacto.** Se eliminan las columnas **Tercero**, **Origen** y
**Tasa BCV** y el **Saldo anterior**; el origen pasa como línea secundaria del
método y el resto queda en el modal de detalle. Quedan 9 columnas:
Fecha · Referencia/Documento · Concepto/Descripción (con observaciones) ·
Método/Origen · Entrada · Salida · Saldo · Estado · acciones.
Con `table-layout: fixed` y anchos por columna **no hay scroll horizontal** a
1440 ni a 1280 px (antes desbordaba 38 px); en ≤900 px se permite scroll interno
con `min-width: 720px` para no aplastar las cifras.

**Validación:** lanzador 62×62 sin etiqueta; toast en `top: 92px` y sin solape;
mascota visible al abrir; Kardex de 9 columnas sin overflow en 1440 (1092/1096) y
1280 (911/912); sin excepciones ni errores de consola. Versión **1.17.0** y
assets con `?v=1.17.0`.

## 5.28 Icono de moto, mascota estilo login y Kardex legible (03/12/2026)

**1. Encabezados del Kardex.** “Referencia / Documento” se solapaba con
“Concepto / Descripción” porque `.data-table thead th` (0,1,2) imponía
`white-space: nowrap` sobre `.treasury-kardex th` (0,1,1). Se subió la
especificidad a `.treasury-kardex thead th` con `white-space: normal` y
`overflow-wrap: anywhere`. Verificado: 0 encabezados con desbordamiento.

**2. Fecha duplicada.** La línea “Valor …” solo se muestra si
`fecha_valor !== fecha_operacion`.

**3. Asistente.**
- Lanzador: **icono de moto de reparto** (SVG) en lugar del casco, manteniendo
  el círculo de 62 px y el punto de estado.
- Mascota del encabezado rediseñada para parecerse al **personaje del login**:
  casco navy con franja naranja y visor azul (gradiente), armadura con placas,
  hombreras, guantes, botas y mochila de reparto con detalles naranja/azul.

**4. Datos de prueba.** `loadDemoData()` genera **4 movimientos por mes** (2
entradas y 2 salidas) con conceptos distintos: cobro app, gasto operativo,
comisión bancaria y cobro de comisión en efectivo. En el mes en curso usa los
últimos 4 días hasta hoy (3 movimientos si el día es 3), siempre en orden
cronológico ascendente.

**5. Tasa BCV.** Se eliminó la línea “1.000 Bs = $…” del popover; queda solo
“1 USD = Bs …”, la fecha y la fuente.

**Validación:** demo 10→4, 11→4 y 12→3 movimientos con 2/2/1 entradas y
conceptos variados; encabezados sin solape; fecha única; icono con 2 ruedas y
caja; mascota 46×62 con 2 gradientes; sin excepciones. Versión **1.18.0** y
assets `?v=1.18.0`.

## 5.29 Icono del asistente con la “V” del logotipo (03/12/2026)

- Se tomó la **“V” del logotipo** desde
  `imagen/WhatsApp Image 2026-11-03 at 10.49.04 PM.jpeg` (918×432).
- Se generó un recorte derivado **`imagen/asistente-v.png`** (305×305) con la V,
  la flecha naranja y el pin; se borró con el color de fondo (`#122134`) la letra
  siguiente para que no aparezca ningún residuo.
- El lanzador usa `background-image: url(../imagen/asistente-v.png)` al 92 %,
  centrado, con **máscara radial** (`mask-image`) para que el borde se difumine
  sobre el círculo del botón. Se mantiene el punto de estado y el pulso.
- Se reemplazó el SVG de la moto en `index.html` y en `widgetMarkup()`.
- Verificado con captura a 5× del lanzador: V + flecha + pin legibles, sin
  letras vecinas. Versión **1.18.1**; assets `?v=1.18.1`.

---

## 6. Próximas tareas pendientes (opcionales)

1. **Integración WhatsApp** para notificaciones a conductores (pendiente de conversación con equipo).
2. **Integración SENIAT real** solo si se consigue API privada/convenio institucional.
3. **API BCV real** solo si se consigue fuente oficial con autenticación.
4. **PWA** (Progressive Web App) para instalación como aplicación.
5. **Geolocalización** de conductores y rutas óptimas.
6. **Reportes PDF nativos** (actualmente se imprimen desde el navegador y se exportan a Excel).

---

## 7. Cómo continuar el día siguiente

1. Abrir `index.html` directamente en Chrome (doble clic o `file:///`).
2. Iniciar sesión con `ENVIA` / `123456789`.
3. Todos los 13 módulos están operativos (incluye Negocios Asociados, Tienda & Inventario y Tesorería y Bancos).
4. Si necesita agregar una función nueva:
   - Crear módulo en `js/modules/`.
   - Registrar ruta en `js/app.js` (objeto `MODULES`).
   - Cargar script en `index.html` antes de `app.js`.
   - Validar sintaxis: `node --check` en todos los JS.
   - Actualizar `docs/manual_usuario.md` con el modo de uso para el usuario final.
5. Para desplegar en Supabase: crear proyecto, ejecutar `sql/supabase_schema.sql`, configurar URL y anon key en Configuración.

---

## 8. Archivos de referencia rápida

- `AGENTS.md` - Guía operativa para agentes de IA
- `docs/constitution.md` - Reglas fiscales, contables y de seguridad (vinculantes)
- `docs/manual_usuario.md` - Manual de usuario final (modo de uso por módulo)
- `manual.html` - Versión gráfica interactiva del manual
- `README.md` - Quick start y credenciales
- `sql/supabase_schema.sql` - Esquema SQL completo
- `supabase/migrations/20261202000000_treasury_module.sql` - Módulo de Tesorería (tablas, RPCs, RLS y seeds)
