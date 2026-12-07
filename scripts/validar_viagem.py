#!/usr/bin/env python3
"""Confere o arquivo de uma viagem (formato em docs/firestore.md) antes de importar no app.

Uso:
  python3 scripts/validar_viagem.py viagem.json

Erros: o app recusaria o arquivo, ou ele ficaria quebrado. Saem com código 1.
Avisos: o arquivo entra, mas algo parece errado (noite sem hotel, valor contado duas vezes, dia fora da viagem…).
Leia os avisos para a pessoa antes de entregar o arquivo; não "corrija" sozinho o que for decisão dela.
"""

import json
import re
import sys
from collections import Counter
from datetime import date, timedelta

DATA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HORA = re.compile(r"^\d{1,2}:\d{2}$")
ID_VIAGEM = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}$")
ID_ITEM = re.compile(r"^[A-Za-z0-9_-]{1,60}$")
CAMPO = re.compile(r"^[A-Za-z][A-Za-z0-9]{0,40}$")
COLECOES = ["dias", "hospedagens", "transportes", "pendencias", "gastos", "perguntas"]
MODOS = {"voo", "trem", "onibus", "carro", "barco", "outro"}

erros, avisos = [], []


def eh_data(s):
    if not isinstance(s, str) or not DATA.match(s):
        return False
    try:
        date.fromisoformat(s)
        return True
    except ValueError:
        return False


def d(s):
    return date.fromisoformat(s)


def dm(s):
    return f"{s[8:10]}/{s[5:7]}"


