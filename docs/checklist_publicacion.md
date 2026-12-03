# Checklist de cierre · ENVIA ERP

> **Uso obligatorio.** Se ejecuta al terminar **cualquier** implementación o
> modificación, sin que el usuario tenga que pedirlo. Si un punto no aplica, se
> marca igualmente como «no aplica» indicando el motivo.

## 0. Antes de empezar
- [ ] Leer `AGENTS.md` y `docs/constitution.md` si se toca contabilidad, fiscalidad o seguridad.
- [ ] Revisar el estado del repo: `git status`, `git log --oneline -5`.

## 1. Código
- [ ] Cambios pequeños y coherentes con los patrones existentes.
- [ ] `node --check` en **cada** archivo JS modificado.
- [ ] Sin `alert`, `prompt`, `document.write`, `eval` ni `innerHTML` sin escapar.
- [ ] La app sigue abriendo con `file://` y sin Supabase.

## 2. Validación funcional
- [ ] Chrome local: login, módulos afectados, alta/edición, exportación e impresión.
- [ ] Sin excepciones ni errores de consola.
- [ ] Prueba del flujo real del usuario (no solo de la API interna).
- [ ] Recarga y verificación de persistencia (`localStorage`).

## 3. Supabase
- [ ] ¿Cambió el esquema? Actualizar `sql/supabase_schema.sql` y/o
      `supabase/migrations/…` con marca de tiempo.
- [ ] Aplicar la migración al proyecto remoto (`supabase db query --remote …`).
- [ ] ¿Cambiaron datos/semillas? Ejecutar el `INSERT/UPDATE/DELETE` remoto y verificar conteos.
- [ ] Revisar RLS, grants y RPC afectados.
- [ ] Verificar integridad (partida doble, totales, FKs) tras el cambio.

## 4. Vercel
- [ ] Variables de entorno: crear/actualizar (`vercel env add … production`) si aplica.
- [ ] Redesplegar si se tocaron variables de entorno o `api/`.
- [ ] Verificar la **URL de producción** (`https://envia-erp.vercel.app`).
- [ ] Comprobar endpoints `/api/*` si se tocaron.
- [ ] Recordar: **no añadir `package.json`** (rompe el build estático).

## 5. GitHub
- [ ] `git add` de solo los archivos intencionales (no arrastrar temporales).
- [ ] Commit con mensaje descriptivo (tipo(ámbito): resumen).
- [ ] `git push origin main` y confirmar que `HEAD` = `origin/main`.
- [ ] Verificar que el despliegue de Vercel quedó en verde.

## 6. Documentación (todas las que apliquen)
- [ ] `MEMORY.md`: nueva sección con fecha, causa, cambios y validación.
- [ ] `README.md`: comportamiento visible para el usuario/desarrollador.
- [ ] `docs/manual_usuario.md`: pasos de uso si cambia la UI.
- [ ] `manual.html`: misma información que el manual en Markdown.
- [ ] `AGENTS.md` / `docs/constitution.md`: solo si cambian reglas o arquitectura.
- [ ] `sql/supabase_schema.sql`: comentarios y versión del esquema.
- [ ] Versión visible de la app (Configuración → Estado) si el cambio es relevante.

## 7. Seguridad
- [ ] Ningún secreto en el repo (`git grep` del valor).
- [ ] Tokens/API keys usados en pruebas: borrar archivos temporales y recomendar rotación.
- [ ] La API Key de Gemini vive en Vercel (`GEMINI_API_KEY`), nunca en `js/`.
- [ ] La `service_role` de Supabase nunca en el frontend.

## 8. Limpieza
- [ ] Detener servidores/procesos de prueba (node, Chrome headless).
- [ ] Borrar perfiles temporales de Chrome y archivos de token.
- [ ] `git status` limpio salvo archivos preexistentes conocidos.

## 9. Informe final al usuario
- [ ] Qué se hizo, archivo por archivo si es relevante.
- [ ] Qué se validó y con qué resultado.
- [ ] Qué falta de su lado (secretos, migraciones, acciones manuales).
- [ ] Riesgos o pendientes.

---

## Dónde tocar según el tipo de cambio

| Tipo de cambio | Supabase | Vercel | Manual | README | MEMORY |
|---|---|---|---|---|---|
| Solo UI / texto | — | deploy | sí | si visible | sí |
| Lógica de negocio | — | deploy | sí | sí | sí |
| Nueva tabla/columna | migración + esquema | — | sí | sí | sí |
| Limpieza/corrección de datos | DELETE/UPDATE remoto | — | — | — | sí |
| API / proxy / env var | — | env + redeploy | sí | sí | sí |
| Regla fiscal/contable | si aplica | deploy | sí | sí | sí + constitución |

## Comandos de referencia

```bash
# Sintaxis de todos los JS modificados
for f in js/services/*.js js/modules/*.js; do node --check "$f" || echo "FALLA $f"; done

# Estado y publicación
git status --short
git add <archivos>
git commit -m "tipo(ámbito): resumen"
git push origin main

# Vercel
npx vercel env add GEMINI_API_KEY production --sensitive
npx vercel redeploy <deployment-url>

# Supabase (requiere SUPABASE_ACCESS_TOKEN)
npx supabase db query --remote=vnxmztvkrskppznaaenq -f migracion.sql --yes
```
