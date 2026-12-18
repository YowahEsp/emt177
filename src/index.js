/**
 * Autobuses de Tetuan (EMT Madrid).
 *
 * Un unico Worker sirve las tres pantallas (los ficheros de ./publico) y
 * atiende sus dos APIs en ese mismo dominio. El navegador nunca habla con
 * un tercer dominio, y no hace falta wrangler en local: se despliega solo
 * con cada git push.
 *
 *   /            panel de la 177        -> /api/estado
 *   /a-tiempo    salir hacia la 177     -> /api/estado
 *   /time4ka     salir hacia 4 Caminos  -> /api/4caminos
 *
 * Respuestas:
 *   /api/estado    { ts, ida: { sale, llega }, vuelta }
 *   /api/4caminos  { ts, parada, lineas: { "124": {...}, "66": {...} } }
 *
 * El binding KV y la carpeta de assets se declaran en wrangler.jsonc.
 * Las credenciales van aparte, como secretos del Worker en el panel:
 *   EMT_EMAIL, EMT_PASSWORD
 */

const BASE = "https://openapi.emtmadrid.es";
const LINEA = "177";

// Cabecera de Marques de Viana: ultima parada del sentido 1 y primera del
// sentido 2. Consultada, la API devuelve SALIDAS hacia Plaza Castilla.
const PARADA_SALE = "3683";

// Robledo, penultima del sentido 1. De aqui sale el dato de LLEGADA a
// cabecera, que es lo que anuncia el panel de la marquesina; la cabecera
// misma no lo da.
const PARADA_LLEGA = "5807";

// Paseo de la Direccion-Molina, novena del sentido 1: la vuelta hacia
// Marques de Viana. La 177 no es simetrica (va por Aligustre y Pinos Baja,
// vuelve por Avenida de Asturias y Paseo de la Direccion), asi que esta
// parada solo existe en ese sentido.
const PARADA_VUELTA = "5804";

// --------------------------------------------------------------- time4Ka
// Plaza de la Remonta, acera del sentido Cuatro Caminos. La misma parada
// fisica sirve las dos lineas, asi que el paseo desde el CEPA es identico
// para ambas y los dos margenes son directamente comparables.
const PARADA_4C = "4147";
const LINEAS_4C = ["124", "66"];

// estimateArrive por encima de esto no es un tiempo, es un centinela.
const CENTINELA = 3600;
// Por encima de este horizonte el panel dice "+20 min" en vez de una cifra.
const HORIZONTE = 20 * 60;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/estado") return estado(request, env);
    if (url.pathname === "/api/4caminos") return cuatroCaminos(request, env);
    // Los assets se sirven antes de llegar aqui; esto es la red de
    // seguridad por si esa precedencia cambia.
    return env.ASSETS
      ? env.ASSETS.fetch(request)
      : new Response("No encontrado", { status: 404 });
  },
};

async function estado(request, env) {
  const cabeceras = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };

  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "metodo no permitido" }), {
      status: 405,
      headers: cabeceras,
    });
  }

  try {
    const token = await obtenerToken(env);
    const [sale, llega, vuelta] = await Promise.all([
      estadoParada(token, PARADA_SALE, "sale"),
      estadoParada(token, PARADA_LLEGA, "llega"),
      estadoParada(token, PARADA_VUELTA, "vuelta"),
    ]);

    return new Response(
      JSON.stringify({ ts: Date.now(), ida: { sale, llega }, vuelta }),
      { headers: cabeceras }
    );
  } catch (e) {
    return new Response(
      JSON.stringify({ ts: Date.now(), error: String(e.message || e) }),
      { status: 502, headers: cabeceras }
    );
  }
}

async function cuatroCaminos(request, env) {
  const cabeceras = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };

  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "metodo no permitido" }), {
      status: 405,
      headers: cabeceras,
    });
  }

  try {
    const token = await obtenerToken(env);

    // Una peticion por linea sobre la misma parada. Son dos cada 20 s:
    // muy lejos del cupo diario de 20.000 de la cuenta.
    const respuestas = await Promise.all(
      LINEAS_4C.map((l) => estadoParada(token, PARADA_4C, l, l))
    );

    const lineas = {};
    LINEAS_4C.forEach((l, i) => (lineas[l] = respuestas[i]));

    return new Response(
      JSON.stringify({ ts: Date.now(), parada: PARADA_4C, lineas }),
      { headers: cabeceras }
    );
  } catch (e) {
    return new Response(
      JSON.stringify({ ts: Date.now(), error: String(e.message || e) }),
      { status: 502, headers: cabeceras }
    );
  }
}

