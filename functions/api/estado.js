/**
 * Panel de la linea 177 (EMT Madrid).
 *
 * Toda la logica vive en esta Pages Function, que responde en /api/estado
 * del propio dominio del panel. No hay Worker aparte: un solo proyecto,
 * un solo despliegue, y el navegador nunca habla con un tercer dominio.
 *
 * Respuesta:
 *   { ts, ida: { sale: {...}, llega: {...} }, vuelta: {...} }
 *
 * Configuracion en el panel de Cloudflare Pages:
 *   Variables de entorno:  EMT_EMAIL, EMT_PASSWORD   (como secretos)
 *   KV namespace binding:  KV                        (opcional pero
 *                          recomendado: cachea el token entre peticiones)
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

// estimateArrive por encima de esto no es un tiempo, es un centinela.
const CENTINELA = 3600;
// Por encima de este horizonte el panel dice "+20 min" en vez de una cifra.
const HORIZONTE = 20 * 60;

export async function onRequest({ request, env }) {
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

async function estadoParada(token, parada, rol) {
  const url = `${BASE}/v3/transport/busemtmad/stops/${parada}/arrives/${LINEA}/`;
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

  if (!r.ok) return { rol, parada, estado: "error_api", buses: [] };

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
    .filter((b) => b.linea === LINEA || b.linea === "")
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
    estado: unicos.length ? "ok" : lejanos ? "lejano" : "sin_datos",
    buses: unicos.slice(0, 2).map((b) => ({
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
