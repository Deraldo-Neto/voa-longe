#!/usr/bin/env python3
"""Apoio da tarefa PERGUNTAR: lê a pergunta com o contexto da viagem e grava a resposta do Claude.

Uso:
  python3 scripts/pergunta.py ler <viagem>/<pergunta>          > /tmp/pergunta.json
  python3 scripts/pergunta.py responder <viagem>/<pergunta> resposta.md [fontes.json]
  python3 scripts/pergunta.py erro <viagem>/<pergunta> "o que impediu a resposta"
  python3 scripts/pergunta.py pendentes                         (as perguntas aguardando, em todas as viagens)

<viagem>/<pergunta> é o pedido que o app manda no disparo (ex.: japao-2027/AbC123xyz).
fontes.json: lista [{"titulo": "...", "url": "https://..."}], de 0 a 6 itens.
Formato dos documentos: docs/firestore.md (seção "perguntas").
Códigos de saída: 1 erro, 2 não existe, 3 a pergunta não está aguardando (já respondida).
"""

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import firestore as fs  # noqa: E402

PEDIDO = re.compile(r"^([a-z0-9][a-z0-9-]{0,59})/([A-Za-z0-9_-]{1,60})$")

try:
    from zoneinfo import ZoneInfo

    FUSO = ZoneInfo("America/Sao_Paulo")
except Exception:
    FUSO = timezone(timedelta(hours=-3))


def agora():
    return datetime.now(FUSO).isoformat(timespec="seconds")


def pedido(texto):
    m = PEDIDO.match(texto.strip())
    if not m:
        fs.erro(f"pedido fora do formato viagem/pergunta: {texto!r}")
    return m.group(1), m.group(2)


def colecao(banco, caminho):
    """Todos os documentos de uma coleção, com o id em "id"."""
    docs, pagina = [], None
    while True:
        consulta = {"pageSize": 300}
        if pagina:
            consulta["pageToken"] = pagina
        try:
            r = banco._pedido("GET", caminho, consulta=consulta)
        except fs.NaoExiste:
            return docs
        for d in r.get("documents", []):
            docs.append({"id": d["name"].rsplit("/", 1)[-1], **fs.documento_para_json(d)})
        pagina = r.get("nextPageToken")
        if not pagina:
            return docs


def ler(banco, viagem_id, pergunta_id):
    base = f"viagens/{viagem_id}"
    try:
        viagem = banco.get(base)
        pergunta = banco.get(f"{base}/perguntas/{pergunta_id}")
    except fs.NaoExiste:
        print(f"não existe: {base}/perguntas/{pergunta_id}", file=sys.stderr)
        sys.exit(2)
    dias = sorted(colecao(banco, f"{base}/dias"), key=lambda d: d.get("data", ""))
    pendencias = colecao(banco, f"{base}/pendencias")
    pendencia = next((p for p in pendencias if p["id"] == pergunta.get("pendenciaId")), None)
    dia = next((d for d in dias if d.get("data") == (pergunta.get("data") or (pendencia or {}).get("data"))), None)

    def resumo_dia(d):
        titulo = (d.get("roteiro") or "").split("\n")[0][:160]
        return {"data": d.get("data"), "cidades": d.get("cidades"), "local": d.get("local"), "roteiro": titulo}

    return {
        "pedido": f"{viagem_id}/{pergunta_id}",
        "hoje": datetime.now(FUSO).date().isoformat(),
        "pergunta": pergunta,
        "pendencia": pendencia,
        "dia": dia,
        "viagem": {k: v for k, v in viagem.items() if k not in ("criadaEm", "atualizadaEm")},
        "hospedagens": sorted(colecao(banco, f"{base}/hospedagens"), key=lambda h: (h.get("checkin", ""), h.get("ordem", 0))),
        "transportes": sorted(colecao(banco, f"{base}/transportes"), key=lambda t: (t.get("dataPartida", ""), t.get("ordem", 0))),
        "dias": [resumo_dia(d) for d in dias],
        "outrasPendencias": [{"texto": p.get("texto"), "data": p.get("data"), "feito": p.get("feito")} for p in pendencias if p is not pendencia],
    }


