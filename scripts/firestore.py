#!/usr/bin/env python3
"""Leitura e gravação no Firestore pela API REST, para a tarefa PERGUNTAR (copiado do Provas Inteligentes).

Usa a conta de serviço das variáveis de ambiente FIREBASE_PROJECT_ID e
FIREBASE_SA_KEY (JSON da chave em base64). Só precisa de Python 3 e openssl.
Configuração: seção 5 do docs/app.md.

Uso:
  python3 scripts/firestore.py get <caminho>
  python3 scripts/firestore.py set <caminho> [arquivo.json | -]
  python3 scripts/firestore.py update <caminho> [arquivo.json | -]
  python3 scripts/firestore.py delete <caminho>
  python3 scripts/firestore.py list <colecao>
  python3 scripts/firestore.py query <colecao> [campo=valor ...] [--limite N]

Exemplos:
  python3 scripts/firestore.py get viagens/japao-2027
  python3 scripts/firestore.py list viagens/japao-2027/pendencias

Os documentos entram e saem como JSON comum (formato em docs/firestore.md):
  - Texto no formato data-hora ISO 8601 com fuso (2026-12-07T05:47:00-03:00)
    é gravado como timestamp e lido de volta no fuso de São Paulo.
    Uma data sozinha (2027-03-11) continua texto.
  - set substitui o documento inteiro (e cria, se não existir).
  - update grava só os campos enviados, e o documento precisa existir.
  - query só funciona em coleções da raiz (para as perguntas, use scripts/pergunta.py).
  - get de um documento que não existe sai com código 2.
"""

import base64
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ESCOPO = "https://www.googleapis.com/auth/datastore"
TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://firestore.googleapis.com/v1"

DATA_HORA = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$"
)
CAMPO_SIMPLES = re.compile(r"^[A-Za-z_][A-Za-z_0-9]*$")

try:
    from zoneinfo import ZoneInfo

    FUSO = ZoneInfo("America/Sao_Paulo")
except Exception:
    FUSO = timezone(timedelta(hours=-3))


class NaoExiste(Exception):
    pass


def erro(msg):
    print(f"erro: {msg}", file=sys.stderr)
    sys.exit(1)


# ---------- Autenticação ----------

def _b64url(dados):
    return base64.urlsafe_b64encode(dados).rstrip(b"=").decode()


def _assinar_rs256(chave_pem, dados):
    # A chave vai para o openssl por um pipe, sem passar pelo disco.
    leitura, escrita = os.pipe()
    try:
        os.write(escrita, chave_pem.encode())
        os.close(escrita)
        escrita = None
        r = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", f"/dev/fd/{leitura}"],
            input=dados, capture_output=True, pass_fds=(leitura,),
        )
    finally:
        os.close(leitura)
        if escrita is not None:
            os.close(escrita)
    if r.returncode != 0:
        erro("openssl não conseguiu assinar o token: " + r.stderr.decode(errors="replace"))
    return r.stdout


def obter_token():
    bruto = os.environ.get("FIREBASE_SA_KEY")
    if not bruto:
        erro("FIREBASE_SA_KEY não está definida no ambiente (seção 5 do docs/app.md)")
    try:
        chave = json.loads(base64.b64decode(bruto))
    except Exception:
        erro("FIREBASE_SA_KEY não é um JSON em base64 válido")

    agora = int(time.time())
    cabecalho = {"alg": "RS256", "typ": "JWT"}
    claims = {
        "iss": chave["client_email"],
        "scope": ESCOPO,
        "aud": TOKEN_URL,
        "iat": agora,
        "exp": agora + 3600,
    }
    base = (
        _b64url(json.dumps(cabecalho).encode()) + "." + _b64url(json.dumps(claims).encode())
    )
    jwt = base + "." + _b64url(_assinar_rs256(chave["private_key"], base.encode()))

    corpo = urllib.parse.urlencode(
        {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt}
    ).encode()
    resposta = _http("POST", TOKEN_URL, corpo, {"Content-Type": "application/x-www-form-urlencoded"})
    return resposta["access_token"]


