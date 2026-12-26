#!/usr/bin/env python3
"""Baixa os dados do campus da UFSM (Camobi) do OpenStreetMap e gera um JSON
compacto para o jogo 3D. Rode novamente para atualizar os dados:

    python3 scripts/fetch_ufsm.py
"""
import json
import urllib.request

# Caixa delimitadora do campus (com pequena folga)
SUL, OESTE = -29.7480, -53.7680
NORTE, LESTE = -29.7070, -53.7000

QUERY = f"""
[out:json][timeout:90];
(
  way["building"]({SUL},{OESTE},{NORTE},{LESTE});
  relation["building"]({SUL},{OESTE},{NORTE},{LESTE});
  way["highway"]({SUL},{OESTE},{NORTE},{LESTE});
  way["natural"="water"]({SUL},{OESTE},{NORTE},{LESTE});
  relation["natural"="water"]({SUL},{OESTE},{NORTE},{LESTE});
  way["leisure"="park"]({SUL},{OESTE},{NORTE},{LESTE});
  way["landuse"="grass"]({SUL},{OESTE},{NORTE},{LESTE});
  way["landuse"="forest"]({SUL},{OESTE},{NORTE},{LESTE});
);
out body;
>;
out skel qt;
"""


def buscar(query):
    req = urllib.request.Request(
        "https://overpass-api.de/api/interpreter",
        data=query.encode("utf-8"),
        headers={
            "User-Agent": "camobi-top/site (jogo 3D do campus da UFSM)",
            "Content-Type": "application/x-www-form-urlencoded",
        },
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    dados = buscar(QUERY)

    nos = {}
    vias = {}
    relacoes = []
    for el in dados.get("elements", []):
        if el["type"] == "node":
            nos[el["id"]] = (el["lat"], el["lon"])
        elif el["type"] == "way":
            vias[el["id"]] = el
        elif el["type"] == "relation":
            relacoes.append(el)

    def coords_da_via(via):
        pts = []
        for nid in via.get("nodes", []):
            p = nos.get(nid)
            if p:
                pts.append([round(p[0], 6), round(p[1], 6)])
        return pts

    def coords_da_relacao(rel, papel="outer"):
        """Junta as vias 'outer' de uma relação multipolígono em um anel."""
        aneis = []
        for m in rel.get("members", []):
            if m.get("role") == papel and m.get("type") == "way":
                via = vias.get(m["ref"])
                if via:
                    aneis.append(coords_da_via(via))
        if not aneis:
            return None
        # Concatena anéis de forma simples (bom o bastante para o jogo)
        pts = []
        for anel in aneis:
            pts.extend(anel)
        return pts

    def niveis(tags):
        # altura em metros, se disponível; senão níveis * 3.2 m; senão 0 (aleatório no jogo)
        if "building:height" in tags:
            try:
                return float(tags["building:height"])
            except ValueError:
                pass
        if "building:levels" in tags:
            try:
                return float(tags["building:levels"]) * 3.2
            except ValueError:
                pass
        return 0.0

    predios = []
    ruas = []
    agua = []
    grama = []

    tags_de = {}
    # tags das vias
    for vid, via in vias.items():
        tags_de[("way", vid)] = via.get("tags", {})

    # prédios a partir de vias
    for vid, via in vias.items():
        tags = via.get("tags", {})
        if "building" in tags:
            pts = coords_da_via(via)
            if len(pts) >= 3:
                predios.append({"p": pts, "h": round(niveis(tags), 1)})

    # prédios a partir de relações (multipolígonos)
    for rel in relacoes:
        tags = rel.get("tags", {})
        if "building" in tags:
            pts = coords_da_relacao(rel)
            if pts and len(pts) >= 3:
                predios.append({"p": pts, "h": round(niveis(tags), 1)})

    # ruas
    for vid, via in vias.items():
        tags = via.get("tags", {})
        if "highway" in tags:
            pts = coords_da_via(via)
            if len(pts) >= 2:
                ruas.append({"p": pts, "t": tags["highway"]})

    # água
    for vid, via in vias.items():
        tags = via.get("tags", {})
        if tags.get("natural") == "water":
            pts = coords_da_via(via)
            if len(pts) >= 3:
                agua.append(pts)
    for rel in relacoes:
        if rel.get("tags", {}).get("natural") == "water":
            pts = coords_da_relacao(rel)
            if pts and len(pts) >= 3:
                agua.append(pts)

    # áreas verdes
    for vid, via in vias.items():
        tags = via.get("tags", {})
        if tags.get("landuse") in ("grass", "forest") or tags.get("leisure") == "park":
            pts = coords_da_via(via)
            if len(pts) >= 3:
                grama.append(pts)

    saida = {
        "origem": {
            "sul": SUL,
            "oeste": OESTE,
            "norte": NORTE,
            "leste": LESTE,
        },
        "predios": predios,
        "ruas": ruas,
        "agua": agua,
        "grama": grama,
    }

    with open("jogo/ufsm.json", "w", encoding="utf-8") as f:
        json.dump(saida, f, ensure_ascii=False, separators=(",", ":"))

    print(f"predios: {len(predios)}")
    print(f"ruas: {len(ruas)}")
    print(f"agua: {len(agua)}")
    print(f"grama: {len(grama)}")
    print("gravado em jogo/ufsm.json")


if __name__ == "__main__":
    main()