def ler_fontes(caminho):
    if not caminho:
        return []
    with open(caminho, encoding="utf-8") as f:
        fontes = json.load(f)
    if not isinstance(fontes, list) or len(fontes) > 6:
        fs.erro("fontes.json precisa ser uma lista com até 6 itens")
    limpas = []
    for x in fontes:
        if not isinstance(x, dict) or not str(x.get("url", "")).startswith("https://"):
            fs.erro(f"fonte inválida (precisa de url https): {x!r}")
        limpas.append({"titulo": str(x.get("titulo") or x["url"])[:120], "url": str(x["url"])[:500]})
    return limpas


def responder(banco, viagem_id, pergunta_id, arquivo, arquivo_fontes):
    caminho = f"viagens/{viagem_id}/perguntas/{pergunta_id}"
    with open(arquivo, encoding="utf-8") as f:
        texto = f.read().strip()
    if not texto:
        fs.erro("a resposta está vazia")
    if len(texto) > 8000:
        fs.erro(f"a resposta tem {len(texto)} caracteres; o limite é 8.000 (seja mais direto)")
    fontes = ler_fontes(arquivo_fontes)
    try:
        atual = banco.get(caminho)
    except fs.NaoExiste:
        print(f"não existe: {caminho}", file=sys.stderr)
        sys.exit(2)
    if atual.get("status") != "aguardando":
        print(f"a pergunta não está aguardando (status {atual.get('status')!r}): nada gravado", file=sys.stderr)
        sys.exit(3)
    momento = agora()
    mensagem = {"autor": "claude", "texto": texto, "em": momento}
    if fontes:
        mensagem["fontes"] = fontes
    mensagens = list(atual.get("mensagens") or []) + [mensagem]
    banco.update(caminho, {"mensagens": mensagens, "status": "respondida", "respondidaEm": momento,
                           "atualizadaEm": momento, "erro": None})
    print(f"respondida: {caminho} ({len(texto)} caracteres, {len(fontes)} fonte(s))")


def marcar_erro(banco, viagem_id, pergunta_id, motivo):
    caminho = f"viagens/{viagem_id}/perguntas/{pergunta_id}"
    momento = agora()
    banco.update(caminho, {"status": "erro", "erro": motivo[:300], "atualizadaEm": momento})
    print(f"erro gravado: {caminho}")


def pendentes(banco):
    consulta = {
        "from": [{"collectionId": "perguntas", "allDescendants": True}],
        "where": {"fieldFilter": {"field": {"fieldPath": "status"}, "op": "EQUAL", "value": {"stringValue": "aguardando"}}},
    }
    corpo = json.dumps({"structuredQuery": consulta}).encode()
    r = fs._http("POST", f"{fs.API}/{banco.raiz}:runQuery", corpo, banco.cabecalhos)
    for item in r:
        if "document" in item:
            partes = item["document"]["name"].split("/documents/", 1)[1].split("/")
            if len(partes) == 4 and partes[0] == "viagens" and partes[2] == "perguntas":
                print(f"{partes[1]}/{partes[3]}")


def main(args):
    if not args or args[0] not in ("ler", "responder", "erro", "pendentes"):
        print(__doc__)
        return 0 if not args else 1
    banco = fs.Firestore()
    if args[0] == "pendentes":
        pendentes(banco)
        return 0
    if len(args) < 2:
        fs.erro("falta o pedido viagem/pergunta")
    viagem_id, pergunta_id = pedido(args[1])
    if args[0] == "ler":
        print(json.dumps(ler(banco, viagem_id, pergunta_id), ensure_ascii=False, indent=1))
    elif args[0] == "responder":
        if len(args) < 3:
            fs.erro("falta o arquivo da resposta")
        responder(banco, viagem_id, pergunta_id, args[2], args[3] if len(args) > 3 else None)
    elif args[0] == "erro":
        if len(args) < 3:
            fs.erro("falta o motivo")
        marcar_erro(banco, viagem_id, pergunta_id, args[2])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
