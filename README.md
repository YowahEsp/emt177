# emt177

Panel de tiempos de la línea 177 de la EMT de Madrid, pensado para consultarlo
desde el móvil.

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

## Estructura

    functions/api/estado.js   login, consulta a la API de EMT y normalización
    publico/index.html        el panel: una sola página, sin dependencias
    resolver_emt.py           utilidad suelta: lista el itinerario oficial de
                              cualquier línea con sus IDs de parada

Toda la lógica vive en la Pages Function, que responde en `/api/estado` del mismo
dominio del panel. No hay Worker aparte, así que no hace falta wrangler: se
despliega con un `git push`.

`functions/` va en la raíz del repositorio, **no** dentro de `publico/`: Cloudflare
Pages la busca ahí.

## Configuración en Cloudflare Pages

1. Crear un proyecto de Pages conectado a este repositorio.
   - Build command: *(vacío)*
   - Build output directory: `publico`
2. **Settings → Environment variables**, como secretos (en Production y Preview):
   - `EMT_EMAIL`
   - `EMT_PASSWORD`
3. **Settings → Functions → KV namespace bindings**:
   - Variable name `KV` → un namespace nuevo, por ejemplo `emt177-tokens`

El KV solo cachea el token de EMT. Sin él la app funciona igual, pero hace un login
en cada petición.

## Comprobación

    curl -s https://<tu-proyecto>.pages.dev/api/estado

Debe devolver un JSON con `ida.sale`, `ida.llega` y `vuelta`.

## Fuente de datos

EMT Madrid MobilityLabs.
