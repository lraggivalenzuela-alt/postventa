# Postventa - Promet

App web para registrar postventas con trazabilidad completa:
requerimiento (abierto a todos los subcontratistas) → cotización → aprobación/rechazo → ejecución → recepción conforme.

## Dos tipos de ingreso

| Ingreso | Qué ve | Qué puede hacer |
|---|---|---|
| **Promet (oficina técnica)** | Todo: postventas, todas las cotizaciones, historial completo | Crear requerimientos, aprobar/rechazar, recepcionar, anular. El administrador además gestiona las cuentas |
| **Subcontratista** | Todos los requerimientos abiertos a cotización (deja de verlos si se adjudican a otro) y los que se le adjudicaron. Solo sus propias cotizaciones y notas | Enviar cotización con respaldo, iniciar ejecución e informar término (si se le adjudicó) |

El rol lo define la cuenta en el servidor, no el botón que elija el usuario al entrar.
Las reglas están en la base de datos (Row Level Security), así que no se pueden saltar desde el navegador.

## Enlaces de ingreso

- Promet: https://lraggivalenzuela-alt.github.io/postventa-promet/#promet
- Subcontratistas: https://lraggivalenzuela-alt.github.io/postventa-promet/#subcontratista

## Estructura

- `index.html`, `app.js`: la app (HTML + JavaScript sin compilación).
- `config.js`: URL y clave publicable de Supabase (pública por diseño).
- `supabase/migrations/`: esquema, permisos y funciones de la base de datos (ya aplicados al proyecto `postventa`).

## Ingreso y cuentas

- Ingreso con **correo y contraseña**. No hay registro abierto: las cuentas las crea el **administrador** (`lraggi@promet.cl`) en la pestaña **Usuarios**.
- El administrador ve todas las cuentas (tipo, último ingreso, estado), crea cuentas con contraseña inicial, cambia contraseñas y desactiva o reactiva cuentas.
- Cada usuario puede cambiar su propia contraseña con el botón "Cambiar contraseña".
- Las cuentas se crean por la función `supabase/functions/admin-usuarios`, que verifica en el servidor que quien llama sea administrador.

## Correos automáticos

| Cuándo | A quién |
|---|---|
| Se crea un requerimiento | Lista de respaldo |
| Un subcontratista envía una cotización | Lista de respaldo |
| Se aprueba una cotización | El subcontratista, con copia oculta a la lista de respaldo |

- La **lista de respaldo** la mantiene el administrador en **Usuarios y correos**: agregar, pausar o quitar correos.
- Cada aviso queda registrado en la tabla `correos` (cola + registro) y se ve en "Últimos avisos". Si el envío no está configurado o falla, queda en cola y se reintenta.
- Los envía la función `supabase/functions/notificar`. Se configura con secretos en Supabase → Edge Functions → Secrets:
  - **Provisorio (Gmail):** `SMTP_USER` (la cuenta Gmail) y `SMTP_PASS` (contraseña de aplicación de Google). Opcional `REPLY_TO=lraggi@promet.cl` para que las respuestas lleguen a Promet.
  - **Definitivo (Microsoft 365, requiere TI):** app registrada en Azure con permiso de aplicación `Mail.Send` y consentimiento de administrador. Secretos `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` y `MAIL_FROM` (el buzón que envía). Si están, tienen prioridad sobre Gmail.

## Recomendado en Supabase

- Authentication → Sign In / Providers → Email: desactivar **"Allow new users to sign up"**. Así nadie puede crear cuentas por fuera de la app. Si alguien lo hiciera igual, su cuenta queda sin acceso a datos.
