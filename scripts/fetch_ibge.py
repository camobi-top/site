#!/usr/bin/env python3
"""Gera a base do mapa de Camobi (Santa Maria/RS) com dados públicos do IBGE,
Censo 2022: limite oficial do bairro e ruas (faces de logradouros).

    python3 scripts/fetch_ibge.py

Baixa cerca de 34 MB e grava mapa/limite.geojson e mapa/ruas.geojson.
Só usa a biblioteca padrão do Python.
"""
import io
import json
import struct
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

SAIDA = Path(__file__).resolve().parent.parent / "mapa"
MUNICIPIO = "4316907"  # Santa Maria/RS
BAIRRO = "4316907023"  # Camobi
FOLGA = 0.012  # graus de entorno desenhados além do bairro

BASE = "https://geoftp.ibge.gov.br/"
URL_BAIRROS = BASE + (
    "organizacao_do_territorio/malhas_territoriais/"
    "malhas_de_setores_censitarios__divisoes_intramunicipais/censo_2022/"
    "bairros/shp/UF/RS_bairros_CD2022.zip"
)
URL_RUAS = BASE + (
    "recortes_para_fins_estatisticos/malha_de_setores_censitarios/censo_2022/"
    "base_de_faces_de_logradouros_versao_2022_censo_demografico/json/"
    "RS_faces_de_logradouros_2022_json.zip"
)


def baixar_zip(url):
    print("baixando", url.rsplit("/", 1)[1])
    with urllib.request.urlopen(url, timeout=300) as resp:
        return zipfile.ZipFile(io.BytesIO(resp.read()))


def ler_membro(z, sufixo):
    return z.read(next(n for n in z.namelist() if n.endswith(sufixo)))


def indice_do_bairro(dbf):
    """Posição do bairro na tabela .dbf (a mesma no .shx/.shp)."""
    total, cabecalho, tamanho = struct.unpack("<IHH", dbf[4:12])
    inicio, pos = 1, 32
    while dbf[pos] != 0x0D:
        nome = dbf[pos:pos + 11].split(b"\0")[0].decode()
        largura = dbf[pos + 16]
        if nome == "CD_BAIRRO":
            break
        inicio += largura
        pos += 32
    else:
        raise SystemExit("Campo CD_BAIRRO não encontrado")
    for i in range(total):
        ini = cabecalho + i * tamanho + inicio
        if dbf[ini:ini + largura].decode().strip() == BAIRRO:
            return i
    raise SystemExit("Bairro Camobi não encontrado")


def ler_poligono(shp, shx, indice):
    """Anéis [[lng, lat], ...] de um registro do tipo polígono."""
    ini = struct.unpack(">i", shx[100 + indice * 8:104 + indice * 8])[0] * 2 + 8
    partes, pontos = struct.unpack("<ii", shp[ini + 36:ini + 44])
    inicios = list(struct.unpack(f"<{partes}i", shp[ini + 44:ini + 44 + 4 * partes]))
    base = ini + 44 + 4 * partes
    xy = struct.unpack(f"<{pontos * 2}d", shp[base:base + pontos * 16])
    todos = [[round(xy[i], 6), round(xy[i + 1], 6)] for i in range(0, len(xy), 2)]
    return [todos[a:b] for a, b in zip(inicios, inicios[1:] + [pontos])]


def area(anel):
    """Área com sinal; no shapefile, anel externo é horário (negativo)."""
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(anel, anel[1:])) / 2


