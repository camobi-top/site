# Camobi · Santa Maria/RS — Mapa da comunidade

Mapa colaborativo do distrito de **Camobi** (Santa Maria, Rio Grande do Sul), mostrando
feiras, gastronomia, comércio, serviços, cultura e educação — além de um **jogo 3D
estilo GTA** do campus da UFSM. Site 100% estático, publicado no **GitHub Pages**.

## 🗺️ Como funciona

- **Mapa**: [Leaflet](https://leafletjs.com/) sobre uma base própria, desenhada com dados públicos do
  [IBGE](https://www.ibge.gov.br/) (Censo 2022): limite do bairro e ruas. Sem tiles externos nem chave de API.
- **Dados**: tudo fica no arquivo [`dados.json`](dados.json) — os pontos, categorias e coordenadas.
- **Filtros**: por categoria e busca por nome, tanto na lista lateral quanto nos pinos do mapa.

## ➕ Contribuir pelo mapa

Dá para cadastrar lugares, cooperativas e seus produtos, buracos na rua e pontos que alagam.

1. No site, clique em **Adicionar ao mapa** e toque no ponto do mapa. Para corrigir um lugar que já
   existe, abra o pino e clique em **Sugerir correção**.
2. O GitHub abre um formulário já preenchido (é preciso ter conta).
3. Ao enviar, uma [Action](.github/workflows/sugestao.yml) valida os dados e abre um Pull Request.
4. Um mantenedor revisa e faz o merge, que publica o site.

Buracos e alagamentos são categorias com `"tipo": "alerta"` no `dados.json`: ganham a data do
registro e o link **Já foi resolvido**, que gera um PR tirando o alerta do mapa.

Se o Pull Request ficar com conflito, edite a issue: a Action refaz a mudança sobre a `main` atual.

A Action precisa da opção **Settings → Actions → General → Allow GitHub Actions to create and
approve pull requests**. Ao criar uma categoria nova, atualize também a lista em
[`lugar.yml`](.github/ISSUE_TEMPLATE/lugar.yml).

## 🧭 Atualizar o mapa base

Os arquivos em `mapa/` são gerados a partir do IBGE (baixa cerca de 34 MB, só na hora de gerar):

```bash
python3 scripts/fetch_ibge.py
```

## ✏️ Adicionar ou editar um lugar

Abra o [`dados.json`](dados.json) e edite a lista `locais`. Cada item tem este formato:

```json
{
  "id": "identificador-unico",
  "nome": "Nome do lugar",
  "categoria": "feira | gastronomia | cafe | comercio | cultura | educacao | cooperativa | buraco | alagamento",
  "descricao": "Uma frase sobre o lugar (o que torna ele diferenciado).",
  "produtos": ["mel", "queijo colonial"],
  "endereco": "Rua, número — bairro",
  "horario": "Dias e horários de funcionamento",
  "lat": -29.702,
  "lng": -53.722,
  "links": {
    "site": "https://...",
    "instagram": "https://...",
    "whatsapp": "https://wa.me/55..."
  }
}
```

> 💡 **Como pegar as coordenadas (lat/lng):** use o botão **Adicionar ao mapa** no site e clique no
> ponto desejado; as coordenadas vão no texto da sugestão.

As categorias disponíveis ficam no bloco `categorias` do mesmo arquivo. Para criar uma
categoria nova, adicione um item ali com `id`, `nome`, `emoji` e `cor`.

## ▶️ Rodar localmente

O site busca o `dados.json` via `fetch`, então **não dá para abrir o `index.html` direto
com duplo clique** (o navegador bloqueia). Sirva a pasta com um mini-servidor:

```bash
python3 -m http.server 8000
# abra http://localhost:8000
```

## 🚀 Publicar no GitHub Pages

O repositório já vem com o workflow em [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

1. No GitHub, vá em **Settings → Pages → Build and deployment → Source** e selecione **GitHub Actions**.
2. Todo `push` na branch `main` publica o site automaticamente.

O site fica disponível em:

```
https://camobi-top.github.io/site/
```

### Alternativa (sem Actions)

Em **Settings → Pages**, escolha *Source: Deploy from a branch* → branch `main` → pasta `/ (root)`.

## 🎮 Jogo 3D (estilo GTA)

Em [`jogo/`](jogo/) há um sandbox 3D em **vista de cima**, rodando no navegador com
[Three.js](https://threejs.org/), ambientado no **campus da UFSM**. Os prédios e as ruas
são **reais**, gerados a partir do [OpenStreetMap](https://www.openstreetmap.org/).

- **Andar**: `W A S D` ou setas; **correr**: `Shift`; **zoom**: scroll do mouse.
- O personagem colide com os prédios e anda livremente pelo campus.

Os dados 3D vêm de [`jogo/ufsm.json`](jogo/ufsm.json), que é gerado por
[`scripts/fetch_ufsm.py`](scripts/fetch_ufsm.py) a partir do Overpass API. Para atualizar
(se houver mudanças no mapa do OSM):

```bash
python3 scripts/fetch_ufsm.py
```

## 📁 Estrutura

```
.
├── index.html            # Página principal (mapa)
├── style.css             # Estilos do mapa
├── app.js                # Lógica do mapa, filtros e popups
├── dados.json            # ⭐ Conteúdo do mapa (feiras, estabelecimentos…)
├── mapa/                 # Base do mapa (IBGE): limite.geojson e ruas.geojson
├── jogo/                 # 🎮 Jogo 3D estilo GTA do campus da UFSM
│   ├── index.html
│   ├── jogo.css
│   ├── jogo.js
│   └── ufsm.json         # Prédios/ruas reais (OpenStreetMap)
├── scripts/
│   ├── fetch_ufsm.py     # Regenera jogo/ufsm.json
│   ├── fetch_ibge.py     # Regenera mapa/ (limite e ruas do IBGE)
│   └── aplicar_sugestao.py  # Aplica a sugestão de uma issue ao dados.json
└── .github/workflows/    # Deploy automático no GitHub Pages
```

## 🤝 Contribuindo

Faça um fork, edite o `dados.json` e abra um Pull Request — ou, se tiver acesso ao
repositório, edite direto pelo botão *"Edit"* no GitHub. Toda ajuda é bem-vinda! 💚
