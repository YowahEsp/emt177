# emt177 — la tartana 177

Panel de tiempos de la línea 177 de la EMT de Madrid, pensado para consultarlo
desde el móvil.

El color del panel viene del cielo de la portada de *Serenity Falls*, de C. J.
Tudor, muestreado directamente de la imagen. La cabecera va en Poppins Thin,
recortada a los caracteres que usa e incrustada en el propio HTML: la página no
pide nada a ningún servidor externo, ni fuentes ni scripts.

Hermano de [emt44](https://github.com/yowahesp/emt44), pero **independiente**: su
propio repositorio, su propio proyecto de Cloudflare y sus propias credenciales.
Tocar uno no afecta al otro.

## Qué muestra

**Ida** — cabecera de Marqués de Viana (parada `3683`), hacia Plaza Castilla.

- *Llega*: el próximo autobús que entra en cabecera. Ese dato se toma de la parada
  anterior, Robledo (`5807`), porque la cabecera no lo da: consultada, solo devuelve
  salidas.
- *Sale*: la próxima salida hacia Plaza Castilla.

**Vuelta** — Paseo de la Dirección-Molina (parada `5804`), hacia Marqués de Viana.

La 177 no es simétrica: va por Aligustre y Pinos Baja, y vuelve por Avenida de
Asturias y Paseo de la Dirección. Por eso Molina solo existe en el sentido de vuelta.

Horario de la línea: de 6:00 a 23:05.

## a tiempo

En `/a-tiempo` vive una segunda pantalla, pensada para la salida del CEPA Tetuán:
dice cuántos minutos quedan para salir andando y seguir cogiendo la tartana, y
debajo, a qué hora llega la siguiente por si no se sale a tiempo.

Usa el mismo dato que la mitad de *Vuelta* del panel: la parada 5804. El trayecto
a pie está fijado en 8 minutos, en la constante `MINUTOS_ANDANDO`. Si no se llega
al próximo autobús, la cifra se calcula sobre el siguiente, para que el número
siempre sirva para decidir. Se actualiza cada 20 segundos.

## Estructura

    wrangler.jsonc            configuración del Worker: assets y binding de KV
    src/index.js              login, consulta a la API de EMT y normalización
    publico/index.html        el panel: una sola página, sin dependencias
    publico/a-tiempo.html     la pantalla de salida, en /a-tiempo
    resolver_emt.py           utilidad suelta: lista el itinerario oficial de
                              cualquier línea con sus IDs de parada

Un único Worker sirve el panel (los ficheros de `publico/`) y atiende `/api/estado`
en ese mismo dominio. Las peticiones que coinciden con un fichero estático se
sirven antes de llegar al código; el resto pasa por `src/index.js`.

No hace falta wrangler instalado: Cloudflare compila y despliega con cada `git push`.

## Configuración en Cloudflare

Lo que va en el repositorio (`wrangler.jsonc`) ya está puesto: la carpeta de assets
y el binding `KV` al almacén `emt177-tokens`.

Lo único que hay que añadir a mano, una vez, son las credenciales, porque los
secretos nunca se guardan en el repositorio. En el Worker, **Settings → Variables
and Secrets**, de tipo *Secret*:

- `EMT_EMAIL`
- `EMT_PASSWORD`

Después hay que volver a desplegar: un despliegue que ya existe no recoge las
variables nuevas.

El KV solo cachea el token de EMT. Sin él la app funcionaría igual, pero haría un
login en cada petición.

## Comprobación

    curl -s https://emt177.esperance.workers.dev/api/estado

Debe devolver un JSON con `ida.sale`, `ida.llega` y `vuelta`.

## Fuente de datos

EMT Madrid MobilityLabs.