# ---------- HTTP ----------

def _http(metodo, url, corpo=None, cabecalhos=None, tentativas=4):
    for tentativa in range(tentativas):
        req = urllib.request.Request(url, data=corpo, method=metodo, headers=cabecalhos or {})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                texto = r.read().decode()
                return json.loads(texto) if texto else {}
        except urllib.error.HTTPError as e:
            detalhe = e.read().decode(errors="replace")
            if e.code == 404:
                raise NaoExiste(detalhe)
            if e.code in (429, 500, 502, 503, 504) and tentativa < tentativas - 1:
                time.sleep(2 ** (tentativa + 1))
                continue
            erro(f"{metodo} {url} → HTTP {e.code}\n{detalhe}")
        except urllib.error.URLError as e:
            if tentativa < tentativas - 1:
                time.sleep(2 ** (tentativa + 1))
                continue
            erro(f"{metodo} {url} → {e.reason}")


class Firestore:
    def __init__(self):
        projeto = os.environ.get("FIREBASE_PROJECT_ID")
        if not projeto:
            erro("FIREBASE_PROJECT_ID não está definida no ambiente")
        self.raiz = f"projects/{projeto}/databases/(default)/documents"
        self.cabecalhos = {
            "Authorization": "Bearer " + obter_token(),
            "Content-Type": "application/json",
        }

    def _url(self, caminho, consulta=None):
        caminho = "/".join(urllib.parse.quote(p, safe="") for p in caminho.strip("/").split("/"))
        url = f"{API}/{self.raiz}/{caminho}" if caminho else f"{API}/{self.raiz}"
        if consulta:
            url += "?" + urllib.parse.urlencode(consulta, doseq=True)
        return url

    def _pedido(self, metodo, caminho, corpo=None, consulta=None):
        dados = json.dumps(corpo).encode() if corpo is not None else None
        return _http(metodo, self._url(caminho, consulta), dados, self.cabecalhos)

    def get(self, caminho):
        return documento_para_json(self._pedido("GET", caminho))

    def set(self, caminho, dados):
        self._pedido("PATCH", caminho, {"fields": json_para_campos(dados)})

    def update(self, caminho, dados):
        campos, mascara = {}, []
        for chave, valor in dados.items():
            partes = chave.split(".")
            destino = campos
            for parte in partes[:-1]:
                destino = destino.setdefault(parte, {"mapValue": {"fields": {}}})["mapValue"]["fields"]
            destino[partes[-1]] = para_valor(valor)
            mascara.append(".".join(_campo(p) for p in partes))
        consulta = {"updateMask.fieldPaths": mascara, "currentDocument.exists": "true"}
        self._pedido("PATCH", caminho, {"fields": campos}, consulta)

    def delete(self, caminho):
        self._pedido("DELETE", caminho)

    def list(self, colecao):
        ids, pagina = [], None
        while True:
            consulta = {"pageSize": 300}
            if pagina:
                consulta["pageToken"] = pagina
            try:
                r = self._pedido("GET", colecao, consulta=consulta)
            except NaoExiste:
                return ids
            ids += [d["name"].rsplit("/", 1)[-1] for d in r.get("documents", [])]
            pagina = r.get("nextPageToken")
            if not pagina:
                return ids

    def query(self, colecao, filtros, limite=None):
        condicoes = []
        for campo, valor in filtros:
            caminho_campo = {"fieldPath": ".".join(_campo(p) for p in campo.split("."))}
            if valor is None:
                condicoes.append({"unaryFilter": {"op": "IS_NULL", "field": caminho_campo}})
            else:
                condicoes.append({"fieldFilter": {
                    "field": caminho_campo, "op": "EQUAL", "value": para_valor(valor),
                }})
        consulta = {"from": [{"collectionId": colecao}]}
        if len(condicoes) == 1:
            consulta["where"] = condicoes[0]
        elif condicoes:
            consulta["where"] = {"compositeFilter": {"op": "AND", "filters": condicoes}}
        if limite:
            consulta["limit"] = limite
        corpo = json.dumps({"structuredQuery": consulta}).encode()
        r = _http("POST", f"{API}/{self.raiz}:runQuery", corpo, self.cabecalhos)
        resultado = []
        for item in r:
            if "document" in item:
                doc = item["document"]
                resultado.append({"id": doc["name"].rsplit("/", 1)[-1], **documento_para_json(doc)})
        return resultado


