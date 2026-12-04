// Buscador de cartas de la web, para Cloudflare Workers. Hace lo mismo que buscador.py:
// busca la carta en TCGplayer, MasterSet y las tiendas de "tiendas_cartas" y compara.
// Si cambias buscador.py, cartas.py o "tiendas_cartas" en tiendas.yaml, cambia esto también.
//
//   GET /?q=Dhelmise 091/084&idioma=en

const TIENDAS = [
  { nombre: 'MercadoTCG', tipo: 'mercadotcg', url: 'https://mercadotcg.pe' },
  { nombre: 'Dungeon Collector', tipo: 'dungeon', url: 'https://dungeoncollector.pe' },
  { nombre: 'Cartón Fino', tipo: 'woocommerce', url: 'https://cartonfino.pe' },
  { nombre: 'OkamiDex', tipo: 'woocommerce', url: 'https://okamidex.pe' },
  { nombre: 'TCG House', tipo: 'woocommerce', url: 'https://tcghouseperu.com' },
];

// Solo estas páginas pueden llamar al buscador desde un navegador.
const ORIGENES = ['https://shouter4.github.io', 'http://localhost:8790'];

const CABECERAS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept-Language': 'es-PE,es;q=0.9',
};
const TCG_API = 'https://mp-search-api.tcgplayer.com/v1/search/request';
const MASTERSET_CATALOGO = 'https://masterset.pe/catalog';
const MASTERSET_BUSCAR = 'https://masterset.pe/api/catalog/paginate';
const VEREDICTOS = [
  [0.85, 'buen_precio', 'Buen precio'],
  [1.10, 'justo', 'Precio justo'],
  [1.50, 'caro', 'Caro'],
  [Infinity, 'muy_caro', 'Muy caro'],
];
const IDIOMA_TEXTO = [
  ['ja', ['japones', 'japonesa', 'japanese', 'jp', 'jap']],
  ['en', ['ingles', 'english', 'eng']],
  ['es', ['espanol', 'spanish', 'esp']],
];

