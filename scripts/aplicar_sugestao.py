#!/usr/bin/env python3
"""Aplica ao dados.json a sugestão de uma issue criada pelo formulário "lugar".

    python3 scripts/aplicar_sugestao.py evento.json pasta-de-saida

Usado por .github/workflows/sugestao.yml. Grava na pasta de saída titulo.txt e
corpo.md (para o Pull Request) ou erro.md (para comentar na issue).
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

DADOS = Path(__file__).resolve().parent.parent / "dados.json"
CAMPOS = {  # título no formulário -> (chave, tamanho máximo)
    "Nome": ("nome", 80),
    "Categoria": ("categoria", 30),
    "Coordenadas": ("coordenadas", 60),
    "Descrição": ("descricao", 300),
    "Produtos": ("produtos", 500),
    "Endereço": ("endereco", 120),
    "Horário": ("horario", 80),
    "Site": ("site", 300),
    "Instagram": ("instagram", 300),
    "WhatsApp": ("whatsapp", 300),
    "Já foi resolvido?": ("resolvido", 10),
    "ID do lugar a corrigir": ("corrigir", 100),
}
LAT, LNG = (-29.76, -29.67), (-53.78, -53.64)  # Camobi, com folga


class Invalida(Exception):
    pass


def ler_formulario(corpo):
    titulos = "|".join(map(re.escape, CAMPOS))
    partes = re.split(rf"^### ({titulos})[ \t]*$", corpo.replace("\r", ""), flags=re.M)
    campos = {chave: "" for chave, _ in CAMPOS.values()}
    for titulo, valor in zip(partes[1::2], partes[2::2]):
        chave, limite = CAMPOS[titulo]
        valor = " ".join(valor.split())
        if valor == "_No response_":
            valor = ""
        if len(valor) > limite:
            raise Invalida(f"O campo **{titulo}** passa de {limite} caracteres.")
        campos[chave] = valor
    return campos


def montar_local(c, dados):
    if not c["nome"]:
        raise Invalida("O campo **Nome** está vazio.")
    categorias = [x["id"] for x in dados["categorias"]]
    if c["categoria"] not in categorias:
        raise Invalida("A **Categoria** precisa ser uma destas: " + ", ".join(categorias) + ".")

    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)", c["coordenadas"], re.ASCII)
    if not m:
        raise Invalida("As **Coordenadas** precisam estar no formato `-29.702, -53.722`.")
    lat, lng = (round(float(v), 6) for v in m.groups())
    if not (LAT[0] <= lat <= LAT[1] and LNG[0] <= lng <= LNG[1]):
        raise Invalida("As **Coordenadas** ficam fora de Camobi.")

    links = {}
    for chave in ("site", "instagram", "whatsapp"):
        if c[chave]:
            if not re.fullmatch(r"https?://[^\s<>\"']+", c[chave]):
                raise Invalida(f"O link de **{chave}** precisa começar com `https://`.")
            links[chave] = c[chave]

    ids = {x["id"] for x in dados["locais"]}
    if c["corrigir"]:
        if c["corrigir"] not in ids:
            raise Invalida("Não existe lugar com o **ID** informado.")
        novo_id = c["corrigir"]
    else:
        sem_acento = unicodedata.normalize("NFD", c["nome"]).encode("ascii", "ignore").decode()
        base = re.sub(r"[^a-z0-9]+", "-", sem_acento.lower()).strip("-") or "lugar"
        novo_id, n = base, 2
        while novo_id in ids:
            novo_id, n = f"{base}-{n}", n + 1

    local = {
        "id": novo_id,
        "nome": c["nome"],
        "categoria": c["categoria"],
        "descricao": c["descricao"],
        "endereco": c["endereco"],
        "horario": c["horario"],
        "lat": lat,
        "lng": lng,
        "links": links,
    }
    produtos = [p.strip() for p in c["produtos"].split(",") if p.strip()]
    if produtos:
        local["produtos"] = produtos
    return local


def eh_alerta(categoria, dados):
    return any(c["id"] == categoria and c.get("tipo") == "alerta" for c in dados["categorias"])


def aplicar(c, dados, data):
    """Muda a lista de locais e devolve (título do PR, local)."""
    local = montar_local(c, dados)
    if not c["corrigir"]:
        if eh_alerta(local["categoria"], dados):
            local["data"] = data
        dados["locais"].append(local)
        return f"Adiciona ao mapa: {local['nome']}", local

    pos = next(i for i, x in enumerate(dados["locais"]) if x["id"] == local["id"])
    atual = dados["locais"][pos]
    if c["resolvido"].lower() == "sim":
        if not eh_alerta(atual["categoria"], dados):
            raise Invalida("Só buracos e alagamentos podem ser marcados como resolvidos.")
        del dados["locais"][pos]
        return f"Remove do mapa (resolvido): {atual['nome']}", atual

    links = {**atual.get("links", {}), **local["links"]}
    dados["locais"][pos] = {**atual, **local, "links": links}
    return f"Corrige no mapa: {local['nome']}", local


def formatar(dados):
    """Serializa no mesmo estilo do arquivo, para o diff mostrar só a mudança."""
    def linha(obj):
        texto = json.dumps(obj, ensure_ascii=False)
        return "{ " + texto[1:-1] + " }" if obj else "{}"

    def bloco(obj):
        itens = (
            f"      {json.dumps(k)}: "
            + (linha(v) if isinstance(v, dict) else json.dumps(v, ensure_ascii=False))
            for k, v in obj.items()
        )
        return "    {\n" + ",\n".join(itens) + "\n    }"

    centro = json.dumps(dados["centro"], indent=2).replace("\n", "\n  ")
    categorias = ",\n".join("    " + linha(c) for c in dados["categorias"])
    locais = ",\n".join(bloco(x) for x in dados["locais"])
    return (
        "{\n"
        f'  "centro": {centro},\n'
        f'  "categorias": [\n{categorias}\n  ],\n'
        f'  "locais": [\n{locais}\n  ]\n'
        "}\n"
    )


def main():
    issue = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["issue"]
    saida = Path(sys.argv[2])
    dados = json.loads(DADOS.read_text(encoding="utf-8"))
    try:
        campos = ler_formulario(issue["body"] or "")
        titulo, local = aplicar(campos, dados, issue["created_at"][:10])
    except Invalida as erro:
        (saida / "erro.md").write_text(
            f"Não consegui abrir o Pull Request. {erro}\n\n"
            "Edite a issue para corrigir e eu tento de novo.\n",
            encoding="utf-8",
        )
        raise SystemExit(f"Sugestão inválida: {erro}")

    DADOS.write_text(formatar(dados), encoding="utf-8")
    (saida / "titulo.txt").write_text(titulo + "\n", encoding="utf-8")
    mapa = f"https://www.google.com/maps?q={local['lat']},{local['lng']}"
    (saida / "corpo.md").write_text(
        f"Gerado a partir da sugestão em #{issue['number']}.\n\n"
        "Antes de aprovar, confira:\n\n"
        f"- [ ] A [posição]({mapa}) está certa\n"
        "- [ ] O lugar existe e os dados estão corretos\n"
        "- [ ] Os links levam ao lugar certo\n\n"
        f"Closes #{issue['number']}\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