def _campo(nome):
    if CAMPO_SIMPLES.match(nome):
        return nome
    return "`" + nome.replace("\\", "\\\\").replace("`", "\\`") + "`"


# ---------- Conversão JSON ↔ Firestore ----------

def para_valor(v):
    if v is None:
        return {"nullValue": None}
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"integerValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, str):
        if DATA_HORA.match(v):
            instante = datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(timezone.utc)
            return {"timestampValue": instante.strftime("%Y-%m-%dT%H:%M:%S.%fZ")}
        return {"stringValue": v}
    if isinstance(v, list):
        return {"arrayValue": {"values": [para_valor(x) for x in v]}}
    if isinstance(v, dict):
        return {"mapValue": {"fields": json_para_campos(v)}}
    erro(f"tipo não suportado: {type(v).__name__}")


def json_para_campos(d):
    return {str(k): para_valor(v) for k, v in d.items()}


def de_valor(v):
    if "nullValue" in v:
        return None
    if "booleanValue" in v:
        return v["booleanValue"]
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "stringValue" in v:
        return v["stringValue"]
    if "timestampValue" in v:
        instante = datetime.fromisoformat(v["timestampValue"].replace("Z", "+00:00"))
        return instante.astimezone(FUSO).isoformat(timespec="seconds")
    if "arrayValue" in v:
        return [de_valor(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v:
        return {k: de_valor(x) for k, x in v["mapValue"].get("fields", {}).items()}
    # referenceValue, geoPointValue, bytesValue: não usados no projeto
    return v


def documento_para_json(doc):
    return {k: de_valor(v) for k, v in doc.get("fields", {}).items()}


# ---------- Linha de comando ----------

def _ler_json(origem):
    try:
        if origem in (None, "-"):
            return json.load(sys.stdin)
        with open(origem, encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        erro(f"JSON inválido: {e}")


def _valor_filtro(texto):
    try:
        return json.loads(texto)
    except json.JSONDecodeError:
        return texto


def _imprimir(dados):
    print(json.dumps(dados, ensure_ascii=False, indent=2))


def main(args):
    if not args or args[0] in ("-h", "--help", "ajuda"):
        print(__doc__)
        return 0
    comando, resto = args[0], args[1:]
    if comando not in ("get", "set", "update", "delete", "list", "query") or not resto:
        erro("comando inválido; rode sem argumentos para ver o uso")

    fs = Firestore()
    caminho = resto[0]
    try:
        if comando == "get":
            _imprimir(fs.get(caminho))
        elif comando == "set":
            fs.set(caminho, _ler_json(resto[1] if len(resto) > 1 else None))
            print(f"gravado: {caminho}")
        elif comando == "update":
            fs.update(caminho, _ler_json(resto[1] if len(resto) > 1 else None))
            print(f"atualizado: {caminho}")
        elif comando == "delete":
            fs.delete(caminho)
            print(f"apagado: {caminho}")
        elif comando == "list":
            _imprimir(fs.list(caminho))
        elif comando == "query":
            filtros, limite, i = [], None, 1
            while i < len(resto):
                if resto[i] == "--limite":
                    limite = int(resto[i + 1])
                    i += 2
                    continue
                campo, sep, valor = resto[i].partition("=")
                if not sep:
                    erro(f"filtro inválido: {resto[i]} (use campo=valor)")
                filtros.append((campo, _valor_filtro(valor)))
                i += 1
            _imprimir(fs.query(caminho, filtros, limite))
    except NaoExiste:
        print(f"não existe: {caminho}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