/* ---------------- Texto ---------------- */
const normalizar = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' };
const sinEntidades = s => String(s ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (todo, e) => {
  if (e[0] !== '#') return ENTIDADES[e.toLowerCase()] ?? todo;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n <= 0x10ffff ? String.fromCodePoint(n) : todo;
});
const RE_NUMERO = /^([a-z]*)0*(\d+)(?:\/([a-z]*)0*(\d+))?$/i;
const num = x => (x === null || x === undefined || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
const redondear = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const tres = n => String(n).padStart(3, '0');

// "GG05/GG70" -> [['gg', 5], ['gg', 70]]
function numeroDe(cod) {
  const m = RE_NUMERO.exec(String(cod ?? '').trim().replace(/ /g, ''));
  if (!m) return [null, null];
  return [[m[1].toLowerCase(), +m[2]], m[4] ? [(m[3] || '').toLowerCase(), +m[4]] : null];
}
const mismoNumero = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

// "Bulbasaur 064/063" -> { base: 'Bulbasaur', numero: ['', 64], total: ['', 63] }
function partesCarta(nombre) {
  const s = String(nombre ?? '').trim();
  const i = s.lastIndexOf(' ');
  if (i < 1) return null;
  const [numero, total] = numeroDe(s.slice(i + 1));
  return numero ? { base: s.slice(0, i), numero, total } : null;
}
const mismoNombre = (base, nombre) => ` ${normalizar(nombre)} `.includes(` ${normalizar(base)} `);
const idiomaEn = texto => {
  const palabras = new Set(normalizar(texto).split(' '));
  return IDIOMA_TEXTO.find(([, claves]) => claves.some(c => palabras.has(c)))?.[0] ?? null;
};

/* ---------------- Red ---------------- */
async function pedir(url, opciones = {}) {
  const r = await fetch(url, { ...opciones, headers: { ...CABECERAS, ...opciones.headers }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${new URL(url).host}`);
  return r;
}
// Dentro de una búsqueda, cada URL se pide una sola vez (varias versiones preguntan lo mismo).
const lector = () => {
  const memo = new Map();
  return (url, params) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
    if (!memo.has(u.href)) memo.set(u.href, pedir(u.href).then(r => r.json()));
    return memo.get(u.href);
  };
};

/* ---------------- TCGplayer y MasterSet ---------------- */
async function tcgplayer(q) {
  const cuerpo = {
    algorithm: 'sales_synonym_v2', from: 0, size: 50,
    filters: { term: { productLineName: ['pokemon', 'pokemon-japan'] }, range: {}, match: {} },
    listingSearch: { context: { cart: {} }, filters: {
      term: { sellerStatus: 'Live', channelId: 0 }, range: { quantity: { gte: 1 } },
      exclude: { channelExclusion: 0 } } },
    context: { cart: {}, shippingCountry: 'US' }, settings: { useFuzzySearch: true }, sort: {},
  };
  const r = await pedir(`${TCG_API}?${new URLSearchParams({ q, isList: 'false' })}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  return (await r.json()).results[0].results;
}

async function versionesTcgplayer(base, numero, total, idioma) {
  const linea = idioma === 'ja' ? 'Pokemon Japan' : 'Pokemon';
  const vistos = new Set(), out = [];
  // También se busca con el número a 3 cifras y solo por nombre (ver buscador.py).
  for (const q of new Set([`${base} ${numero[1]}`, `${base} ${tres(numero[1])}`, base])) {
    for (const x of await tcgplayer(q)) {
      const pid = String(Math.trunc(x.productId));
      const [n, tot] = numeroDe(x.customAttributes?.number);
      const nombre = String(x.productName || '').replace(/\s*-\s*[\w/]+$/, '');
      if (vistos.has(pid) || x.productLineName !== linea || !mismoNumero(n, numero)
          || (total && tot && tot[1] !== total[1]) || !mismoNombre(base, nombre)) continue;
      vistos.add(pid);
      out.push({ tcgplayer_id: pid, tcg_nombre: x.productName, tcg_set: x.setName, tcg_linea: linea,
        rareza: x.rarityName, numero: x.customAttributes?.number,
        mercado_usd: x.marketPrice ?? null, minimo_usd: x.lowestPrice ?? null,
        tcg_listados: Math.trunc(x.totalListings || 0), tcg_url: `https://www.tcgplayer.com/product/${pid}`,
        imagen: `https://tcgplayer-cdn.tcgplayer.com/product/${pid}_in_400x400.jpg` });
    }
  }
  return out.sort((a, b) => b.tcg_listados - a.tcg_listados).slice(0, 4);
}

async function masterset(base, numero, total, idioma, tcgIds) {
  const inicio = await pedir(MASTERSET_CATALOGO);   // deja las cookies de sesión y XSRF
  const cookies = inicio.headers.getSetCookie().map(c => c.split(';')[0]);
  const xsrf = cookies.find(c => c.startsWith('XSRF-TOKEN='));
  const r = await pedir(MASTERSET_BUSCAR, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Cookie: cookies.join('; '),
      'X-Xsrf-Token': xsrf ? decodeURIComponent(xsrf.slice('XSRF-TOKEN='.length)) : '' },
    body: JSON.stringify({ searchValue: `${base} ${numero[1]}`, take: 60, skip: 0 }),
  });
  const out = [];
  for (const c of (await r.json()).data || []) {
    const lengua = String(c.language?.code || '').split('-')[0];
    const nombre = c.fullname || c.name || '';
    const p = partesCarta(nombre);
    const mismo = tcgIds.size ? tcgIds.has(String(c.tcgplayer_id || ''))
      : p && mismoNumero(p.numero, numero) && (!total || !p.total || p.total[1] === total[1]) && mismoNombre(base, p.base);
    if (!mismo || (idioma && lengua !== idioma) || !c.items_count || c.min_price === null || c.min_price === undefined) continue;
    out.push({ tienda: 'MasterSet', precio: num(c.min_price), stock: true,
      url: `https://www.masterset.pe/card/${c.id}`, masterset_id: c.id, ofertas: c.items_count || 1,
      tcgplayer_id: String(c.tcgplayer_id || ''), detalle: `${nombre} · ${c.expansion?.name || ''}`.replace(/^[ ·]+|[ ·]+$/g, '') });
  }
  return out;
}

/* ---------------- Tiendas ---------------- */
const ADAPTADORES = {
  async woocommerce(leer, t, base, numero, totales, idioma) {
    const lista = await leer(`${t.url}/wp-json/wc/store/v1/products`, { search: base, per_page: 100 });
    const [pref, n] = numero;
    const patron = new RegExp(`(^| )${pref}0*${n}` + (totales.size ? ` [a-z]*0*(${[...totales].join('|')})( |$)` : '( |$)'));
    const out = [];
    for (const p of lista) {
      const nombre = sinEntidades(p.name);
      if (!mismoNombre(base, nombre) || !patron.test(normalizar(nombre))) continue;
      if (!totales.size && !new RegExp(`\\b0*${n}\\s*/`).test(nombre)) continue;
      const cats = (p.categories || []).map(c => `${c.slug || ''} ${c.name || ''}`).join(' ');
      const idi = idiomaEn(`${nombre} ${cats.replace(/-/g, ' ')}`);
      if (idioma && idi && idi !== idioma) continue;
      const precio = (num(p.prices?.price) || 0) / 10 ** Math.trunc(p.prices?.currency_minor_unit || 0);
      out.push({ nombre, url: p.permalink, precio: precio || null, stock: !!p.is_in_stock && precio > 0 });
    }
    return out;
  },
  async mercadotcg(leer, t, base, numero, totales, idioma) {
    const out = [];
    for (let pagina = 1; pagina <= 5; pagina++) {
      const d = await leer(`${t.url}/api/tienda/productos`, { page: pagina, limit: 50, search: base, tipo: 'todos' });
      for (const p of d.productos || []) {
        if (p.juego !== 'Pokemon' || !mismoNombre(base, p.nombre)) continue;
        let [n, tot] = numeroDe(p.codigoCarta);
        tot = tot || numeroDe(p.totalCartasSet)[0];
        if (!mismoNumero(n, numero) || (totales.size && tot && !totales.has(tot[1]))) continue;
        const ids = (p.idiomas || []).map(i => (['ja', 'en', 'es'].includes(i.toLowerCase()) ? i.toLowerCase() : idiomaEn(i))).filter(Boolean);
        if (idioma && ids.length && !ids.includes(idioma)) continue;
        const q = new URLSearchParams(['nombre', 'juego', 'expansion', 'rareza', 'codigoCarta'].map(k => [k, p[k] || '']));
        out.push({ nombre: `${p.nombre} ${p.codigoCarta} · ${p.expansion}`, url: `${t.url}/producto.html?${q}`,
          precio: num(p.precioMinimo), stock: true, ofertas: p.vendedoresCount || 1 });
      }
      if (!d.hasMore) break;
    }
    return out;
  },
  async dungeon(leer, t, base, numero, totales, idioma) {
    const d = await leer(`${t.url}/api/search/global`, { q: base, filter: 'all', limit: 100 });
    const out = [];
    for (const r of d.results || []) {
      const meta = r.metadata || {};
      if (r.type !== 'SINGLE_CARD' || r.tcg !== 'POKEMON' || !mismoNombre(base, r.title)) continue;
      const id = meta.cardExternalId || '', guion = id.lastIndexOf('-');
      const setId = id.slice(0, Math.max(guion, 0)), cod = id.slice(guion + 1);
      if (!mismoNumero(numeroDe(cod)[0], numero)) continue;
      const lengua = String(meta.language || '').toLowerCase().replace('jp', 'ja');
      if (idioma && lengua && lengua !== idioma) continue;
      if (totales.size && !totales.has(await totalDelSet(leer, setId))) continue;  // mismo número pero otro set
      out.push({ nombre: `${r.title} ${cod} · ${r.expansion}`, url: `${t.url}/pe/pokemon/publicaciones/${meta.slug}`,
        precio: num(r.price), stock: (r.quantity || 0) > 0 });
    }
    return out;
  },
};

async function totalDelSet(leer, setId) {
  for (const lengua of ['en', 'ja']) {
    try {
      const oficial = (await leer(`https://api.tcgdex.net/v2/${lengua}/sets/${encodeURIComponent(setId)}`)).cardCount?.official;
      if (oficial) return Math.trunc(oficial);
    } catch { /* ese set no está en este idioma */ }
  }
  return null;
}

async function enOtrasTiendas(leer, carta, fallidas) {
  const p = partesCarta(carta.nombre);
  if (!p) return [];
  const totales = new Set(p.total ? [p.total[1]] : []);
  const [numTcg, totalTcg] = numeroDe(String(carta.tcg_nombre || '').split(' ').pop());
  if (totalTcg && numTcg && numTcg[1] === p.numero[1]) totales.add(totalTcg[1]);
  const resultados = await Promise.all(TIENDAS.map(async t => {
    let hallados;
    try { hallados = await ADAPTADORES[t.tipo](leer, t, p.base, p.numero, totales, carta.idioma); }
    catch { fallidas.add(t.nombre); return null; }  // una tienda caída no frena las demás
    if (!hallados.length) return null;
    const disp = hallados.filter(h => h.stock && h.precio);
    const mejor = disp.length ? disp.reduce((m, h) => (h.precio < m.precio ? h : m)) : hallados[0];
    return { tienda: t.nombre, precio: disp.length ? mejor.precio : null, url: mejor.url, stock: disp.length > 0,
      ofertas: disp.reduce((s, h) => s + (h.ofertas || 1), 0), detalle: mejor.nombre };
  }));
  return resultados.filter(Boolean).sort(porDisponibleYPrecio);
}
const porDisponibleYPrecio = (a, b) => (!a.stock - !b.stock) || ((a.precio || 0) - (b.precio || 0));

/* ---------------- Búsqueda ---------------- */
async function tipoCambio() {
  try { return Number((await (await pedir('https://open.er-api.com/v6/latest/USD')).json()).rates.PEN) || 3.75; }
  catch { return 3.75; }
}

function veredicto(precio, mercadoPen) {
  if (precio === null) return { veredicto: 'sin_oferta', veredicto_txt: 'Sin ofertas en Perú', ratio: null, dif: null };
  if (!mercadoPen) return { veredicto: 'sin_ref', veredicto_txt: 'Sin precio en TCGplayer', ratio: null, dif: null };
  const ratio = precio / mercadoPen;
  const [, clave, txt] = VEREDICTOS.find(([limite]) => ratio <= limite);
  return { veredicto: clave, veredicto_txt: txt, ratio: redondear(ratio, 3), dif: redondear(precio - mercadoPen) };
}

async function buscar(texto, idioma = 'en') {
  texto = String(texto || '').split(/\s+/).filter(Boolean).join(' ').slice(0, 80);
  if (!['en', 'ja', 'es'].includes(idioma)) idioma = 'en';
  const partes = partesCarta(texto);
  if (!partes) return { error: 'Escribe el nombre y el número de la carta, por ejemplo: Dhelmise 091/084' };
  const { base, numero, total } = partes;
  const fallidas = new Set(), leer = lector();
  const tc = await tipoCambio();
  let versiones = [];
  try { versiones = await versionesTcgplayer(base, numero, total, idioma); }
  catch { fallidas.add('TCGplayer'); }
  let ms = [];
  try { ms = await masterset(base, numero, total, idioma, new Set(versiones.map(v => v.tcgplayer_id))); }
  catch { fallidas.add('MasterSet'); }
  if (!versiones.length) {  // sin TCGplayer igual se muestran las ofertas de Perú
    versiones = [{ tcgplayer_id: null, tcg_nombre: null, tcg_set: null, mercado_usd: null,
      numero: `${numero[0]}${numero[1]}` + (total ? `/${total[0]}${total[1]}` : '') }];
  }
  for (const v of versiones) {
    const tot = numeroDe(v.numero)[1] || total;
    const nombre = `${base} ${numero[0]}${tres(numero[1])}` + (tot ? `/${tot[0]}${tres(tot[1])}` : '');
    const enMasterset = ms.filter(o => !v.tcgplayer_id || o.tcgplayer_id === v.tcgplayer_id)
      .sort((a, b) => a.precio - b.precio).slice(0, 1);
    const otras = await enOtrasTiendas(leer, { nombre, idioma, tcg_nombre: v.tcg_nombre }, fallidas);
    Object.assign(v, { nombre, idioma, mercado_pen: v.mercado_usd ? redondear(v.mercado_usd * tc) : null,
      peru: [...enMasterset, ...otras].sort(porDisponibleYPrecio) });
    const disp = v.peru.filter(o => o.stock && o.precio);
    const mejor = disp.length ? disp.reduce((m, o) => (o.precio < m.precio ? o : m)) : null;
    Object.assign(v, { mejor_tienda: mejor?.tienda ?? null, mejor_precio: mejor?.precio ?? null },
      veredicto(mejor?.precio ?? null, v.mercado_pen), { masterset_id: v.peru.find(o => o.masterset_id)?.masterset_id ?? null });
  }
  return { consulta: texto, idioma, usd_pen: tc, versiones, fallidas: [...fallidas] };
}

// Memoria corta para no repetir las mismas consultas a las tiendas (dura lo que viva el Worker).
const CACHE = new Map(), VIGENCIA = 15 * 60e3;

export default {
  async fetch(request) {
    const origen = request.headers.get('Origin');
    const cabeceras = { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin',
      ...(ORIGENES.includes(origen) ? { 'Access-Control-Allow-Origin': origen } : {}) };
    const responder = (obj, estado = 200) => new Response(JSON.stringify(obj), { status: estado, headers: cabeceras });
    if (request.method !== 'GET') return responder({ error: 'Solo GET' }, 405);
    if (origen && !ORIGENES.includes(origen)) return responder({ error: 'Origen no permitido' }, 403);
    const url = new URL(request.url);
    const q = url.searchParams.get('q') || '', idioma = url.searchParams.get('idioma') || 'en';
    const clave = `${idioma}|${normalizar(q)}`;
    const guardada = CACHE.get(clave);
    if (guardada && Date.now() - guardada.t < VIGENCIA) return responder(guardada.r);
    try {
      const r = await buscar(q, idioma);
      if (r.error) return responder(r, 400);
      if (!r.fallidas.length) {
        if (CACHE.size >= 200) CACHE.delete(CACHE.keys().next().value);
        CACHE.set(clave, { t: Date.now(), r });
      }
      return responder(r);
    } catch (ex) {
      console.error(ex);
      return responder({ error: 'No se pudo buscar. Intenta de nuevo en un momento.' }, 502);
    }
  },
};
