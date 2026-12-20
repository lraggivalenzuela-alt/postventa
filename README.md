# Postventa Promet

App web para registrar postventas con trazabilidad completa:
requerimiento → invitación a subcontratos → cotización → aprobación/rechazo → ejecución → recepción conforme.

## Dos tipos de ingreso

| Ingreso | Qué ve | Qué puede hacer |
|---|---|---|
| **Promet (oficina técnica)** | Todo: postventas, todas las cotizaciones, historial completo | Crear requerimientos, invitar subcontratos, aprobar/rechazar, recepcionar, autorizar usuarios, anular |
| **Subcontratista** | Solo postventas a las que fue invitado (y deja de verlas si se adjudican a otro). Solo sus propias cotizaciones y notas | Enviar cotización con respaldo, iniciar ejecución e informar término (si se le adjudicó) |

El rol lo define el servidor según el correo autorizado, no el botón que elija el usuario al entrar.
Las reglas están en la base de datos (Row Level Security), así que no se pueden saltar desde el navegador.

## Enlaces de ingreso

- Promet: https://lraggivalenzuela-alt.github.io/postventa/#promet
- Subcontratistas: https://lraggivalenzuela-alt.github.io/postventa/#subcontratista

## Estructura

- `index.html`, `app.js`: la app (HTML + JavaScript sin compilación).
- `config.js`: URL y clave publicable de Supabase (pública por diseño).
- `supabase/migrations/`: esquema, permisos y funciones de la base de datos (ya aplicados al proyecto `postventa`).

## Puesta en marcha (una sola vez)

1. **Publicar en GitHub Pages**: Settings → Pages → Deploy from branch → `main` / root.
2. **Supabase → Authentication → URL Configuration**:
   - Site URL: la dirección de GitHub Pages (ej. `https://usuario.github.io/postventa/`).
   - Redirect URLs: agregar la misma dirección.
3. **Supabase → Authentication → Emails → SMTP Settings**: configurar un SMTP propio (Office 365 de la empresa, Resend, etc.).
   Sin esto, Supabase solo envía correos a miembros del equipo de Supabase y con un límite muy bajo por hora, así que los subcontratos no recibirían el enlace.
4. (Opcional) **Authentication → Email Templates → Magic Link**: agregar `{{ .Token }}` al texto para que el correo incluya un código de 6 dígitos. Sirve cuando el enlace se abre en otro navegador (por ejemplo desde la app de Outlook en el celular).
5. Entra tú primero: **el primer usuario que ingresa queda como oficina técnica**. Luego autoriza al resto en la pestaña Usuarios.
