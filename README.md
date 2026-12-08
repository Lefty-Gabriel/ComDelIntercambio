# Traction

Plataforma educativa modular. Los cursos se organizan por **modulos** con material
(videos, PDFs y foros). Cuatro roles: **admin**, **mentor**, **estudiante** y **soporte**.

## Roles y migracion

`admin` administra usuarios, roles y cursos. `mentor` accede al material y a las
inscripciones de sus cursos asignados. `estudiante` accede al material de los cursos
donde tiene una inscripcion activa. `soporte` puede autenticarse y consultar su
propio perfil (`/auth/me`) y atender tickets; no tiene acceso academico ni administra usuarios.
Los estudiantes crean tickets y conversan con el agente de soporte asignado. Los registros nuevos reciben `estudiante`;
solo un administrador puede cambiar roles.

Aplicar las migraciones en orden, incluyendo
`supabase/migrations/20261018140000_four_roles.sql`, antes de iniciar esta version
de la API. La migracion renombra los roles existentes sin recrear perfiles ni
relaciones. Coordinar la actualizacion con una ventana de mantenimiento: la API
anterior utiliza los nombres viejos. No requiere reiniciar ni borrar la base.

Los schemas `iam`, `courses` y `video` siguen expuestos para el cliente de servicio
de la API, pero se revoca el acceso directo de `anon` y `authenticated` a sus datos.
Todo cliente academico debe usar la API; Auth de Supabase permanece disponible.
Mantener la clave `service_role` exclusivamente en el servidor. La columna
`docente_id`, el campo `docenteId` y la ruta `/docente` conservan sus nombres.

Verificacion enfocada de permisos:

```bash
npm run test --workspace api -- src/modules/authorization.spec.ts src/modules/auth/auth-permissions.spec.ts
```

## Arquitectura

Monolito modular en NestJS. Cada modulo de negocio es un bounded context
desplegado como una sola unidad, listo para extraerse a microservicio si hiciera falta.

```
apps/
  api/   NestJS (backend)  ->  Postgres (Supabase) + Supabase Storage
  web/   React + Vite (frontend)
infra/   infraestructura local (Docker / Supabase)
```

- **Backend**: TypeScript + NestJS
- **Frontend**: React + Vite
- **Base de datos**: Postgres (Supabase), un schema por modulo
- **Archivos** (video/PDF): Supabase Storage (los binarios NO van en la base)
- **Clases en vivo**: agenda por curso, fecha y duracion; videoconferencia pendiente.
- **Notificaciones**: in-app

## Dashboard del estudiante

El frontend obtiene la información del alumno desde `GET /dashboard/student`.
La API filtra los cursos por matrículas activas y consulta en Supabase los módulos,
las lecciones publicadas, el progreso, las próximas clases y las novedades. El
progreso se guarda con `PATCH /dashboard/student/lessons/:lessonId`; antes de
actualizarlo, la API comprueba que el usuario esté matriculado en el curso.

Las tablas `courses.course_modules`, `courses.lessons`,
`courses.lesson_progress` y `courses.announcements` tienen RLS habilitado y no
permiten acceso directo desde los roles públicos. Toda lectura y escritura pasa
por la API del servidor.

Las lecciones pueden combinar video, contenido de texto y registros de
`courses.lesson_resources`. Los archivos se guardan en el bucket privado
`course-resources`; `GET /dashboard/student/resources/:resourceId/access`
comprueba la matrícula y genera un enlace temporal. Los enlaces externos solo
aceptan los protocolos HTTP y HTTPS.

Las notas privadas se guardan con
`PUT /dashboard/student/lessons/:lessonId/note` en
`courses.student_lesson_notes`. Las preguntas se crean con
`POST /dashboard/student/lessons/:lessonId/questions` y quedan vinculadas a la
lección y al estudiante.

## Dashboards por rol

- `GET /dashboard/admin` calcula usuarios, matrículas, sesiones, videos y
  progreso directamente desde Supabase. Solo está disponible para `admin`.
- `GET /dashboard/mentor` devuelve cursos asignados, estudiantes, progreso y
  preguntas reales. Solo incluye cursos donde el usuario es el mentor asignado.
