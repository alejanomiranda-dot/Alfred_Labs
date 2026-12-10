# Entrar con Google y «Mis diseños» en Google Drive

Con la cuenta abierta, Alfred copia cada diseño en el Google Drive de esa persona, en la carpeta oculta de la app. Solo Alfred ve esa carpeta: no aparece entre los archivos de Drive y Alfred no puede leer nada más del Drive. No hay servidor ni base de datos propios, así que no tiene costo.

Se configura una sola vez. Lo único que necesita Alfred es el **ID de cliente**; el «secreto» de Google no se usa.

## 1. Crear el acceso en Google Cloud

1. Entrá a [console.cloud.google.com](https://console.cloud.google.com) con tu cuenta de Google y creá un proyecto llamado **Alfred Labs**.
2. **APIs y servicios → Biblioteca**: buscá **Google Drive API** y tocá **Habilitar**.
3. **Google Auth Platform → Descripción general → Comenzar**:
   - Nombre de la app: **Alfred Labs**. Correo de asistencia: el tuyo.
   - Público: **Externo**.
   - Datos de contacto: tu correo. Aceptá la política y creá.
4. **Acceso a los datos → Agregar o quitar permisos**. Marcá estos cuatro y guardá:
   - `.../auth/drive.appdata` (ver, crear y borrar sus propios datos de configuración en tu Google Drive)
   - `openid`, `.../auth/userinfo.email` y `.../auth/userinfo.profile`
5. **Público → Usuarios de prueba**: agregá tu correo. Mientras la app esté «en prueba», solo entran las cuentas de esa lista (hasta 100).
   Para abrirla a cualquiera: en **Desarrollo de la marca** completá la página principal (`https://alfredlabs.vercel.app`), la política de privacidad (`https://alfredlabs.vercel.app/privacidad.html`) y el dominio autorizado; después **Público → Publicar app**. Los permisos son «no sensibles», así que Google no pide revisión mientras no se suba un logo.
6. **Clientes → Crear cliente**:
   - Tipo: **Aplicación web**. Nombre: **Alfred web**.
   - **Orígenes autorizados de JavaScript**: `https://alfredlabs.vercel.app` y `http://127.0.0.1:5173`
   - No hace falta poner URI de redireccionamiento.
7. Copiá el **ID de cliente**. Termina en `.apps.googleusercontent.com`.

## 2. Activarlo en Alfred

- **En Vercel**: variable `VITE_GOOGLE_CLIENT_ID` con ese valor, en Production y Preview, y volver a publicar. El ID de cliente es público: se puede compartir sin riesgo.
- **En esta computadora**: la misma línea en `.env.local` (`VITE_GOOGLE_CLIENT_ID=...`) y reiniciar el taller.

Sin esa variable, el botón «Entrar» no aparece y Alfred guarda solo en el navegador.

**La IA depende de esta cuenta.** En producción el asistente, las imágenes y el generador avanzado piden entrar con Google, y el servidor lee el mismo ID de cliente (`VITE_GOOGLE_CLIENT_ID`, o `GOOGLE_CLIENT_ID`). Si falta en Vercel, la IA responde que el acceso no está configurado. Mientras la app de Google esté «en prueba», solo las cuentas de la lista de usuarios de prueba pueden entrar y, por lo tanto, usar la IA. Para abrirla a cualquiera, publicala (paso 5); para limitarla igual a algunas cuentas, usá `AI_ALLOWED_EMAILS` en Vercel.

## Cómo se comporta

- La primera vez que entrás, los diseños que ya tenías en ese navegador se suben a tu Drive.
- En otra computadora, al entrar, «Mis diseños» muestra los mismos diseños con su miniatura. Cada uno se descarga completo al abrirlo.
- Lo que guardás o borrás en una computadora se refleja en las otras.
- El permiso de Google dura una hora. Al abrir «Mis diseños» se renueva solo; a veces aparece por un instante la ventana de Google. Mientras tanto, lo que guardás queda en el navegador y sube en la próxima sincronización.
- Cerrar la sesión (tocando tu nombre arriba) saca los diseños de ese navegador; siguen en tu Drive.
- Google solo acepta los orígenes escritos en el paso 6: las vistas previas de Vercel con otra dirección no pueden entrar con Google.
- Para quitarle el permiso a Alfred: [myaccount.google.com/connections](https://myaccount.google.com/connections). Los datos de la carpeta oculta se borran desde Drive → Configuración → Administrar apps → Alfred Labs → Borrar datos ocultos de la app.
