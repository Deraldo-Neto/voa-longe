#!/usr/bin/env python3
"""Converte o roteiro exportado da página "Viagem ao Japão 2027" (feita no Claude) no arquivo de importação do app.

A página guardava os dados no banco do próprio Claude; o export veio como Markdown (viagem-japao-roteiro.md), com:
  - "# VIAGEM AO JAPÃO" e a linha "2027-03-09 a 2027-04-01 · 21 dias · câmbio JPY→BRL 0.0318 (fonte)"
  - "## Hotéis", "## Transporte" e "## Dia a dia": cada item é um "### título" seguido de linhas "- **campo:** valor"
  - "## Pendências": "- [ ] texto (Categoria, aaaa-mm-dd)" ou "(Categoria, sem data)"
Nos textos, o export juntou as linhas com " / " (e, em algumas anotações de hotel, com " | "): aqui elas voltam a
ser quebras de linha, que é como o app mostra (uma ideia por linha).

Uso:
  python3 migracao/converter_pagina_claude.py roteiro.md saida.json
Depois, confira com: python3 scripts/validar_viagem.py saida.json
"""

import ast
import json
import re
import sys

# Dados da viagem que não estão no export (vieram do código da página).
VIAGEM = {
    "nome": "Viagem ao Japão",
    "marca": "日本",
    "destinos": ["Tokyo", "Hakone", "Kyoto", "Nara", "Osaka"],
    "moedaCasa": "BRL",
    "moedaLocal": "JPY",
    "fusoOrigem": "America/Sao_Paulo",
    "fusoDestino": "Asia/Tokyo",
    "formasPagamento": ["Dinheiro", "Cartão", "Suica/Pasmo"],
    "notaValores": "Valores por pessoa, da planilha",
    "cidades": {
        "Tokyo": {"nomeLocal": "東京", "leitura": "とうきょう", "romaji": "TŌKYŌ", "cor": "#2a78d6"},
        "Hakone": {"nomeLocal": "箱根", "leitura": "はこね", "romaji": "HAKONE", "cor": "#1baf7a"},
        "Kyoto": {"nomeLocal": "京都", "leitura": "きょうと", "romaji": "KYŌTO", "cor": "#6250d6"},
        "Nara": {"nomeLocal": "奈良", "leitura": "なら", "romaji": "NARA", "cor": "#e87ba4"},
        "Osaka": {"nomeLocal": "大阪", "leitura": "おおさか", "romaji": "ŌSAKA", "cor": "#eda100"},
    },
}

TEXTOS = {"anotacoes", "alimentacao", "roteiro", "checkInOut"}
NUMEROS = {"valor", "noites", "ordem", "dias"}


def valor(campo, bruto):
    bruto = bruto.strip()
    if bruto in ("True", "False"):
        return bruto == "True"
    if bruto.startswith("[") and bruto.endswith("]"):
        return ast.literal_eval(bruto)
    if campo in NUMEROS and re.fullmatch(r"-?\d+(\.\d+)?", bruto):
        n = float(bruto)
        return int(n) if n.is_integer() else n
    if campo in TEXTOS:
        return "\n".join(p.strip() for p in separar(bruto) if p.strip())
    return bruto


def separar(texto):
    """Divide nos " / " e " | " que o export pôs no lugar das quebras de linha. Não divide dentro de parênteses
    ("(Google Maps / NAVITIME / Jorudan)") nem antes de "~" ("~2h30 (Nozomi) / ~3h (Hikari)"), que são do texto."""
    partes, atual, nivel, i = [], "", 0, 0
    while i < len(texto):
        c = texto[i]
        nivel += {"(": 1, ")": -1}.get(c, 0)
        if nivel <= 0 and texto[i:i + 3] in (" / ", " | ") and not texto[i + 3:i + 4] == "~":
            partes.append(atual)
            atual, i = "", i + 3
            continue
        atual += c
        i += 1
    return partes + [atual]


def secoes(texto):
    """{"Hotéis": [(titulo, {campo: valor})], ..., "Pendências": [linhas]}"""
    saida, atual, item = {}, None, None
    for linha in texto.splitlines():
        if linha.startswith("## "):
            atual = linha[3:].strip()
            saida[atual] = []
            item = None
        elif linha.startswith("### ") and atual:
            item = (linha[4:].strip(), {})
            saida[atual].append(item)
        elif atual == "Pendências" and linha.startswith("- ["):
            saida[atual].append(linha)
        elif item is not None:
            m = re.match(r"^- \*\*(\w+):\*\* ?(.*)$", linha)
            if m:
                item[1][m.group(1)] = valor(m.group(1), m.group(2))
    return saida


def converter(texto):
    cab = re.search(r"^(\d{4}-\d{2}-\d{2}) a (\d{4}-\d{2}-\d{2}) .*?câmbio \w+→\w+ ([\d.]+) \(([^)]*)\)", texto, re.M)
    if not cab:
        sys.exit("erro: não achei a linha com as datas e o câmbio")
    viagem = dict(VIAGEM, inicio=cab.group(1), fim=cab.group(2), cotacao=float(cab.group(3)), cotacaoFonte=cab.group(4))
    s = secoes(texto)

    hospedagens = []
    for _, campos in sorted(s.get("Hotéis", []), key=lambda x: x[1].get("ordem", 0)):
        campos.pop("dias", None)  # o app calcula pelas noites
        h = {"id": f"h{campos.get('ordem', len(hospedagens) + 1)}"}
        h.update(campos)
        h.setdefault("nome", "")
        hospedagens.append(h)

    transportes = []
    for titulo, campos in s.get("Transporte", []):
        t = {"id": titulo}
        t.update(campos)
        transportes.append(t)

    dias = []
    for _, campos in s.get("Dia a dia", []):
        campos.pop("diaLocal", None)  # o app calcula ("7º em Tokyo, 1º em Hakone")
        campos.pop("ordem", None)  # o app numera pela data
        d = {"id": campos["data"]}
        d.update(campos)
        for k in ("roteiro", "alimentacao", "anotacoes", "checkInOut", "local"):
            d.setdefault(k, "")
        dias.append(d)

    pendencias = []
    for n, linha in enumerate(s.get("Pendências", []), 1):
        m = re.match(r"^- \[( |x)\] (.*) \(([^,()]+), (\d{4}-\d{2}-\d{2}|sem data)\)$", linha)
        if not m:
            sys.exit(f"erro: pendência fora do formato: {linha}")
        pendencias.append({
            "id": f"p{n:03d}", "texto": m.group(2), "detalhe": "", "categoria": m.group(3),
            "data": None if m.group(4) == "sem data" else m.group(4),
            "feito": m.group(1) == "x", "feitoEm": None, "ordem": n,
        })

    return {
        "versaoFormato": 1,
        "id": "japao-2027",
        "viagem": viagem,
        "dias": dias,
        "hospedagens": hospedagens,
        "transportes": transportes,
        "pendencias": pendencias,
    }


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    with open(sys.argv[1], encoding="utf-8") as f:
        arquivo = converter(f.read())
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump(arquivo, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"{sys.argv[2]}: {len(arquivo['dias'])} dias, {len(arquivo['hospedagens'])} hospedagens, "
          f"{len(arquivo['transportes'])} trechos, {len(arquivo['pendencias'])} pendências")


if __name__ == "__main__":
    main()
