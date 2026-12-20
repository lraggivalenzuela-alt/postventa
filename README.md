# Postventa Promet

App web para registrar postventas con trazabilidad completa:
requerimiento → invitación a subcontratos → cotización → aprobación/rechazo → ejecución → recepción conforme.

## Dos tipos de ingreso

| Ingreso | Qué ve | Qué puede hacer |
|---|---|---|
| **Promet (oficina técnica)** | Todo: postventas, todas las cotizaciones, historial completo | Crear requerimientos, invitar subcontratos, aprobar/rechazar, recepcionar, anular. El administrador además gestiona las cuentas |
| **Subcontratista** | Todos los requerimientos abiertos a cotización (deja de verlos si se adjudican a otro) y los que se le adjudicaron. Solo sus propias cotizaciones y notas | Enviar cotización con respaldo, iniciar ejecución e informar término (si se le adjudicó) |

El rol lo define la cuenta en el servidor, no el botón que elija el usuario al entrar.
Las reglas están en la base de datos (Row Level Security), así que no se pueden saltar desde el navegador.

## Enlaces de ingreso

- Promet: https://lraggivalenzuela-alt.github.io/postventa/#promet
- Subcontratistas: https://lraggivalenzuela-alt.github.io/postventa/#subcontratista

## Estructura

- `index.html`, `app.js`: la app (HTML + JavaScript sin compilación).
- `config.js`: URL y clave publicable de Supabase (pública por diseño).
- `supabase/migrations/`: esquema, permisos y funciones de la base de datos (ya aplicados al proyecto `postventa`).

## Ingreso y cuentas

- Ingreso con **correo y contraseña**. No hay registro abierto: las cuentas las crea el **administrador** (`lraggi@promet.cl`) en la pestaña **Usuarios**.
- El administrador ve todas las cuentas (tipo, último ingreso, estado), crea cuentas con contraseña inicial, cambia contraseñas y desactiva o reactiva cuentas.
- Cada usuario puede cambiar su propia contraseña con el botón "Cambiar contraseña".
- Las cuentas se crean por la función `supabase/functions/admin-usuarios`, que verifica en el servidor que quien llama sea administrador.

## Recomendado en Supabase

- Authentication → Sign In / Providers → Email: desactivar **"Allow new users to sign up"**. Así nadie puede crear cuentas por fuera de la app. Si alguien lo hiciera igual, su cuenta queda sin acceso a datos.