- `PATCH /dashboard/mentor/questions/:questionId` permite responder una duda
  únicamente si pertenece a un curso asignado al mentor autenticado.

Las tablas `courses.student_lesson_notes` y `courses.lesson_questions` tienen
RLS habilitado y acceso directo revocado. La API valida rol, matrícula y
asignación de curso antes de leer o modificar información.

## Requisitos

- Node.js >= 22 (probado con 24.14.1)
- npm >= 11
- Docker (para Supabase local)
- [Supabase CLI](https://supabase.com/docs/guides/cli) (viene como devDependency)

## Puesta en marcha

```bash
# 1. Instalar dependencias (raiz, workspaces)
npm install

# 2. Copiar variables de entorno
cp .env.example .env      # completar claves de Supabase

# 3. Levantar Supabase local (Postgres + Auth + Storage en Docker)
npm run db:start          # imprime las claves: copialas al .env

# 4. Levantar api + web en modo desarrollo
npm run dev
```

- API: http://localhost:3000
- Web: http://localhost:5173

## Correos de acceso

Traction envía las invitaciones de estudiantes y mentores por Resend y, por defecto, los correos de recuperación por Supabase Auth. Configura estas variables en el `.env` de la raíz para desarrollo y en **Environment** del servicio de la API en Render para producción.

| Variable | Valor |
| --- | --- |
| `PASSWORD_RECOVERY_PROVIDER` | Opcional. `supabase` es el valor predeterminado. `resend` selecciona Resend para la recuperación cuando está configurado. |
| `RESEND_API_KEY` | Clave de Resend con permiso de envío para el dominio. Guárdala como secreto del backend. |
| `RESEND_FROM_EMAIL` | Remitente de las invitaciones, con el dominio exacto verificado en Resend. |
| `FRONTEND_URL` | `http://localhost:5174` para el portal local o `https://comunidad-front.vercel.app` en producción. La API usa esta URL para construir los enlaces de acceso. |

### Recuperación de contraseña con Gmail

1. Activa la verificación en dos pasos en el Gmail remitente y genera una contraseña de aplicación. [Contraseñas de aplicación de Google](https://support.google.com/accounts/answer/185833)
2. En **Authentication → SMTP Settings** de Supabase, habilita **Custom SMTP**. Usa `smtp.gmail.com` y puerto `587`, tu Gmail completo como **Username** y **Sender email address**, `Comunidad del Intercambio` como **Sender name** y la contraseña de aplicación en **Password**. Guarda la contraseña directamente en ese panel. [SMTP personalizado en Supabase](https://supabase.com/docs/guides/auth/auth-smtp) · [Servidor SMTP de Gmail](https://support.google.com/mail/answer/7104828)
3. En **Authentication → URL Configuration**, usa el origen público del portal como **Site URL** y añade `https://comunidad-front.vercel.app/recuperar-contrasena**` a **Redirect URLs**. Añade `http://localhost:5174/recuperar-contrasena**` si ese proyecto también se usa para desarrollo local. [URLs de redirección en Supabase](https://supabase.com/docs/guides/auth/redirect-urls)
4. Despliega el frontend actualizado. En **Authentication → Email Templates → Reset password**, usa el asunto `Restablece tu contraseña | Comunidad del Intercambio` y el HTML de [recovery.html](supabase/templates/recovery.html). El botón del correo abre el formulario del portal. Supabase verifica el token al guardar la nueva contraseña. [Plantillas de Supabase](https://supabase.com/docs/guides/auth/auth-email-templates)
5. Confirma que se aplicaron `20261117000400_security_login.sql` y `20261117000500_security_recovery_challenges.sql`. Reinicia la API local tras cambiar `.env`. En Render, despliega la API con `FRONTEND_URL` apuntando al portal de producción y deja `PASSWORD_RECOVERY_PROVIDER` vacío o en `supabase` para usar Gmail. Prueba **¿Olvidaste tu contraseña?** con una cuenta registrada que controles, abre el enlace desde Gmail y comprueba que puedes iniciar sesión con la contraseña nueva. [Variables de entorno en Render](https://render.com/docs/configure-environment-variables)

Supabase local lee la plantilla de `supabase/config.toml` y muestra los correos en su bandeja de pruebas en `http://localhost:54324`.

### Invitaciones con Resend

Añade el dominio remitente en Resend, publica los registros indicados en **Domains** y espera el estado **Verified**. Mantén desactivado el seguimiento de clics para que el enlace a `/activar-cuenta` apunte directamente al portal. [Verificar un dominio en Resend](https://resend.com/docs/add-a-domain) · [Seguimiento de enlaces](https://resend.com/docs/dashboard/domains/tracking)

## Pagos con Hotmart

1. Aplica `20261204000300_hotmart_payments.sql` a la base de datos vinculada y despliega la API y el frontend.
2. En Hotmart, crea una oferta de pago único y completa su descripción para que el webhook incluya el código de la oferta. Copia el enlace directo de la oferta de `pay.hotmart.com` con el parámetro `off`. El UCODE del producto corresponde al campo `data.product.ucode` del webhook. [Ofertas de Hotmart](https://developers.hotmart.com/docs/en/v1/product/product-offers) · [Datos del webhook](https://developers.hotmart.com/docs/es/2.0.0/webhook/purchase-webhook/)
3. En Hotmart, abre **Herramientas → Webhook**. Configura la versión **2.0.0** para el producto y añade la URL pública de la API con la ruta `/payments/hotmart/webhook`. Selecciona `PURCHASE_APPROVED`, `PURCHASE_REFUNDED`, `PURCHASE_CHARGEBACK` y `PURCHASE_CANCELED`. Guarda el Hottok de la cuenta en la variable `HOTMART_WEBHOOK_TOKEN` del servidor de la API. [Configurar el webhook en Hotmart](https://suportehotmart.zendesk.com/hc/es-es/articles/360001491352--C%C3%B3mo-configuro-la-API-de-mi-producto-usando-el-Webhook-Postback)
4. En la plataforma entra como administrador a **Cursos y programas → Editar contenido → Información del curso → Pagos con Hotmart**. Guarda el UCODE, el enlace y la duración en días. Prueba la confirmación con una cuenta de estudiante verificada en un entorno de pruebas antes de marcar **Mostrar oferta en Mis programas**.

El estudiante paga en el sitio de Hotmart con el correo de su cuenta. El acceso vence según la fecha de aprobación y la duración guardada para la compra. Los reembolsos, contracargos y cancelaciones suspenden el acceso automático cuando no queda otra compra vigente. Los cambios hechos desde **Accesos por programa** tienen prioridad.

Si una compra queda en **Últimas compras por revisar**, Administración puede consultar su referencia en Hotmart. Si el correo corresponde a una cuenta que aún no se ha activado, activa la cuenta por el flujo habitual y reenvía el evento de aprobación desde Hotmart. Si se usó otro correo o ya existe un acceso manual, verifica la compra y ajusta el acceso desde **Accesos por programa**. Para cerrar la venta, desactiva la oferta también en Hotmart.

## Scripts (raiz)

| Script            | Que hace                                   |
| ----------------- | ------------------------------------------ |
| `npm run dev`     | Levanta api y web en paralelo              |
| `npm run dev:api` | Solo el backend                            |
| `npm run dev:web` | Solo el frontend                           |
| `npm run build`   | Build de todos los workspaces              |
| `npm run test`    | Tests de todos los workspaces              |
| `npm run lint`    | Lint de todos los workspaces               |
| `npm run db:start`| Levanta Supabase local (Docker)            |
| `npm run db:stop` | Detiene Supabase local                     |

## Tickets de soporte

Aplicar las migraciones en orden hasta `20261027000200_support_operations_and_remove_livekit.sql` y actualizar la configuracion de schemas de Supabase para incluir `support`. Reiniciar el servicio local si ya estaba iniciado. No requiere borrar datos ni recrear la base.

`GET /tickets` lista los tickets propios del estudiante o la cola de soporte. `POST /tickets` recibe `subject` y `message` para crear el ticket y su primer mensaje atomicamente. Soporte reclama un ticket con `POST /tickets/:id/claim`. Solo el estudiante propietario y el agente asignado pueden consultar o enviar mensajes en `/tickets/:id/messages`. El agente asignado cierra con `POST /tickets/:id/close`: la conversacion se elimina permanentemente y el ticket no puede reabrirse. Los administradores y mentores no acceden a tickets.

El schema solo permite acceso a `service_role` desde la API, con RLS y funciones transaccionales que serializan envio y cierre. Las credenciales nunca se envian al navegador. La interfaz consulta cambios cada tres segundos y cancela las consultas al cambiar de ticket o usuario.

Las clases existentes conservan sus fechas, duracion y estado. Crear una clase requiere `courseId`, `title`, `scheduledAt` (ISO 8601) y `durationMinutes` (15?480). La ruta de ingreso y la integracion de video anterior se retiraron; no hay proveedor de videoconferencia configurado.

## Student workspace: Zoom, resume and recordings

Apply migration 20261028000100_student_resume_zoom.sql before starting the updated API. It adds nullable Zoom links and recording/class associations, course content types (course/masterclass/workshop), and a private per-student/course resume table. Existing classes and completion data are preserved.

POST /live-sessions accepts an optional HTTPS Zoom joinUrl. PATCH /live-sessions/:id/link lets admins and assigned mentors change or clear it. Existing academic access checks also protect reading the links.

GET and PUT /dashboard/student/courses/:courseId/resume read/write the authenticated student's last lesson and positionSeconds. Writes require a published lesson in that course and active enrollment. The service-role client is the only database access path.

POST /courses accepts contentType. POST /videos optionally accepts liveSessionId and verifies that it belongs to the selected course. Recordings are manually uploaded from Zoom through signed Storage URLs and finalized using the existing video API; no LiveKit or Zoom account integration is used.

## Mentor enrollment and real notifications

Mentors can enroll registered student accounts in their assigned courses using POST /courses/:courseId/enrollments or POST /courses/:courseId/enrollments/by-email. Assignment is checked before student lookup, target accounts must have the student role, and an existing enrollment is activated rather than duplicated. Role changes and teaching assignments remain administrator operations. The mentor dashboard includes the actual published course outline. Administrator course creation accepts an optional docenteId and persists the assignment with the course.

Apply migration 20261028000200_notifications.sql for the notification feed and private read records. GET /notifications is scoped to the authenticated profile and its active enrollments or teaching assignments. PATCH /notifications/read only marks visible items for that user. POST /notifications publishes notices/events: administrators can target a course or the academic community; mentors can publish directly to their own courses. The feed includes classes, published lessons/resources and ready videos without sending emails. Published mentor profile data is available to administrators and their enrolled students; private contact fields are not added to the student response.

## Comunidad y mensajes con datos reales

`/forums/threads` permite leer/publicar debates y responder; `PUT /forums/threads/:id/like` recibe un estado `liked` explícito para reintentos idempotentes. Solo participan estudiante, mentor y administrador. Los autores y roles provienen de `iam.profiles`.

`/mentor-chat/conversations` devuelve únicamente las asignaciones personales actuales. Lectura: `GET /mentor-chat/:studentId/messages?mentorId=UUID`. Envío: `POST /mentor-chat/:studentId/messages` con `{body, mentorId}`. La expectativa de mentor se compara dentro de la transacción con la asignación bloqueada; no concede permisos. Solo el estudiante y su mentor actual pueden leer/enviar. Administradores y soporte están excluidos incluso con el bypass administrativo del guard. El historial se separa por pareja estudiante/mentor. No se insertan datos de ejemplo.

Para una base local heredada, usar el proyecto existente `comunidad-del-intercambio`. Revisar/aplicar solo `20261111000000_legacy_communication_prerequisites.sql`, confirmar esa transacción y luego `20261111000100_real_communications.sql`. La primera alinea etiquetas de rol, agrega campos de perfil faltantes y la tabla vacía de asignaciones sin recrear usuarios. La segunda agrega tablas/RPC de comunicación con RLS y acceso exclusivo del servicio. Las migraciones históricas de soporte/live/video pendientes requieren revisión independiente: no ejecutar un reset ni reproducirlas en bloque sobre datos existentes. Los módulos académicos anteriores pueden informar incompatibilidades de esquema separadas; autenticación y comunicaciones no fabrican contenido para ocultarlas.
