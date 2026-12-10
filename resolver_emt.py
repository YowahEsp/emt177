#!/usr/bin/env python3
"""
Lista el itinerario oficial de una linea de EMT Madrid con los IDs de parada.

    python3 resolver_emt.py 177 viana robledo molina

El primer argumento es la linea. Los siguientes son textos a resaltar: toda
parada cuyo nombre los contenga se marca con <<< para localizarla de un vistazo.

Credenciales por entorno (una de las dos parejas):
    EMT_EMAIL / EMT_PASSWORD
    EMT_CLIENT_ID / EMT_PASSKEY

Solo biblioteca estandar.
"""

import json
import os
import ssl
import sys
import unicodedata
import urllib.request

BASE = "https://openapi.emtmadrid.es"
CTX = ssl.create_default_context()


def peticion(url, headers, cuerpo=None, metodo=None):
    datos = None
    cab = dict(headers)
    if cuerpo is not None:
        datos = json.dumps(cuerpo).encode("utf-8")
        cab["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=datos, headers=cab, method=metodo)
    with urllib.request.urlopen(req, timeout=25, context=CTX) as r:
        return json.loads(r.read().decode("utf-8"))


def login():
    # .strip() deliberado: un salto de linea colado en una credencial rompe
    # la cabecera HTTP y el servidor responde 405, que despista mucho.
    email = (os.environ.get("EMT_EMAIL") or "").strip()
    clave = (os.environ.get("EMT_PASSWORD") or "").strip()
    cid = (os.environ.get("EMT_CLIENT_ID") or "").strip()
    pkey = (os.environ.get("EMT_PASSKEY") or "").strip()

    if email and clave:
        headers = {"email": email, "password": clave}
    elif cid and pkey:
        headers = {"X-ClientId": cid, "passKey": pkey}
    else:
        sys.exit("Faltan credenciales. Exporta EMT_EMAIL y EMT_PASSWORD.")

    r = peticion(f"{BASE}/v1/mobilitylabs/user/login/", headers)
    # 01 = sesion nueva, 00 = sesion existente recuperada. Las dos valen.
    if str(r.get("code")) not in ("00", "01"):
        sys.exit(f"Login rechazado (code {r.get('code')}): {r.get('description')!r}")
    return r["data"][0]["accessToken"]


def sin_tildes(t):
    return "".join(
        c for c in unicodedata.normalize("NFD", t.lower())
        if unicodedata.category(c) != "Mn"
    )


def campo(d, *nombres):
    for n in nombres:
        if d.get(n) is not None:
            return d[n]
    return None


def main():
    if len(sys.argv) < 2:
        sys.exit("Uso: python3 resolver_emt.py <linea> [texto a resaltar...]")
    linea = sys.argv[1]
    marcas = [sin_tildes(a) for a in sys.argv[2:]]

    token = login()
    for sentido in (1, 2):
        url = f"{BASE}/v1/transport/busemtmad/lines/{linea}/stops/{sentido}/"
        try:
            r = peticion(url, {"accessToken": token})
        except Exception as e:
            print(f"\nSentido {sentido}: error al consultar ({e})")
            continue

        datos = (r.get("data") or [{}])[0]
        paradas = datos.get("stops") or []
        etiqueta = campo(datos, "label", "line") or linea
        print(f"\n=== Linea {etiqueta} — sentido {sentido}: {len(paradas)} paradas ===")
        for i, p in enumerate(paradas, 1):
            pid = str(campo(p, "stop", "stopId", "node") or "?")
            nom = campo(p, "name", "stopName") or "?"
            resalte = "   <<<" if any(m in sin_tildes(nom) for m in marcas) else ""
            print(f"  {i:>2}. {pid:>6}  {nom}{resalte}")


if __name__ == "__main__":
    main()