def numero(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def conferir_estrutura(a):
    if not isinstance(a, dict):
        erros.append("o arquivo precisa ser um objeto JSON")
        return None
    if a.get("versaoFormato") != 1:
        erros.append("versaoFormato precisa ser 1")
    if not isinstance(a.get("id"), str) or not ID_VIAGEM.match(a["id"]):
        erros.append("id da viagem inválido (minúsculas, números e hífen, ex.: japao-2027)")
    v = a.get("viagem")
    if not isinstance(v, dict):
        erros.append('falta o objeto "viagem"')
        return None
    if not isinstance(v.get("nome"), str) or not v["nome"].strip():
        erros.append("viagem.nome vazio")
    if not eh_data(v.get("inicio")) or not eh_data(v.get("fim")):
        erros.append("viagem.inicio e viagem.fim precisam ser datas aaaa-mm-dd")
    elif v["inicio"] > v["fim"]:
        erros.append("viagem.inicio vem depois de viagem.fim")
    for k in ("destinos", "formasPagamento"):
        if k in v and not (isinstance(v[k], list) and all(isinstance(x, str) for x in v[k])):
            erros.append(f"viagem.{k} precisa ser uma lista de textos")
    if "cidades" in v and not isinstance(v["cidades"], dict):
        erros.append("viagem.cidades precisa ser um objeto { nome: { nomeLocal, leitura, romaji, cor } }")
    casa, local = v.get("moedaCasa", "BRL"), v.get("moedaLocal", v.get("moedaCasa", "BRL"))
    if casa != local and not (numero(v.get("cotacao")) and v["cotacao"] > 0):
        avisos.append(f"as moedas são {local} e {casa}, mas falta a cotação (viagem.cotacao)")

    for col in COLECOES:
        if col not in a:
            continue
        itens = a[col]
        if not isinstance(itens, list):
            erros.append(f'"{col}" precisa ser uma lista')
            continue
        ids = Counter()
        for n, item in enumerate(itens, 1):
            if not isinstance(item, dict):
                erros.append(f"{col}: o item {n} não é um objeto")
                continue
            ruins = [k for k in item if k != "id" and not CAMPO.match(k)]
            if ruins:
                erros.append(f"{col} {n}: nomes de campo inválidos {ruins} (só letras e números, sem ponto)")
            i = item.get("id")
            if col == "dias":
                if not eh_data(item.get("data")):
                    erros.append(f"dias: o item {n} está sem a data")
                    continue
                if i is not None and i != item["data"]:
                    erros.append(f"dias: o id do dia {item['data']} precisa ser a própria data")
                i = item["data"]
            if i is not None:
                if not isinstance(i, str) or not ID_ITEM.match(i):
                    erros.append(f"{col}: id inválido {i!r}")
                ids[i] += 1
        for i, c in ids.items():
            if c > 1:
                erros.append(f"{col}: o id {i!r} aparece {c} vezes")
    return v


def conferir_campos(a, v):
    for dia in a.get("dias", []):
        if not isinstance(dia, dict) or not eh_data(dia.get("data")):
            continue
        if "cidades" in dia and not (isinstance(dia["cidades"], list) and all(isinstance(x, str) for x in dia["cidades"])):
            erros.append(f"dia {dia['data']}: cidades precisa ser uma lista de textos")
        for k in ("roteiro", "alimentacao", "anotacoes", "checkInOut", "local"):
            if k in dia and not isinstance(dia[k], str):
                erros.append(f"dia {dia['data']}: {k} precisa ser texto (uma ideia por linha, com \\n)")
        if eh_data(v.get("inicio")) and eh_data(v.get("fim")) and not (v["inicio"] <= dia["data"] <= v["fim"]):
            avisos.append(f"o dia {dm(dia['data'])} está fora da viagem ({dm(v['inicio'])} a {dm(v['fim'])})")

    for h in a.get("hospedagens", []):
        nome = h.get("nome") or h.get("cidade") or h.get("id")
        if not eh_data(h.get("checkin")):
            erros.append(f"hospedagem {nome}: checkin precisa ser data aaaa-mm-dd")
        if not isinstance(h.get("noites", 0), int) or isinstance(h.get("noites"), bool) or h.get("noites", 0) < 0:
            erros.append(f"hospedagem {nome}: noites precisa ser um número inteiro")
        if "bateVolta" in h and not isinstance(h["bateVolta"], bool):
            erros.append(f"hospedagem {nome}: bateVolta precisa ser true ou false")
        if h.get("valor") is not None and not numero(h["valor"]):
            erros.append(f"hospedagem {nome}: valor precisa ser número (sem R$, com ponto decimal)")
        if not h.get("cidade"):
            avisos.append(f"hospedagem {nome}: sem cidade (a linha da viagem e as cores usam a cidade)")
        if h.get("bateVolta") and h.get("noites"):
            avisos.append(f"hospedagem {nome}: marcada como bate-volta, mas com {h['noites']} noite(s)")

    sem_horario = []
    for t in a.get("transportes", []):
        nome = f"{t.get('de')} → {t.get('para')}"
        if not eh_data(t.get("dataPartida")):
            erros.append(f"trecho {nome}: dataPartida precisa ser data aaaa-mm-dd")
        if t.get("dataChegada") is not None and not eh_data(t.get("dataChegada")):
            erros.append(f"trecho {nome}: dataChegada precisa ser data aaaa-mm-dd ou null")
        if t.get("modo") not in MODOS:
            erros.append(f"trecho {nome}: modo precisa ser um de {sorted(MODOS)}")
        if t.get("valor") is not None and not numero(t["valor"]):
            erros.append(f"trecho {nome}: valor precisa ser número")
        if eh_data(t.get("dataPartida")) and eh_data(t.get("dataChegada")) and t["dataChegada"] < t["dataPartida"]:
            erros.append(f"trecho {nome}: chega ({dm(t['dataChegada'])}) antes de sair ({dm(t['dataPartida'])})")
        if any(t.get(k) and not HORA.match(str(t[k]).strip()) for k in ("horaPartida", "horaChegada")):
            sem_horario.append(nome)

    if sem_horario:
        avisos.append(f"{len(sem_horario)} trecho(s) ainda com lembrete no lugar do horário: {'; '.join(sem_horario)}")

    # O app mostra o dia do embarque (voo antes do primeiro dia) com as pendências dele.
    datas_dias = {x.get("data") for x in a.get("dias", []) if isinstance(x, dict)}
    datas_dias |= {t.get("dataPartida") for t in a.get("transportes", []) if t.get("modo") == "voo"}
    for p in a.get("pendencias", []):
        if not isinstance(p.get("texto"), str) or not p["texto"].strip():
            erros.append(f"pendência {p.get('id')}: texto vazio")
        if p.get("data") is not None and not eh_data(p.get("data")):
            erros.append(f"pendência {p.get('texto')}: data precisa ser aaaa-mm-dd ou null")
        elif p.get("data") and datas_dias and p["data"] not in datas_dias:
            avisos.append(f"pendência \"{p['texto'][:50]}\": o dia {dm(p['data'])} não está no roteiro (ela não aparece em nenhum dia)")
        if "feito" in p and not isinstance(p["feito"], bool):
            erros.append(f"pendência {p.get('texto')}: feito precisa ser true ou false")

    moedas = {v.get("moedaCasa", "BRL"), v.get("moedaLocal", v.get("moedaCasa", "BRL"))}
    for g in a.get("gastos", []):
        if not numero(g.get("valor")) or g["valor"] <= 0:
            erros.append(f"gasto {g.get('descricao') or g.get('id')}: valor precisa ser número maior que zero")
        if g.get("moeda") not in moedas:
            erros.append(f"gasto {g.get('descricao') or g.get('id')}: moeda {g.get('moeda')!r} não é {sorted(moedas)}")
        if g.get("dia") != "antes" and not eh_data(g.get("dia")):
            erros.append(f"gasto {g.get('descricao') or g.get('id')}: dia precisa ser \"antes\" ou aaaa-mm-dd")


def conferir_cruzado(a, v):
    """Noites com e sem hotel, cidades dos dias × hotéis e valores repetidos."""
    hs = [h for h in a.get("hospedagens", []) if eh_data(h.get("checkin")) and isinstance(h.get("noites", 0), int)]
    noites = {}
    for h in hs:
        if h.get("bateVolta"):
            continue
        for k in range(h.get("noites") or 0):
            n = (d(h["checkin"]) + timedelta(days=k)).isoformat()
            noites.setdefault(n, []).append(h.get("nome") or h.get("cidade"))
    for n, quem in sorted(noites.items()):
        if len(quem) > 1:
            avisos.append(f"noite de {dm(n)} em dois hotéis ao mesmo tempo: {', '.join(quem)}")

    voos = [t for t in a.get("transportes", []) if t.get("modo") == "voo" and eh_data(t.get("dataPartida"))]
    dias = sorted(x["data"] for x in a.get("dias", []) if isinstance(x, dict) and eh_data(x.get("data")))
    if dias and noites:
        for k in range((d(dias[-1]) - d(dias[0])).days + 1):
            n = (d(dias[0]) + timedelta(days=k)).isoformat()
            if n not in datas_set(a):
                avisos.append(f"falta o dia {dm(n)} no roteiro (entre o primeiro e o último dia)")
        # noites dentro do roteiro sem hotel, salvo no avião (voo saindo naquela noite ou na madrugada seguinte)
        for n in dias:
            if n in noites:
                continue
            amanha = (d(n) + timedelta(days=1)).isoformat()
            no_aviao = any(t["dataPartida"] == n or (t["dataPartida"] == amanha and HORA.match(str(t.get("horaPartida", ""))) and str(t["horaPartida"]).zfill(5) < "06:00") for t in voos)
            if not no_aviao and n != dias[-1]:
                avisos.append(f"a noite de {dm(n)} está sem hotel")

    por_dia = {x["data"]: x for x in a.get("dias", []) if isinstance(x, dict) and eh_data(x.get("data"))}
    for h in hs:
        cidade = h.get("cidade")
        if not cidade:
            continue
        datas = [h["checkin"]] if h.get("bateVolta") else [(d(h["checkin"]) + timedelta(days=k)).isoformat() for k in range(h.get("noites") or 0)]
        for n in datas:
            dia = por_dia.get(n)
            if dia and dia.get("cidades") and cidade not in dia["cidades"]:
                avisos.append(f"{dm(n)}: o dia não tem {cidade} nas cidades, mas a hospedagem {h.get('nome') or cidade} cobre essa data")

    repetidos = Counter((t.get("reserva"), t.get("valor")) for t in a.get("transportes", []) if t.get("reserva") and numero(t.get("valor")) and t["valor"] > 0)
    for (reserva, valor), c in repetidos.items():
        if c > 1:
            avisos.append(f"{c} trechos com a mesma reserva {reserva} e o mesmo valor ({valor}): se for o preço da ida e volta, ele está somado {c} vezes no total")


def datas_set(a):
    return {x.get("data") for x in a.get("dias", []) if isinstance(x, dict)}


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    try:
        with open(sys.argv[1], encoding="utf-8") as f:
            a = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        sys.exit(f"erro: {e}")
    v = conferir_estrutura(a)
    if v is not None and not erros:
        conferir_campos(a, v)
        if not erros:
            conferir_cruzado(a, v)
    contagens = ", ".join(f"{len(a.get(c, []))} {c}" for c in COLECOES if isinstance(a, dict) and c in a)
    print(f"{sys.argv[1]}: {contagens}")
    for e in erros:
        print(f"ERRO: {e}")
    for x in avisos:
        print(f"aviso: {x}")
    if erros:
        sys.exit(1)
    print("ok" + (f", com {len(avisos)} aviso(s)" if avisos else ""))


if __name__ == "__main__":
    main()
