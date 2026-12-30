// Nuvio Kids: add-on familiar para Nuvio (Cloudflare Workers).
// Un título pasa solo si un adulto lo aprobó, o si las recomendaciones están encendidas y su
// clasificación oficial de EE. UU. está dentro del límite. Ante cualquier duda, no muestra nada.
//
// Necesita tres cosas en Cloudflare:
//   LISTA           -> KV namespace (binding)
//   ADMIN_PASSWORD  -> secreto, mínimo 12 caracteres
//   TMDB_KEY        -> secreto, clave gratis de TMDB (sin ella solo funciona la lista aprobada)

const CINEMETA = 'https://v3-cinemeta.strem.io';
const TMDB = 'https://api.themoviedb.org/3';
const TIPOS = ['movie', 'series'];
const MIN_CLAVE = 12;
const MAX_INTENTOS = 5;
const BLOQUEO_SEG = 15 * 60;
const SESION_SEG = 30 * 60;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const esId = (id) => typeof id === 'string' && /^tt\d{5,10}$/.test(id);

async function hmac(clave, texto) {
  const k = await crypto.subtle.importKey('raw', enc.encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(texto)));
}

// Compara resúmenes del mismo largo, sin cortar antes de tiempo.
async function iguales(a, b) {
  const [x, y] = await Promise.all([hmac('cmp', String(a)), hmac('cmp', String(b))]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

async function leer(env) {
  let c = await env.LISTA.get('config', 'json');
  if (!c) {
    c = { token: hex(crypto.getRandomValues(new Uint8Array(16))), titulos: [], fuentes: [] };
    await env.LISTA.put('config', JSON.stringify(c));
  }
  c.auto = c.auto || { activo: true, max: 2 };
  c.bloqueados = c.bloqueados || [];
  return c;
}
const guardar = (env, c) => env.LISTA.put('config', JSON.stringify(c));

async function traer(url, cache) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(9000), ...(cache ? { cf: { cacheTtl: cache, cacheEverything: true } } : {}) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
const publico = (obj) => json(obj, 200, { 'access-control-allow-origin': '*' });

/* ---------- Clasificación oficial (TMDB) ---------- */

// 0 = niños, 1 = familia (PG), 2 = PG-13, 9 = nunca.
// En series el tope es TV-PG: TV-14 ya no es programación familiar.
const NIVEL = {
  movie: { G: 0, PG: 1, 'PG-13': 2, R: 9, 'NC-17': 9 },
  series: { 'TV-Y': 0, 'TV-Y7': 0, 'TV-Y7-FV': 0, 'TV-G': 0, 'TV-PG': 1, 'TV-14': 9, 'TV-MA': 9 },
};
const TERROR = 27;
const CRIMEN = 80;
const NO_FAMILIAR = [10763, 10764, 10766, 10767]; // noticias, reality, novelas, talk shows

const FILAS = [
  { id: 'ninos-peliculas-g', tipo: 'movie', nivel: 0, nombre: 'Para niños', q: { certification: 'G', with_genres: '16|10751' } },
  { id: 'ninos-peliculas-pg', tipo: 'movie', nivel: 1, nombre: 'Para la familia', q: { certification: 'PG', with_genres: '10751' } },
  { id: 'ninos-peliculas-pg13', tipo: 'movie', nivel: 2, nombre: 'Hasta PG-13', q: { certification: 'PG-13', with_genres: '12|16|35|878|14|10751', without_genres: '27,80' } },
  { id: 'ninos-series-g', tipo: 'series', nivel: 0, nombre: 'Para niños', q: { with_genres: '10762' } },
  { id: 'ninos-series-pg', tipo: 'series', nivel: 1, nombre: 'Para la familia', q: { with_genres: '10751' } },
];

const ruta = (tipo) => (tipo === 'movie' ? 'movie' : 'tv');
const tmdb = (env, camino, q = {}) =>
  env.TMDB_KEY ? traer(`${TMDB}${camino}?${new URLSearchParams({ api_key: env.TMDB_KEY, language: 'es-MX', ...q })}`, 21600) : null;

async function detalle(env, tipo, tmdbId) {
  const d = await tmdb(env, `/${ruta(tipo)}/${tmdbId}`, { append_to_response: tipo === 'movie' ? 'release_dates' : 'content_ratings,external_ids' });
  if (!d) return null;
  const id = tipo === 'movie' ? d.imdb_id : d.external_ids && d.external_ids.imdb_id;
  if (!esId(id)) return null;
  const grupos = ((tipo === 'movie' ? d.release_dates : d.content_ratings) || {}).results || [];
  const us = grupos.filter((g) => g.iso_3166_1 === 'US');
  const marcas = tipo === 'movie' ? us.flatMap((g) => (g.release_dates || []).map((x) => x.certification)) : us.map((g) => g.rating);
  // Si hay varias clasificaciones cuenta la más estricta. Si no hay ninguna, no pasa.
  const conocidas = marcas.filter((m) => Object.hasOwn(NIVEL[tipo], m));
  const nivel = conocidas.length ? Math.max(...conocidas.map((m) => NIVEL[tipo][m])) : 9;
  return {
    id, tipo, nivel,
    marca: conocidas.sort((a, b) => NIVEL[tipo][b] - NIVEL[tipo][a])[0] || '',
    nombre: d.title || d.name || '',
    anio: String(d.release_date || d.first_air_date || '').slice(0, 4),
    poster: d.poster_path ? `https://image.tmdb.org/t/p/w342${d.poster_path}` : '',
    resumen: d.overview || '',
    adulto: d.adult === true,
    generos: (d.genres || []).map((g) => g.id),
  };
}

const bloqueado = (c, tipo, id) => c.bloqueados.some((t) => t.tipo === tipo && t.id === id);
const aprobado = (c, tipo, id) => c.titulos.find((t) => t.tipo === tipo && t.id === id);

function pasa(c, d, tope = c.auto.max) {
  return !!d && c.auto.activo && !d.adulto && d.nivel <= Math.min(tope, c.auto.max)
    && !d.generos.includes(TERROR) && !(d.nivel < 2 && d.generos.includes(CRIMEN))
    && !(d.tipo === 'series' && d.generos.some((g) => NO_FAMILIAR.includes(g)))
    && !bloqueado(c, d.tipo, d.id);
}

async function porImdb(env, tipo, id) {
  const f = await tmdb(env, `/find/${id}`, { external_source: 'imdb_id' });
  const x = f && (tipo === 'movie' ? f.movie_results : f.tv_results);
  const d = x && x[0] ? await detalle(env, tipo, x[0].id) : null;
  return d && d.id === id ? d : null;
}

// Decisión final para fichas y videos. Aquí pasa todo, venga de donde venga.
async function permitido(env, c, tipo, id) {
  if (bloqueado(c, tipo, id)) return null;
  const t = aprobado(c, tipo, id);
  if (t) return t;
  if (!c.auto.activo) return null;
  const d = await porImdb(env, tipo, id);
  return pasa(c, d) ? d : null;
}

const detalles = async (env, tipo, lista) =>
  (await Promise.all((lista || []).slice(0, 20).map((x) => detalle(env, tipo, x.id)))).filter(Boolean);

async function fila(env, c, f, salto) {
  const d = await tmdb(env, `/discover/${ruta(f.tipo)}`, {
    ...f.q, ...(f.tipo === 'movie' ? { certification_country: 'US', 'primary_release_date.lte': new Date().toISOString().slice(0, 10) } : {}),
    include_adult: 'false', sort_by: 'popularity.desc', 'vote_count.gte': '100', page: String(Math.min(500, Math.ceil(salto / 20) + 1)),
  });
  return (await detalles(env, f.tipo, d && d.results)).filter((x) => pasa(c, x, f.nivel));
}

const buscarTmdb = async (env, tipo, q) => {
  const d = await tmdb(env, `/search/${ruta(tipo)}`, { query: q, include_adult: 'false' });
  return d ? detalles(env, tipo, d.results) : null;
};

/* ---------- Lo que ve Nuvio ---------- */

const manifest = (env, c) => ({
  id: 'casa.nuvio.ninos',
  version: '1.1.0',
  name: 'Nuvio Kids',
  description: 'Programación familiar y títulos aprobados en casa.',
  types: TIPOS,
  idPrefixes: ['tt'],
  resources: ['catalog', 'meta', 'stream'],
  catalogs: [
    ...FILAS.filter((f) => env.TMDB_KEY && c.auto.activo && f.nivel <= c.auto.max)
      .map((f) => ({ type: f.tipo, id: f.id, name: f.nombre, extra: [{ name: 'skip' }] })),
    { type: 'movie', id: 'ninos-peliculas', name: 'Películas aprobadas', extra: [{ name: 'search' }, { name: 'skip' }] },
    { type: 'series', id: 'ninos-series', name: 'Series aprobadas', extra: [{ name: 'search' }, { name: 'skip' }] },
  ],
});

const simple = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const vista = (t) => ({ id: t.id, type: t.tipo, name: t.nombre, poster: t.poster || undefined, releaseInfo: t.anio || undefined });

async function catalogo(env, c, tipo, cat, extra) {
  const p = new URLSearchParams(extra || '');
  const salto = Math.max(0, parseInt(p.get('skip') || '0', 10) || 0);
  const f = FILAS.find((x) => x.id === cat && x.tipo === tipo);
  if (f) return { metas: c.auto.activo && f.nivel <= c.auto.max ? (await fila(env, c, f, salto)).map(vista) : [] };
  if (cat !== (tipo === 'movie' ? 'ninos-peliculas' : 'ninos-series')) return { metas: [] };
  const texto = (p.get('search') || '').trim().slice(0, 80);
  const q = simple(texto);
  const lista = c.titulos.filter((t) => t.tipo === tipo && !bloqueado(c, tipo, t.id) && (!q || simple(t.nombre).includes(q)));
  if (q && !salto && c.auto.activo) {
    const mas = ((await buscarTmdb(env, tipo, texto)) || []).filter((d) => pasa(c, d) && !lista.some((t) => t.id === d.id));
    return { metas: [...lista, ...mas].slice(0, 100).map(vista) };
  }
  return { metas: lista.slice(salto, salto + 100).map(vista) };
}

async function meta(env, c, tipo, id) {
  const t = esId(id) && (await permitido(env, c, tipo, id));
  if (!t) return { meta: null };
  const d = await traer(`${CINEMETA}/meta/${tipo}/${id}.json`);
  const propio = t.resumen ? { description: t.resumen } : {};
  if (!d || !d.meta) return { meta: { ...vista(t), ...propio } };
  // Se quitan tráilers y enlaces: llevan a títulos que nadie revisó.
  const { links, trailers, trailerStreams, ...limpio } = d.meta;
  return { meta: { ...limpio, ...propio, id, type: tipo, name: t.nombre } };
}

async function streams(env, c, tipo, videoId) {
  const base = videoId.split(':')[0];
  if (!/^tt\d{5,10}(:\d{1,4}:\d{1,5})?$/.test(videoId)) return { streams: [] };
  if (!c.fuentes.length || !(await permitido(env, c, tipo, base))) return { streams: [] };
  const res = await Promise.all(
    c.fuentes.map((f) => traer(`${f.replace(/\/manifest\.json$/, '')}/stream/${tipo}/${encodeURIComponent(videoId)}.json`)),
  );
  // externalUrl abriría páginas fuera de la app, así que no pasa.
  return {
    streams: res.flatMap((r) => (r && Array.isArray(r.streams) ? r.streams : [])).filter((s) => s && !s.externalUrl && (s.url || s.infoHash)),
  };
}

async function addon(env, c, partes) {
  const [recurso, tipo] = partes;
  if (recurso === 'manifest.json' && partes.length === 1) return publico(manifest(env, c));
  if (!TIPOS.includes(tipo)) return json({ error: 'no existe' }, 404);
  const ultimo = partes[partes.length - 1];
  if (!ultimo.endsWith('.json')) return json({ error: 'no existe' }, 404);
  partes[partes.length - 1] = ultimo.slice(0, -5);
  if (recurso === 'catalog') return publico(await catalogo(env, c, tipo, partes[2], partes[3]));
  const id = decodeURIComponent(partes[2] || '');
  if (recurso === 'meta') return publico(await meta(env, c, tipo, id));
  if (recurso === 'stream') return publico(await streams(env, c, tipo, id));
  return json({ error: 'no existe' }, 404);
}

/* ---------- Panel de los padres ---------- */

const claveLista = (env) => typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= MIN_CLAVE;

async function sesionValida(req, env) {
  const m = /(?:^|;\s*)sesion=(\d+)\.([0-9a-f]{64})/.exec(req.headers.get('cookie') || '');
  if (!m || Number(m[1]) < Date.now() / 1000) return false;
  return iguales(m[2], await hmac(env.ADMIN_PASSWORD, `sesion:${m[1]}`));
}

const cookie = (v, seg) => `sesion=${v}; Path=/; Max-Age=${seg}; HttpOnly; Secure; SameSite=Strict`;

async function entrar(req, env, clave) {
  const k = `intentos:${req.headers.get('cf-connecting-ip') || 'x'}`;
  const n = Number(await env.LISTA.get(k)) || 0;
  if (n >= MAX_INTENTOS) return json({ error: 'Demasiados intentos. Espera 15 minutos.' }, 429);
  if (!(await iguales(clave, env.ADMIN_PASSWORD))) {
    await env.LISTA.put(k, String(n + 1), { expirationTtl: BLOQUEO_SEG });
    return json({ error: 'Contraseña incorrecta.' }, 401);
  }
  if (n) await env.LISTA.delete(k);
  const exp = Math.floor(Date.now() / 1000) + SESION_SEG;
  return json({ ok: true }, 200, { 'set-cookie': cookie(`${exp}.${await hmac(env.ADMIN_PASSWORD, `sesion:${exp}`)}`, SESION_SEG) });
}

async function api(req, env, url, accion) {
  if (!claveLista(env)) return json({ error: `Falta ADMIN_PASSWORD, o tiene menos de ${MIN_CLAVE} caracteres.` }, 503);
  let b = {};
  if (req.method === 'POST') {
    if (req.headers.get('origin') !== url.origin) return json({ error: 'Origen no permitido.' }, 403);
    try {
      b = (await req.json()) || {};
    } catch {
      return json({ error: 'Petición no válida.' }, 400);
    }
    if (accion === 'entrar') return entrar(req, env, b.clave);
  }
  if (!(await sesionValida(req, env))) return json({ error: 'Entra con la contraseña.' }, 401);

  const c = await leer(env);
  const estado = () => json({ titulos: c.titulos, bloqueados: c.bloqueados, auto: c.auto, tmdb: !!env.TMDB_KEY, fuentes: c.fuentes, enlace: `${url.origin}/a/${c.token}/manifest.json` });

  if (req.method === 'GET') {
    if (accion === 'estado') return estado();
    if (accion === 'buscar') {
      const tipo = url.searchParams.get('tipo');
      const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
      if (!TIPOS.includes(tipo) || !q) return json({ resultados: [] });
      if (env.TMDB_KEY) {
        const l = await buscarTmdb(env, tipo, q);
        if (!l) return json({ error: 'TMDB no respondió. Revisa la clave TMDB_KEY.' }, 502);
        return json({ resultados: l.map((x) => ({ id: x.id, tipo, nombre: x.nombre, anio: x.anio, poster: x.poster, marca: x.marca || 'sin clasificar', sale: pasa(c, x) })) });
      }
      const d = await traer(`${CINEMETA}/catalog/${tipo}/top/search=${encodeURIComponent(q)}.json`);
      if (!d) return json({ error: 'El buscador no respondió. Prueba otra vez.' }, 502);
      return json({
        resultados: (d.metas || []).filter((m) => esId(m.id)).slice(0, 24)
          .map((m) => ({ id: m.id, tipo, nombre: m.name, anio: m.releaseInfo || '', poster: m.poster || '' })),
      });
    }
    return json({ error: 'no existe' }, 404);
  }

  if (accion === 'salir') return json({ ok: true }, 200, { 'set-cookie': cookie('x', 0) });
  const mismo = (t) => t.id === b.id && t.tipo === b.tipo;
  if (accion === 'aprobar' || accion === 'bloquear') {
    if (!esId(b.id) || !TIPOS.includes(b.tipo) || !b.nombre) return json({ error: 'Título no válido.' }, 400);
    const poster = /^https:\/\//.test(b.poster || '') ? String(b.poster).slice(0, 300) : '';
    c.titulos = c.titulos.filter((t) => !mismo(t));
    c.bloqueados = c.bloqueados.filter((t) => !mismo(t));
    (accion === 'aprobar' ? c.titulos : c.bloqueados)
      .push({ id: b.id, tipo: b.tipo, nombre: String(b.nombre).slice(0, 150), anio: String(b.anio || '').slice(0, 20), poster });
  } else if (accion === 'quitar') {
    c.titulos = c.titulos.filter((t) => !mismo(t));
  } else if (accion === 'desbloquear') {
    c.bloqueados = c.bloqueados.filter((t) => !mismo(t));
  } else if (accion === 'auto') {
    if (![0, 1, 2].includes(b.max) || typeof b.activo !== 'boolean') return json({ error: 'Ajuste no válido.' }, 400);
    c.auto = { activo: b.activo, max: b.max };
  } else if (accion === 'fuente') {
    let u;
    try {
      u = new URL(String(b.url).trim().replace(/^stremio:\/\//, 'https://'));
    } catch {
      return json({ error: 'Ese enlace no es válido.' }, 400);
    }
    if (u.protocol !== 'https:' || !u.pathname.endsWith('/manifest.json') || u.search || u.hash) {
      return json({ error: 'Tiene que empezar con https y terminar en /manifest.json' }, 400);
    }
    if (u.host === url.host) return json({ error: 'No puedes usar este mismo add-on como fuente.' }, 400);
    if (!c.fuentes.includes(u.href)) c.fuentes.push(u.href);
  } else if (accion === 'quitar-fuente') {
    c.fuentes = c.fuentes.filter((f) => f !== b.url);
  } else if (accion === 'enlace-nuevo') {
    c.token = hex(crypto.getRandomValues(new Uint8Array(16)));
  } else {
    return json({ error: 'no existe' }, 404);
  }
  await guardar(env, c);
  return estado();
}

const panel = (nonce) => `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Nuvio Kids</title>
<style nonce="${nonce}">
*{box-sizing:border-box;min-width:0}[hidden]{display:none!important}
body{margin:0;background:#fff;color:#1c1533;font:17px/1.5 system-ui,sans-serif}
header{background:#ffd23f;padding:22px 16px}main{max-width:900px;margin:auto;padding:16px}
h1{font-size:32px;line-height:1.05;margin:0}h2{font-size:22px;margin:32px 0 8px}p{margin:0 0 12px}
form{display:flex;flex-wrap:wrap;gap:8px}input,select{flex:1 1 180px;font:inherit;padding:10px;border:2px solid #1c1533;border-radius:8px;background:#fff;color:inherit}
select{flex:0 1 140px}#max{flex:1 1 100%}.t button{margin-bottom:6px}.t small{display:block;margin-bottom:6px}button{font:inherit;font-weight:700;min-height:44px;padding:8px 16px;border:0;border-radius:8px;background:#4b2bbf;color:#fff;cursor:pointer}
button.q{background:#eee9fb;color:#1c1533}:focus-visible{outline:3px solid #e8590c;outline-offset:2px}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:14px;margin-top:14px}
.t img{width:100%;aspect-ratio:2/3;object-fit:cover;background:#eee9fb;border-radius:8px;display:block}
.t b{display:block;margin:6px 0;line-height:1.25;overflow-wrap:anywhere}.t button{width:100%}
code{display:block;background:#eee9fb;padding:12px;border-radius:8px;overflow-wrap:anywhere;margin-bottom:8px}
.f{display:flex;gap:8px;align-items:center;margin-top:8px}.f span{flex:1;overflow-wrap:anywhere}
#msg{position:sticky;top:0;background:#1c1533;color:#fff;padding:12px 16px;z-index:1}
</style></head><body>
<header><h1>Nuvio Kids</h1></header><div id="msg" role="status" hidden></div><main>
<section id="login"><h2>Entrar</h2><p>Solo para los adultos de la casa.</p>
<form id="fl"><input id="clave" type="password" autocomplete="current-password" aria-label="Contraseña" placeholder="Contraseña" required><button>Entrar</button></form></section>
<section id="app" hidden>
<h2>Recomendaciones automáticas</h2>
<p id="sinclave" hidden>Falta la clave TMDB_KEY, así que por ahora solo sale lo que apruebes.</p>
<form id="fa"><select id="max" aria-label="Límite"><option value="-1">Apagadas: solo lo aprobado</option><option value="0">Niños: G y TV-G</option><option value="1">Familia: hasta PG y TV-PG</option><option value="2">Hasta PG-13 (series hasta TV-PG)</option></select></form>
<h2>Buscar, aprobar o bloquear</h2>
<form id="fb"><input id="q" aria-label="Título" placeholder="Título" required><select id="tipo" aria-label="Tipo"><option value="movie">Películas</option><option value="series">Series</option></select><button>Buscar</button></form>
<div id="res" class="g"></div>
<h2>Aprobadas (<span id="n">0</span>)</h2><p id="vacio">Todavía no has aprobado nada a mano.</p><div id="lista" class="g"></div>
<h2>Bloqueadas (<span id="nb">0</span>)</h2><p>No salen nunca, aunque su clasificación lo permita.</p><div id="bloq" class="g"></div>
<h2>Fuentes de video</h2><p>El add-on con el que ya ves videos. Solo se usa para los títulos permitidos.</p>
<form id="ff"><input id="fu" aria-label="Enlace de la fuente" placeholder="https://.../manifest.json" required><button>Añadir</button></form><div id="fuentes"></div>
<h2>Enlace para Nuvio</h2><p>Pégalo en los add-ons del perfil 1. No lo compartas.</p><code id="enlace"></code>
<button id="copiar">Copiar enlace</button> <button id="nuevo" class="q">Crear enlace nuevo</button> <button id="salir" class="q">Salir</button>
<p><small>This product uses the TMDB API but is not endorsed or certified by TMDB.</small></p>
</section></main>
<script nonce="${nonce}">
const $=i=>document.getElementById(i);let E={titulos:[],bloqueados:[],fuentes:[],auto:{}},R=[];
const el=(t,p={},...h)=>{const e=Object.assign(document.createElement(t),p);e.append(...h);return e};
const di=m=>{$('msg').textContent=m;$('msg').hidden=!m;clearTimeout(di.t);if(m)di.t=setTimeout(()=>di(''),5000)};
const pide=async(a,b)=>{let r,d;try{r=await fetch('/api/'+a,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{});d=await r.json()}catch{di('No hay conexión.');return null}
if(r.status===401&&a!=='entrar'){$('app').hidden=true;$('login').hidden=false;return null}
if(!r.ok){di(d.error||'Algo falló.');return null}return d};
const bot=(txt,fn,q)=>{const b=el('button',{textContent:txt,className:q?'q':''});b.onclick=async()=>{b.disabled=true;await fn();b.disabled=false};return b};
const ficha=(t,...bs)=>{const i=el('img',{alt:'',loading:'lazy'});if(t.poster)i.src=t.poster;return el('div',{className:'t'},i,el('b',{textContent:t.nombre+(t.anio?' ('+t.anio+')':'')}),...bs)};
const en=(l,t)=>l.some(x=>x.id===t.id&&x.tipo===t.tipo);
const pinta=()=>{$('n').textContent=E.titulos.length;$('nb').textContent=E.bloqueados.length;$('vacio').hidden=E.titulos.length>0;$('sinclave').hidden=E.tmdb;$('max').value=E.auto.activo?E.auto.max:-1;
$('lista').replaceChildren(...E.titulos.map(t=>ficha(t,bot('Quitar',()=>manda('quitar',t),1))));
$('bloq').replaceChildren(...E.bloqueados.map(t=>ficha(t,bot('Desbloquear',()=>manda('desbloquear',t),1))));
$('res').replaceChildren(...R.map(t=>{const a=en(E.titulos,t),b=en(E.bloqueados,t);return ficha(t,el('small',{textContent:(t.marca||'')+(a?' · Aprobada':b?' · Bloqueada':t.sale?' · Ya sale sola':' · No sale')}),...(a?[]:[bot('Aprobar',()=>manda('aprobar',t))]),...(b?[]:[bot('Bloquear',()=>manda('bloquear',t),1)]))}));
$('fuentes').replaceChildren(...E.fuentes.map(u=>{const b=el('button',{textContent:'Quitar',className:'q'});b.onclick=()=>manda('quitar-fuente',{url:u});return el('div',{className:'f'},el('span',{textContent:u}),b)}));
$('enlace').textContent=E.enlace||''};
const manda=async(a,b)=>{const d=await pide(a,b);if(d){E=d;pinta()}return d};
const abre=async()=>{const d=await pide('estado');if(d){E=d;$('login').hidden=true;$('app').hidden=false;pinta()}};
$('fl').onsubmit=async e=>{e.preventDefault();const d=await pide('entrar',{clave:$('clave').value});$('clave').value='';if(d)abre()};
$('fb').onsubmit=async e=>{e.preventDefault();const d=await pide('buscar?tipo='+$('tipo').value+'&q='+encodeURIComponent($('q').value));if(d){R=d.resultados;pinta();if(!R.length)di('No encontré nada con ese título.')}};
$('max').onchange=async()=>{const v=+$('max').value;if(await manda('auto',{activo:v>=0,max:v<0?E.auto.max:v}))di('Guardado. Si cambian las filas, vuelve a poner el add-on en Nuvio.')};
$('fa').onsubmit=e=>e.preventDefault();
$('ff').onsubmit=async e=>{e.preventDefault();if(await manda('fuente',{url:$('fu').value}))$('fu').value=''};
$('copiar').onclick=()=>navigator.clipboard.writeText(E.enlace).then(()=>di('Enlace copiado.'),()=>di('Cópialo a mano.'));
let seguro=0;$('nuevo').onclick=async e=>{if(!seguro){seguro=1;e.target.textContent='¿Seguro? El viejo dejará de servir';setTimeout(()=>{seguro=0;e.target.textContent='Crear enlace nuevo'},5000);return}
seguro=0;e.target.textContent='Crear enlace nuevo';if(await manda('enlace-nuevo',{}))di('Listo. Cambia el enlace en Nuvio.')};
$('salir').onclick=async()=>{await pide('salir',{});location.reload()};
abre();
</script></body></html>`;

function paginaPanel() {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  return new Response(panel(nonce), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src https:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}

export default {
  async fetch(req, env) {
    try {
      if (!env.LISTA) return new Response('Falta conectar el KV con el nombre LISTA.', { status: 503 });
      const url = new URL(req.url);
      const partes = url.pathname.split('/').filter(Boolean);
      if (partes[0] === 'api' && partes.length === 2) return await api(req, env, url, partes[1]);
      if (partes[0] === 'a' && partes.length >= 3) {
        if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } });
        if (req.method !== 'GET') return json({ error: 'no existe' }, 404);
        const c = await leer(env);
        if (!(await iguales(partes[1], c.token))) return json({ error: 'no existe' }, 404);
        return await addon(env, c, partes.slice(2));
      }
      if (partes.length === 0 && req.method === 'GET') return paginaPanel();
      return json({ error: 'no existe' }, 404);
    } catch {
      return json({ error: 'Algo falló.' }, 500);
    }
  },
};