def dentro(p, aneis):
    x, y = p
    r = False
    for anel in aneis:
        for (x1, y1), (x2, y2) in zip(anel, anel[1:]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                r = not r
    return r


def nome_da_rua(p):
    partes = (p.get("NM_TIP_LOG"), p.get("NM_TIT_LOG"), p.get("NM_LOG"))
    nome = " ".join(" ".join(s.split()) for s in partes if s)
    if not p.get("NM_LOG") or "SEM DENOMINA" in nome or "SEM NOME" in nome:
        return ""
    minusculas = {"da", "de", "do", "das", "dos", "e"}
    romanos = {"ii", "iii", "iv", "vi", "vii", "viii", "ix", "xi", "xii", "xiii", "xv", "xx"}
    saida = []
    for i, w in enumerate(nome.lower().split()):
        if i and w in minusculas and i < len(nome.split()) - 1:
            saida.append(w)
        elif w in romanos or w in {"br", "rs", "rsc", "rst", "ers"}:
            saida.append(w.upper())
        else:
            saida.append(w[:1].upper() + w[1:])
    return " ".join(saida)


def unir(segmentos):
    """Encadeia segmentos em linhas contínuas, seguindo onde não há bifurcação."""
    vizinhos = defaultdict(set)
    for a, b in segmentos:
        vizinhos[a].add(b)
        vizinhos[b].add(a)
    restantes = {frozenset(s) for s in segmentos}

    def seguir(a, b):
        linha = [a, b]
        restantes.discard(frozenset((a, b)))
        while len(vizinhos[b]) == 2:
            prox = next((v for v in sorted(vizinhos[b]) if frozenset((b, v)) in restantes), None)
            if prox is None:
                break
            restantes.discard(frozenset((b, prox)))
            linha.append(prox)
            b = prox
        return linha

    linhas = []
    for a in sorted(vizinhos):
        if len(vizinhos[a]) != 2:
            for b in sorted(vizinhos[a]):
                if frozenset((a, b)) in restantes:
                    linhas.append(seguir(a, b))
    while restantes:  # laços fechados
        linhas.append(seguir(*sorted(min(restantes, key=sorted))))
    return linhas


def gravar(nome, features):
    SAIDA.mkdir(exist_ok=True)
    corpo = {
        "type": "FeatureCollection",
        "fonte": "IBGE, Censo Demográfico 2022 (adaptado)",
        "features": features,
    }
    destino = SAIDA / nome
    destino.write_text(
        json.dumps(corpo, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(f"gravado mapa/{nome}: {len(features)} itens, {destino.stat().st_size // 1024} KB")


def main():
    z = baixar_zip(URL_BAIRROS)
    aneis = ler_poligono(
        ler_membro(z, ".shp"), ler_membro(z, ".shx"), indice_do_bairro(ler_membro(z, ".dbf"))
    )
    externos = [a for a in aneis if area(a) < 0]
    furos = [a for a in aneis if area(a) >= 0]
    poligonos = [[e] + [f for f in furos if dentro(f[0], [e])] for e in externos]
    gravar("limite.geojson", [{
        "type": "Feature",
        "properties": {"nome": "Camobi"},
        "geometry": {"type": "MultiPolygon", "coordinates": poligonos},
    }])

    xs = [p[0] for a in externos for p in a]
    ys = [p[1] for a in externos for p in a]
    oeste, leste = min(xs) - FOLGA, max(xs) + FOLGA
    sul, norte = min(ys) - FOLGA, max(ys) + FOLGA

    z = baixar_zip(URL_RUAS)
    faces = json.loads(ler_membro(z, f"{MUNICIPIO}_faces_de_logradouros_2022.json"))["features"]

    # As duas calçadas de uma rua são faces separadas sobre a mesma linha:
    # quebrar em segmentos e usar um conjunto elimina a duplicação.
    nomes = {}
    for f in faces:
        pts = [(round(x, 6), round(y, 6)) for x, y, *_ in f["geometry"]["coordinates"]]
        if not any(oeste <= x <= leste and sul <= y <= norte for x, y in pts):
            continue
        nome = nome_da_rua(f["properties"])
        for a, b in zip(pts, pts[1:]):
            if a != b:
                s = (min(a, b), max(a, b))
                nomes[s] = nomes.get(s) or nome

    grupos = defaultdict(set)
    for (a, b), nome in nomes.items():
        meio = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        grupos[(nome, dentro(meio, aneis))].add((a, b))

    features = []
    for (nome, no_bairro), segmentos in sorted(grupos.items()):
        features.append({
            "type": "Feature",
            "properties": {"nome": nome, "camobi": no_bairro},
            "geometry": {"type": "MultiLineString", "coordinates": unir(segmentos)},
        })
    gravar("ruas.geojson", features)


if __name__ == "__main__":
    main()
