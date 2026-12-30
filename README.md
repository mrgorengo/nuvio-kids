# Nuvio Kids

Add-on no oficial para Nuvio. No incluye videos ni fuentes de video, y no está afiliado a Nuvio.

El add-on recomienda solo programación familiar, según la clasificación oficial de Estados Unidos. Tú escoges el límite, y puedes aprobar o bloquear cualquier título a mano. Lo que no cumple no aparece en este add-on ni se reproduce desde él.

| Límite | Películas | Series |
|---|---|---|
| Niños | G | TV-Y, TV-Y7, TV-G |
| Familia | hasta PG | hasta TV-PG |
| Hasta PG-13 (así viene) | hasta PG-13 | hasta TV-PG |

Las de terror y las que no tienen clasificación nunca salen solas. **PG-13 es para 13 años o más.** Si en la casa hay niños más pequeños, escoge "Familia" o "Niños".

## Parte 1. Instalarlo en tu propia cuenta (plan gratis)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mrgorengo/nuvio-kids)

1. Saca una clave gratis en https://www.themoviedb.org: crea una cuenta y busca **API** en los ajustes. Es la clave corta, "API Key".
2. Dale al botón de arriba y entra con tus cuentas de Cloudflare y GitHub. Las dos son gratis.
3. En `ADMIN_PASSWORD`, inventa una contraseña de 12 caracteres o más que los niños no conozcan. En `TMDB_KEY`, pega la clave.
4. Termina la instalación y abre la dirección que acaba en `workers.dev`.

**Cada familia instala el suyo.** No compartas tu Enlace para Nuvio: usa tus fuentes de video y tu cuenta.

## Parte 2. Ajustar lo que sale

1. Abre la dirección de tu Worker, la que termina en `workers.dev`. Hazlo en tu teléfono, no en el aparato de los niños.
2. Entra con tu contraseña.
3. En **Recomendaciones automáticas**, escoge el límite.
4. Si algo no te gusta, búscalo y dale a **Bloquear**. Si falta algo, dale a **Aprobar**. Lo que apruebas sale siempre, tenga la clasificación que tenga.
5. En **Fuentes de video**, pega el enlace del add-on con el que ya ves videos. Sin una fuente se ven los títulos, pero no se reproducen.
6. Copia el **Enlace para Nuvio**.

Aprobar una serie aprueba todos sus episodios. Los cambios pueden tardar alrededor de un minuto. Si cambias el límite, quita el add-on de Nuvio y vuelve a ponerlo para que se actualicen las filas.

## Parte 3. Preparar los perfiles de Nuvio

**Esto es lo que cierra la puerta. El perfil 1 tiene que ser el de los niños.** Nuvio siempre hereda los add-ons del perfil 1. Si ahí solo está este add-on, "Use Primary Addons" y los perfiles que hereden solo dan contenido permitido.

1. Crea un perfil nuevo para ti, con **Use Primary Addons** apagado.
2. Pasa ahí tus add-ons y **ponle PIN**. Haz lo mismo con cada perfil de adulto.
3. En el **perfil 1**, quita todos los add-ons y plugins, y desconecta cualquier otra fuente de video, como un servidor propio o la nube.
4. Pega en el perfil 1 el **Enlace para Nuvio**. Cámbiale el nombre a "Niños".
5. No le pongas PIN al perfil 1.

Tu historial actual se queda en el perfil 1. Anota antes lo que quieras conservar.

## Parte 4. Probarlo antes de dárselo

- Busca una película de adultos en el perfil 1. No debe reproducirse.
- Crea un perfil de prueba con "Use Primary Addons" encendido. Solo debe tener lo permitido. Bórralo después.
- Intenta entrar a tu perfil. Debe pedir el PIN.

## Lo que este add-on no puede impedir

- **Acertar siempre.** La clasificación la pone TMDB y puede tener errores. En las series es una sola para todos los episodios. Mira las filas tú primero.
- **Añadir otro add-on a mano.** Si un niño consigue un enlace y lo pega en Nuvio, ese otro add-on funciona. Solo Nuvio puede bloquear esa pantalla.
- **Ver información de otros títulos.** Un perfil nuevo sin heredar puede traer el catálogo general de Nuvio, con carteles y descripciones, pero sin fuentes de video.
- **Borrar perfiles.** Nuvio puede dejar que se borre un perfil de adulto.
- **Salir de Nuvio.** YouTube, el navegador y las demás apps se controlan desde el aparato.

Para cubrir eso, usa los controles del aparato: el perfil de niños de Google TV con **Kids lock**, si Nuvio aparece ahí, o Google Family Link en teléfonos y tabletas Android. Bloquea también la instalación de apps.

## Si algo falla

- **"Falta conectar el KV"**: revisa que el binding se llame exactamente `LISTA`.
- **"Falta ADMIN_PASSWORD"**: el secreto no está, o tiene menos de 12 caracteres.
- **No salen recomendaciones**: revisa que `TMDB_KEY` esté bien escrita y quita y vuelve a poner el add-on.
- **"Demasiados intentos"**: espera 15 minutos.
- **Olvidaste la contraseña**: cambia el secreto `ADMIN_PASSWORD` en Cloudflare. Tu lista no se borra.
- **Alguien vio el enlace**: usa **Crear enlace nuevo** y cámbialo en Nuvio.

### Instalarlo a mano, si el botón falla

1. Crea una cuenta en https://dash.cloudflare.com
2. Entra en **Storage & Databases > KV**, elige **Create a namespace** y ponle `nuvio-kids`.
3. Entra en **Workers & Pages**, crea un Worker nuevo, ponle `nuvio-kids` y dale a **Deploy**.
4. Elige **Edit code**, borra todo lo que hay, pega el contenido completo de `worker.js` y dale a **Deploy**.
5. En la página del Worker, busca **Bindings** y añade un **KV namespace**:
   - Variable name: `LISTA`
   - KV namespace: `nuvio-kids`
6. En **Settings**, en variables y secretos, añade un **Secret**:
   - Nombre: `ADMIN_PASSWORD`
   - Valor: una contraseña de 12 caracteres o más que los niños no conozcan. No uses una de otra cuenta.
7. Saca una clave gratis en https://www.themoviedb.org: crea una cuenta y busca **API** en los ajustes. Añade otro **Secret**:
   - Nombre: `TMDB_KEY`
   - Valor: la clave corta, "API Key", no el token largo.
8. Vuelve a darle a **Deploy** si te lo pide.

Los nombres de los botones pueden cambiar un poco en Cloudflare.


## Créditos

Este producto usa la API de TMDB, pero no está avalado ni certificado por TMDB. Los datos de los títulos también vienen de Cinemeta.