// ---------------------------------------------------------------- token

async function obtenerToken(env) {
  if (env.KV) {
    const guardado = await env.KV.get("emt_token", { type: "json" });
    if (guardado && guardado.expira > Date.now() + 30000) {
      return guardado.token;
    }
  }

  // .trim() deliberado: un salto de linea colado en un secreto rompe la
  // cabecera HTTP y la API responde 405, que despista muchisimo.
  const email = (env.EMT_EMAIL || "").trim();
  const clave = (env.EMT_PASSWORD || "").trim();
  const cid = (env.EMT_CLIENT_ID || "").trim();
  const pkey = (env.EMT_PASSKEY || "").trim();

  let headers;
  if (email && clave) headers = { email, password: clave };
  else if (cid && pkey) headers = { "X-ClientId": cid, passKey: pkey };
  else throw new Error("faltan las credenciales de EMT");

  const r = await fetch(`${BASE}/v1/mobilitylabs/user/login/`, { headers });
  const j = await r.json();

  // 01 = sesion nueva, 00 = sesion existente recuperada. Las dos valen.
  if (!["00", "01"].includes(String(j.code))) {
    throw new Error(`login rechazado (${j.code}): ${j.description || ""}`);
  }
  const token = j.data[0].accessToken;

  if (env.KV) {
    await env.KV.put(
      "emt_token",
      JSON.stringify({ token, expira: Date.now() + 800000 }),
      { expirationTtl: 900 }
    );
  }
  return token;
}

// ------------------------------------------------------------------ API

// `linea` por defecto es la 177: las tres llamadas del panel se quedan
// como estaban y time4Ka pasa la suya.
async function estadoParada(token, parada, rol, linea = LINEA) {
  const url = `${BASE}/v3/transport/busemtmad/stops/${parada}/arrives/${linea}/`;
  const r = await fetch(url, {
    method: "POST",
    headers: { accessToken: token, "Content-Type": "application/json" },
    body: JSON.stringify({
      cultureInfo: "ES",
      Text_StopRequired_YN: "Y",
      Text_EstimationsRequired_YN: "Y",
      Text_IncidencesRequired_YN: "N",
      DateTime_Referenced_Incidencies_YYYYMMDD: hoyCompacto(),
    }),
  });

  if (!r.ok) return { rol, parada, linea, estado: "error_api", buses: [] };

  const j = await r.json();
  const bloque = (j.data && j.data[0]) || {};
  const arrives = bloque.Arrive || bloque.arrives || [];

  const buses = arrives
    .map((a) => {
      const seg = a.estimateArrive ?? a.busTimeLeft;
      return {
        bus: String(a.bus ?? a.busId ?? ""),
        linea: String(a.line ?? a.lineId ?? ""),
        destino: a.destination || "",
        segundos: typeof seg === "number" ? seg : null,
        distancia: a.DistanceBus ?? a.busDistance ?? null,
      };
    })
    .filter((b) => b.linea === String(linea) || b.linea === "")
    .filter((b) => b.segundos !== null)
    .filter((b) => b.segundos < CENTINELA)
    .sort((a, b) => a.segundos - b.segundos);

  // Un mismo vehiculo puede venir duplicado en la misma respuesta.
  const vistos = new Set();
  const unicos = buses.filter((b) => {
    if (b.bus && vistos.has(b.bus)) return false;
    vistos.add(b.bus);
    return true;
  });

  const lejanos = arrives.some((a) => {
    const s = a.estimateArrive ?? a.busTimeLeft;
    return typeof s === "number" && s >= CENTINELA;
  });

  return {
    rol,
    parada,
    linea,
    estado: unicos.length ? "ok" : lejanos ? "lejano" : "sin_datos",
    // Tres: /a-tiempo puede necesitar saltar al siguiente autobus cuando
    // al primero ya no se llega andando. El panel usa solo los dos primeros.
    buses: unicos.slice(0, 3).map((b) => ({
      segundos: b.segundos,
      lejano: b.segundos > HORIZONTE,
      bus: b.bus,
      destino: b.destino,
      // 0 m en cabecera = autobus estacionado esperando su hora de salida.
      distancia: b.distancia,
    })),
  };
}

function hoyCompacto() {
  const d = new Date(
    new Date().toLocaleString("en-US", { timeZone: "Europe/Madrid" })
  );
  return (
    d.getFullYear() +
    String(d.getMonth() + 1).padStart(2, "0") +
    String(d.getDate()).padStart(2, "0")
  );
}
