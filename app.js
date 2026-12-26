(function () {
  "use strict";

  const REPOSITORIO = "https://github.com/camobi-top/site";

  const estado = {
    busca: "",
    categoriasAtivas: new Set(),
    locais: [],
    categorias: [],
    marcadores: {}, // id -> L.Marker
  };

  let mapa = null;
  let camadaMarcadores = null;

  async function init() {
    try {
      const resposta = await fetch("dados.json");
      if (!resposta.ok) throw new Error("Falha ao carregar dados.json");
      const dados = await resposta.json();

      estado.locais = dados.locais;
      estado.categorias = dados.categorias;
      dados.categorias.forEach((c) => estado.categoriasAtivas.add(c.id));

      montarMapa(dados.centro);
      desenharBase();
      montarSugestao();
      montarFiltros();
      montarMarcadores();
      aplicarFiltros();
    } catch (erro) {
      document.getElementById("mapa").innerHTML =
        '<div style="padding:30px;color:#b91c1c;font-size:15px">' +
        "Não foi possível carregar os dados. Verifique se <code>dados.json</code> existe." +
        "</div>";
      console.error(erro);
    }
  }

  function montarMapa(centro) {
    mapa = L.map("mapa", { zoomControl: true }).setView(
      [centro.lat, centro.lng],
      centro.zoom || 14
    );

    // Mantém o mapa restrito ao distrito do Camobi
    const limitesCamobi = L.latLngBounds(
      [-29.736, -53.756], // sudoeste
      [-29.690, -53.668]  // nordeste
    ).pad(0.05); // folga mínima
    mapa.setMaxBounds(limitesCamobi);
    mapa.options.maxBoundsViscosity = 1.0;
    mapa.setMinZoom(13);
    mapa.setMaxZoom(18);

    mapa.attributionControl.addAttribution(
      'Base: <a href="https://www.ibge.gov.br/" target="_blank" rel="noopener">IBGE</a>, Censo 2022 (adaptado)'
    );

    camadaMarcadores = L.layerGroup().addTo(mapa);
  }

  // ---------- mapa base (dados do IBGE, sem tiles externos) ----------
  async function carregarGeo(caminho) {
    const resp = await fetch(caminho);
    if (!resp.ok) throw new Error("Falha ao carregar " + caminho);
    return resp.json();
  }

  async function desenharBase() {
    try {
      const [limite, ruas] = await Promise.all([
        carregarGeo("mapa/limite.geojson"),
        carregarGeo("mapa/ruas.geojson"),
      ]);
      const renderer = L.canvas({ padding: 0.3 });
      const camada = (dados, style, filter) =>
        L.geoJSON(dados, { style, filter, renderer, interactive: false }).addTo(mapa);

      camada(limite, { stroke: false, fillColor: "#f7f5ee", fillOpacity: 1 });

      // Cada rua é desenhada duas vezes: borda escura embaixo, miolo claro em cima.
      const noBairro = (f) => f.properties.camobi;
      const camadas = [
        { l: camada(ruas, { color: "#c3d0c7" }, (f) => !noBairro(f)), extra: 0 },
        { l: camada(ruas, { color: "#c9c3b4" }, noBairro), extra: 2 },
        { l: camada(ruas, { color: "#ffffff" }, (f) => noBairro(f) && !viaPrincipal(f)), extra: 0 },
        { l: camada(ruas, { color: "#fbd98a" }, (f) => noBairro(f) && viaPrincipal(f)), extra: 0 },
      ];
      const ajustarLarguras = () =>
        camadas.forEach(({ l, extra }) =>
          l.setStyle((f) => ({ weight: larguraDaRua(f, mapa.getZoom()) + extra }))
        );
      mapa.on("zoomend", ajustarLarguras);
      ajustarLarguras();

      camada(limite, { color: "#2f855a", weight: 2.5, dashArray: "7 5", fill: false });

      const rotulos = L.layerGroup().addTo(mapa);
      const comNome = ruas.features.filter((f) => noBairro(f) && f.properties.nome);
      const rotular = () => rotularRuas(comNome, rotulos);
      mapa.on("moveend", rotular);
      rotular();
    } catch (erro) {
      console.error("Não foi possível desenhar o mapa base", erro);
    }
  }

  function viaPrincipal(f) {
    return /^(Avenida|Rodovia)|\bRSC\b/.test(f.properties.nome);
  }

  function larguraDaRua(f, zoom) {
    const base = { 13: 1, 14: 2, 15: 4, 16: 7, 17: 11, 18: 16 }[Math.min(zoom, 18)] || 1;
    return viaPrincipal(f) ? base * 1.5 + 1 : base;
  }

  // Escreve o nome de cada rua no seu trecho reto mais longo visível, sem sobrepor.
  function rotularRuas(ruas, camada) {
    camada.clearLayers();
    const zoom = mapa.getZoom();
    if (zoom < 14) return;

    const tela = mapa.getSize();
    const ocupados = [];
    const candidatos = [];

    ruas.forEach((f) => {
      const principal = viaPrincipal(f);
      if (zoom < 16 && !principal) return;
      const largura = f.properties.nome.length * 6.2;
      let melhor = null;

      f.geometry.coordinates.forEach((linha) => {
        const pts = linha.map(([lng, lat]) => mapa.latLngToContainerPoint([lat, lng]));
        // Estende o trecho enquanto ele continuar praticamente reto.
        for (let i = 0; i < pts.length - 1; i++) {
          let percorrido = 0;
          for (let j = i + 1; j < pts.length; j++) {
            percorrido += pts[j].distanceTo(pts[j - 1]);
            const reta = pts[i].distanceTo(pts[j]);
            if (reta < percorrido * 0.995) break;
            const meio = pts[i].add(pts[j]).divideBy(2);
            const visivel =
              meio.x > 0 && meio.y > 0 && meio.x < tela.x && meio.y < tela.y;
            if (visivel && (!melhor || reta > melhor.reta)) {
              melhor = { reta, meio, a: pts[i], b: pts[j] };
            }
          }
        }
      });

      if (melhor && melhor.reta >= largura * 0.8) {
        candidatos.push({ nome: f.properties.nome, largura, principal, ...melhor });
      }
    });

    candidatos.sort((x, y) => y.principal - x.principal || y.reta - x.reta);
    candidatos.forEach((c) => {
      let angulo = Math.atan2(c.b.y - c.a.y, c.b.x - c.a.x);
      if (angulo > Math.PI / 2) angulo -= Math.PI;
      if (angulo <= -Math.PI / 2) angulo += Math.PI;

      // Aproxima o texto inclinado por pontos ao longo dele para testar colisões.
      const amostras = [];
      const passos = Math.ceil(c.largura / 12);
      for (let k = 0; k <= passos; k++) {
        const d = (k / passos - 0.5) * c.largura;
        amostras.push(L.point(c.meio.x + d * Math.cos(angulo), c.meio.y + d * Math.sin(angulo)));
      }
      if (amostras.some((p) => ocupados.some((o) => o.distanceTo(p) < 14))) return;
      ocupados.push(...amostras);

      L.marker(mapa.containerPointToLatLng(c.meio), {
        interactive: false,
        keyboard: false,
        zIndexOffset: -10000, // sempre atrás dos pinos
        icon: L.divIcon({
          className: "rotulo-rua",
          html: `<span style="transform:translate(-50%,-50%) rotate(${angulo}rad)">${escapeHtml(c.nome)}</span>`,
          iconSize: [0, 0],
        }),
      }).addTo(camada);
    });
  }

  // ---------- sugestões da comunidade ----------
  function montarSugestao() {
    const botao = document.getElementById("sugerir");
    const aviso = document.getElementById("aviso-sugestao");
    const alternar = (ativo) => {
      botao.setAttribute("aria-pressed", String(ativo));
      aviso.hidden = !ativo;
      mapa.getContainer().classList.toggle("sugerindo", ativo);
      mapa.off("click", abrirFormulario);
      if (ativo) mapa.on("click", abrirFormulario);
    };

    function abrirFormulario(e) {
      alternar(false);
      const form = document.createElement("form");
      form.className = "popup form-sugestao";
      form.innerHTML =
        "<h3>Adicionar ao mapa</h3>" +
        '<label>Categoria<select name="categoria">' +
        estado.categorias
          .map((c) => `<option value="${escapeAttr(c.id)}">${c.emoji} ${escapeHtml(c.nome)}</option>`)
          .join("") +
        "</select></label>" +
        '<label><span class="rotulo-nome"></span><input name="nome" required maxlength="80" /></label>' +
        '<label>Descrição<textarea name="descricao" rows="2" maxlength="300"></textarea></label>' +
        '<fieldset class="so-lugar">' +
        '<label>Produtos, separados por vírgula<input name="produtos" maxlength="500" placeholder="mel, queijo, hortaliças" /></label>' +
        '<label>Endereço<input name="endereco" maxlength="120" /></label>' +
        '<label>Horário<input name="horario" maxlength="80" /></label>' +
        "</fieldset>" +
        '<button type="submit">Continuar no GitHub</button>' +
        "<small>Abre uma sugestão pública para revisão. Precisa de conta no GitHub.</small>";

      // Buracos e alagamentos não têm produtos, endereço nem horário.
      const ajustarCampos = () => {
        const cat = estado.categorias.find((c) => c.id === form.elements.categoria.value);
        const alerta = cat.tipo === "alerta";
        const soLugar = form.querySelector(".so-lugar");
        soLugar.hidden = soLugar.disabled = alerta; // desativado não entra no FormData
        form.querySelector(".rotulo-nome").textContent = alerta
          ? "Rua e ponto de referência"
          : "Nome";
      };
      form.elements.categoria.addEventListener("change", ajustarCampos);
      ajustarCampos();

      form.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const campos = Object.fromEntries(new FormData(form));
        const local = { ...campos, produtos: [campos.produtos || ""], ...e.latlng };
        window.open(linkDoFormulario(local), "_blank", "noopener");
        mapa.closePopup();
      });
      L.popup({ maxHeight: mapa.getSize().y - 50 }).setLatLng(e.latlng).setContent(form).openOn(mapa);
    }

    botao.addEventListener("click", () =>
      alternar(botao.getAttribute("aria-pressed") !== "true")
    );
  }

  // Abre o formulário .github/ISSUE_TEMPLATE/lugar.yml já preenchido.
  function linkDoFormulario(local, corrigir, resolvido) {
    const campos = {
      template: "lugar.yml",
      title: "[lugar] " + local.nome,
      nome: local.nome,
      categoria: local.categoria,
      coordenadas: local.lat.toFixed(6) + ", " + local.lng.toFixed(6),
      descricao: local.descricao,
      produtos: (local.produtos || []).join(", "),
      endereco: local.endereco,
      horario: local.horario,
      ...local.links,
      corrigir,
      resolvido,
    };
    const preenchidos = Object.entries(campos).filter(([, valor]) => valor);
    return REPOSITORIO + "/issues/new?" + new URLSearchParams(preenchidos);
  }

  function montarFiltros() {
    const cont = document.getElementById("filtros");
    cont.innerHTML = "";

    estado.categorias.forEach((cat) => {
      const qtd = estado.locais.filter((l) => l.categoria === cat.id).length;

      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip ativo";
      chip.dataset.cat = cat.id;
      chip.innerHTML =
        `<span>${cat.emoji}</span> ${cat.nome} <span class="qtd">${qtd}</span>`;

      chip.addEventListener("click", () => {
        if (estado.categoriasAtivas.has(cat.id)) {
          estado.categoriasAtivas.delete(cat.id);
        } else {
          estado.categoriasAtivas.add(cat.id);
        }
        atualizarChips();
        aplicarFiltros();
      });

      cont.appendChild(chip);
    });
  }

  function atualizarChips() {
    document.querySelectorAll(".chip").forEach((chip) => {
      const ativo = estado.categoriasAtivas.has(chip.dataset.cat);
      chip.classList.toggle("ativo", ativo);
      chip.classList.toggle("inativo", !ativo);
    });
  }

  function icone(categoria, emoji) {
    return L.divIcon({
      className: "pin-wrap",
      html: `<div class="pin ${categoria.tipo === "alerta" ? "pin-alerta" : ""}" style="--cor:${categoria.cor}"><span>${emoji}</span></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 30],
      popupAnchor: [0, -28],
    });
  }

  function montarMarcadores() {
    camadaMarcadores.clearLayers();
    estado.marcadores = {};

    const porCategoria = {};
    estado.categorias.forEach((c) => (porCategoria[c.id] = c));

    estado.locais.forEach((local) => {
      const cat = porCategoria[local.categoria] || {
        cor: "#6b7280",
        emoji: "📍",
        nome: "Outros",
      };

      const marcador = L.marker([local.lat, local.lng], {
        icon: icone(cat, cat.emoji),
      });

      marcador.bindPopup(conteudoPopup(local, cat));
      marcador.on("click", () => destacarNaLista(local.id));
      marcador.addTo(camadaMarcadores);
      estado.marcadores[local.id] = marcador;
    });
  }

  function conteudoPopup(local, cat) {
    let html = '<div class="popup">';

    html += `<span class="badge">${cat.emoji} ${cat.nome}</span>`;
    html += `<h3>${escapeHtml(local.nome)}</h3>`;

    if (local.descricao) {
      html += `<p class="desc">${escapeHtml(local.descricao)}</p>`;
    }

    if (local.produtos && local.produtos.length) {
      html +=
        '<ul class="produtos" aria-label="Produtos">' +
        local.produtos.map((p) => `<li>${escapeHtml(p)}</li>`).join("") +
        "</ul>";
    }

    if (cat.tipo === "alerta" && local.data) {
      const data = local.data.split("-").reverse().join("/");
      html += `<div class="linha"><span class="icone">🗓️</span><span>Registrado em ${escapeHtml(data)}</span></div>`;
    }

    if (local.endereco) {
      html += `<div class="linha"><span class="icone">📍</span><span>${escapeHtml(local.endereco)}</span></div>`;
    }

    if (local.horario) {
      html += `<div class="linha"><span class="icone">🕒</span><span>${escapeHtml(local.horario)}</span></div>`;
    }

    if (local.links && Object.keys(local.links).length) {
      html += '<div class="links">';
      const rotulos = {
        site: "🌐 Site",
        instagram: "📸 Instagram",
        whatsapp: "💬 WhatsApp",
      };
      for (const [chave, url] of Object.entries(local.links)) {
        if (!url) continue;
        html += `<a href="${escapeAttr(url)}" target="_blank" rel="noopener">${
          rotulos[chave] || chave
        }</a>`;
      }
      html += "</div>";
    }

    html += `<a class="corrigir" href="${escapeAttr(linkDoFormulario(local, local.id))}" target="_blank" rel="noopener">Sugerir correção</a>`;
    if (cat.tipo === "alerta") {
      html += `<a class="corrigir" href="${escapeAttr(linkDoFormulario(local, local.id, "sim"))}" target="_blank" rel="noopener">Já foi resolvido</a>`;
    }
    html += "</div>";
    return html;
  }

  function montarLista() {
    const lista = document.getElementById("lista");
    lista.innerHTML = "";

    const visiveis = estado.locais.filter((local) => localVisivel(local));

    if (!visiveis.length) {
      lista.innerHTML = '<li class="vazio">Nenhum lugar encontrado.</li>';
      return;
    }

    visiveis.forEach((local) => {
      const cat = estado.categorias.find((c) => c.id === local.categoria) || {
        emoji: "📍",
        nome: "Outros",
      };

      const li = document.createElement("li");
      li.className = "item";
      li.dataset.id = local.id;

      const meta = [cat.nome, local.horario].filter(Boolean).join(" · ");

      li.innerHTML =
        `<span class="emoji">${cat.emoji}</span>` +
        '<span class="corpo">' +
        `<span class="nome">${escapeHtml(local.nome)}</span>` +
        `<span class="meta">${escapeHtml(meta)}</span>` +
        "</span>";

      li.addEventListener("click", () => focarLocal(local.id));
      lista.appendChild(li);
    });
  }

  function focarLocal(id) {
    const local = estado.locais.find((l) => l.id === id);
    const marcador = estado.marcadores[id];
    if (!local || !marcador || !mapa) return;

    mapa.flyTo([local.lat, local.lng], Math.max(mapa.getZoom(), 16), {
      duration: 0.6,
    });
    setTimeout(() => marcador.openPopup(), 400);
    destacarNaLista(id);
  }

  function destacarNaLista(id) {
    document.querySelectorAll(".item").forEach((el) => {
      el.classList.toggle("selecionado", el.dataset.id === id);
    });
  }

  function localVisivel(local) {
    if (!estado.categoriasAtivas.has(local.categoria)) return false;

    if (estado.busca) {
      const alvo = [local.nome, local.descricao, ...(local.produtos || [])]
        .join(" ")
        .toLowerCase();
      if (!alvo.includes(estado.busca)) return false;
    }
    return true;
  }

  function aplicarFiltros() {
    // Lista
    montarLista();

    // Contador
    const total = estado.locais.filter((l) => localVisivel(l)).length;
    document.getElementById("contador").textContent = `${total} ${
      total === 1 ? "registro" : "registros"
    }`;

    // Marcadores no mapa
    estado.locais.forEach((local) => {
      const marcador = estado.marcadores[local.id];
      if (!marcador) return;
      if (localVisivel(local)) {
        marcador.addTo(camadaMarcadores);
      } else {
        camadaMarcadores.removeLayer(marcador);
      }
    });
  }

  // ---------- utilidades ----------
  function escapeHtml(texto) {
    return String(texto)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function escapeAttr(texto) {
    return escapeHtml(texto).replace(/"/g, "&quot;");
  }

  // ---------- eventos ----------
  document.getElementById("busca").addEventListener("input", (e) => {
    estado.busca = e.target.value.trim().toLowerCase();
    aplicarFiltros();
  });

  document.addEventListener("DOMContentLoaded", init);
})();
