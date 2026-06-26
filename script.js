/* ============================================
   ANIMEVAULT — MAIN SCRIPT
   Jikan API v4 (MyAnimeList)
   ============================================ */

'use strict';

// ── CONFIG ────────────────────────────────────
const ANILIST_API     = 'https://graphql.anilist.co';
const DELAY_MS        = 600;
const API_RETRY_LIMIT = 4;
const API_RETRY_DELAY = 1200;

// ── STATE ─────────────────────────────────────
let favorites       = JSON.parse(localStorage.getItem('av_favorites') || '[]');
let prevPage        = 'home';
let searchPage      = 1;
let searchQuery     = '';
let searchFilters   = { genre: '', status: '', score: '' };
let heroAnime       = null;
let searchTimer     = null;
let currentUser     = JSON.parse(localStorage.getItem('av_user') || 'null');

// ── AUTH CONFIG ────────────────────────────
// Sistema de autenticação simples sem dependência externa

// ── UTILS ─────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function queryAniList(query, variables = {}) {
  const res = await fetch(ANILIST_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || json?.errors) {
    const message = json?.errors?.[0]?.message || `AniList error ${res.status}`;
    throw new Error(message);
  }
  return json.data;
}

function normalizeMedia(media) {
  const title = media.title?.english || media.title?.romaji || media.title?.native || 'Sem título';
  const cover = media.coverImage?.extraLarge || media.coverImage?.large || media.coverImage?.medium || '';
  const image = media.coverImage?.large || media.coverImage?.medium || cover || '';

  const trailerId = media.trailer?.site === 'youtube' ? media.trailer.id : null;
  const score = media.averageScore ? media.averageScore / 10 : null;
  const status = media.status ? media.status.replace(/_/g, ' ').toLowerCase() : '';

  return {
    mal_id: media.idMal || media.id,
    id: media.id,
    title,
    title_japanese: media.title?.native || '',
    images: { jpg: { large_image_url: cover, image_url: image } },
    type: media.format || 'ANIME',
    episodes: media.episodes || 0,
    trailer: trailerId ? { youtube_id: trailerId, youtube_url: `https://www.youtube.com/watch?v=${trailerId}`, url: `https://www.youtube.com/watch?v=${trailerId}` } : {},
    score,
    status,
    synopsis: media.description ? media.description.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '') : 'Sinopse não disponível.',
    genres: (media.genres || []).map(name => ({ name })),
    rank: media.rankings?.length ? media.rankings[0].rank : null,
    year: media.startDate?.year || null,
    url: media.siteUrl || '',
    siteUrl: media.siteUrl || '',
  };
}

function normalizeCharacterEdge(edge) {
  const character = edge.node;
  return {
    character: {
      mal_id: character.id,
      name: character.name?.full || 'Personagem',
      images: { jpg: { image_url: character.image?.large || character.image?.medium || '' } },
    },
    role: edge.role || '',
  };
}

function mapAniListStatus(status) {
  const map = {
    airing: 'RELEASING',
    complete: 'FINISHED',
    upcoming: 'NOT_YET_RELEASED',
    RELEASING: 'RELEASING',
    FINISHED: 'FINISHED',
    NOT_YET_RELEASED: 'NOT_YET_RELEASED',
  };
  return map[status] || undefined;
}

function mapAniListSeason(season) {
  const map = {
    winter: 'WINTER',
    spring: 'SPRING',
    summer: 'SUMMER',
    fall: 'FALL',
  };
  return map[season] || undefined;
}

function getCurrentAniListSeason() {
  const month = new Date().getMonth() + 1;
  if (month <= 2) return 'WINTER';
  if (month <= 5) return 'SPRING';
  if (month <= 8) return 'SUMMER';
  return 'FALL';
}

async function searchMedia({ search = '', genre = '', status = '', minScore = 0, page = 1, perPage = 24, season, seasonYear, format }) {
  const query = `query ($search: String, $genre: String, $status: MediaStatus, $minScore: Int, $page: Int, $perPage: Int, $season: MediaSeason, $seasonYear: Int, $format: MediaFormat) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { total currentPage lastPage hasNextPage perPage }
        media(search: $search, type: ANIME, genre: $genre, status: $status, averageScore_greater: $minScore, season: $season, seasonYear: $seasonYear, format: $format, sort: [SCORE_DESC, POPULARITY_DESC]) {
          id idMal title { romaji english native } coverImage { extraLarge large medium } bannerImage description episodes status startDate { year } genres averageScore trailer { id site } rankings { rank type } siteUrl format
        }
      }
    }`;
  const variables = {
    search: search || undefined,
    genre: genre || undefined,
    status: status || undefined,
    minScore: minScore > 0 ? minScore - 1 : undefined,
    page,
    perPage,
    season: season || undefined,
    seasonYear: seasonYear || undefined,
    format: format || undefined,
  };

  const data = await queryAniList(query, variables);
  const list = (data.Page?.media || []).map(normalizeMedia);
  return { data: list, pagination: data.Page?.pageInfo || {} };
}

async function fetchMediaById(id) {
  const query = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id idMal title { romaji english native } coverImage { extraLarge large medium } bannerImage description episodes status startDate { year } genres averageScore trailer { id site } rankings { rank type } siteUrl format relations { edges { relationType node { id idMal title { romaji english native } coverImage { large medium } format } } } characters(perPage: 50) { edges { role node { id name { full native } image { large medium } } } }
      }
    }`;
  const data = await queryAniList(query, { id });
  return data.Media ? normalizeMedia(data.Media) : null;
}

async function fetchMediaCharacters(id) {
  const query = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        characters(perPage: 50) {
          edges { role node { id name { full native } image { large medium } } }
        }
      }
    }`;
  const data = await queryAniList(query, { id });
  const edges = data.Media?.characters?.edges || [];
  return { data: edges.map(normalizeCharacterEdge) };
}

async function fetchMediaRelations(id) {
  const query = `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        relations { edges { relationType node { id idMal title { romaji english native } coverImage { large medium } format } } }
      }
    }`;
  const data = await queryAniList(query, { id });
  const groups = {};
  const edges = data.Media?.relations?.edges || [];

  edges.forEach(edge => {
    const relation = edge.relationType || 'Other';
    if (!groups[relation]) groups[relation] = [];
    groups[relation].push({
      mal_id: edge.node.idMal || edge.node.id,
      title: edge.node.title?.romaji || edge.node.title?.english || edge.node.title?.native || 'Sem título',
    });
  });

  return { data: Object.keys(groups).map(relation => ({ relation, entry: groups[relation] })) };
}

async function fetchCharacterById(charId) {
  const query = `query ($id: Int) {
      Character(id: $id) {
        id name { full native } image { large medium } description favourites
      }
    }`;
  const data = await queryAniList(query, { id: charId });
  return data.Character ? {
    name: data.Character.name?.full || 'Personagem',
    name_kanji: data.Character.name?.native || '',
    images: { jpg: { image_url: data.Character.image?.large || data.Character.image?.medium || '' } },
    about: data.Character.description || '',
    favorites: data.Character.favourites || 0,
  } : null;
}

async function fetchAPI(endpoint) {
  const [path, query] = endpoint.split('?');
  const params = new URLSearchParams(query || '');

  if (path === '/anime') {
    const search = params.get('q') || '';
    const genre = params.get('genres') || '';
    const status = mapAniListStatus(params.get('status') || '');
    const minScore = parseInt(params.get('min_score') || '0', 10);
    const page = parseInt(params.get('page') || '1', 10);
    const perPage = parseInt(params.get('limit') || '24', 10);
    return await searchMedia({ search, genre, status, minScore, page, perPage });
  }

  if (path.startsWith('/top/anime')) {
    const perPage = parseInt(params.get('limit') || '24', 10);
    const filter = params.get('filter');
    const type = params.get('type');
    const status = filter === 'airing' ? 'RELEASING' : undefined;
    const format = type === 'tv' ? 'TV' : undefined;
    return await searchMedia({ search: '', genre: '', status, minScore: 0, page: 1, perPage, format });
  }

  if (path === '/seasons/now') {
    const perPage = parseInt(params.get('limit') || '16', 10);
    const season = getCurrentAniListSeason();
    const seasonYear = new Date().getFullYear();
    return await searchMedia({ page: 1, perPage, season, seasonYear });
  }

  if (path.startsWith('/seasons/')) {
    const parts = path.split('/');
    const year = parseInt(parts[2], 10);
    const season = mapAniListSeason(parts[3]);
    return await searchMedia({ page: 1, perPage: 24, season, seasonYear: year });
  }

  if (path.match(/^\/anime\/\d+\/episodes/)) {
    return { data: [] };
  }

  if (path.match(/^\/anime\/\d+\/characters$/)) {
    const id = parseInt(path.split('/')[2], 10);
    return await fetchMediaCharacters(id);
  }

  if (path.match(/^\/anime\/\d+\/relations$/)) {
    const id = parseInt(path.split('/')[2], 10);
    return await fetchMediaRelations(id);
  }

  if (path.match(/^\/anime\/\d+$/)) {
    const id = parseInt(path.split('/')[2], 10);
    return { data: await fetchMediaById(id) };
  }

  if (path.match(/^\/anime\/\d+\/full$/)) {
    const id = parseInt(path.split('/')[2], 10);
    return { data: await fetchMediaById(id) };
  }

  if (path.match(/^\/characters\/\d+\/full$/)) {
    const id = parseInt(path.split('/')[2], 10);
    const character = await fetchCharacterById(id);
    return { data: character };
  }

  throw new Error(`Unsupported endpoint: ${endpoint}`);
}

// ── TRADUÇÃO (Google Translate → fallback MyMemory) ──
const _translateCache = new Map();

async function translateToPT(text) {
  if (!text) return text;
  if (_translateCache.has(text)) return _translateCache.get(text);

  const chunk = text.slice(0, 800);

  // Tentativa 1: Google Translate (endpoint público, sem chave)
  try {
    const url = 'https://translate.googleapis.com/translate_a/single'
      + '?client=gtx&sl=en&tl=pt-BR&dt=t'
      + '&q=' + encodeURIComponent(chunk);

    const res  = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const translated = Array.isArray(data?.[0])
        ? data[0].map(seg => seg?.[0] ?? '').join('').trim()
        : '';

      if (translated && !translated.startsWith('MYMEMORY')) {
        _translateCache.set(text, translated);
        return translated;
      }
    }
  } catch { /* tenta próximo */ }

  // Tentativa 2: MyMemory (fallback)
  try {
    const url2 = 'https://api.mymemory.translated.net/get'
      + '?q=' + encodeURIComponent(chunk.slice(0, 500))
      + '&langpair=en|pt-BR';

    const res2  = await fetch(url2);
    const data2 = await res2.json();
    const t2    = data2?.responseData?.translatedText || '';

    if (t2 && !t2.toUpperCase().includes('MYMEMORY WARNING') && data2?.responseStatus !== 429) {
      _translateCache.set(text, t2);
      return t2;
    }
  } catch { /* ignora */ }

  // Sem tradução disponível: retorna original
  _translateCache.set(text, text);
  return text;
}

function showSpinner()  { document.getElementById('spinner').classList.add('active'); }
function hideSpinner()  { document.getElementById('spinner').classList.remove('active'); }

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2800);
}

// ── NAVBAR SCROLL ─────────────────────────────
window.addEventListener('scroll', () => {
  const nav = document.getElementById('navbar');
  nav.classList.toggle('scrolled', window.scrollY > 40);
});

// ── AUTH ──────────────────────────────────────
const GOOGLE_CLIENT_ID = '';   // ← cole seu Client ID aqui (opcional)

function initLogin() {
  if (currentUser) { showUserProfile(); return; }
  renderLoginBtn();
}

function renderLoginBtn() {
  const container = document.getElementById('googleLoginDiv');
  if (!container) return;
  container.style.display = 'block';
  container.innerHTML = `
    <button class="btn-google-login" onclick="openLoginScreen()">
      <svg width="18" height="18" viewBox="0 0 48 48">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
      Entrar com Google
    </button>
  `;
}

// ── TELA DE LOGIN ESTILO GOOGLE ───────────────
function openLoginScreen() {
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('gloginEmail').value = '';
  document.getElementById('gloginPass').value  = '';
  document.getElementById('gloginStepEmail').style.display = 'block';
  document.getElementById('gloginStepPass').style.display  = 'none';
  document.getElementById('gloginStepDone').style.display  = 'none';
  setTimeout(() => document.getElementById('gloginEmail').focus(), 100);
}

function closeLoginScreen() {
  document.getElementById('loginScreen').style.display = 'none';
}

function gloginNextStep() {
  const email = document.getElementById('gloginEmail').value.trim();
  if (!email || !email.includes('@')) {
    _gloginShake('gloginEmail');
    return;
  }
  document.getElementById('gloginEmailDisplay').textContent = email;
  document.getElementById('gloginStepEmail').style.display = 'none';
  document.getElementById('gloginStepPass').style.display  = 'block';
  setTimeout(() => document.getElementById('gloginPass').focus(), 100);
}

function gloginBackStep() {
  document.getElementById('gloginStepPass').style.display  = 'none';
  document.getElementById('gloginStepEmail').style.display = 'block';
  setTimeout(() => document.getElementById('gloginEmail').focus(), 100);
}

function gloginTogglePass() {
  const input = document.getElementById('gloginPass');
  const icon  = document.getElementById('gloginEyeIcon');
  if (input.type === 'password') {
    input.type = 'text';
    icon.className = 'ri-eye-off-line';
  } else {
    input.type = 'password';
    icon.className = 'ri-eye-line';
  }
}

async function gloginSubmit() {
  const email = document.getElementById('gloginEmail').value.trim();
  const pass  = document.getElementById('gloginPass').value;
  if (!pass) { _gloginShake('gloginPass'); return; }

  // Mostra loading no botão
  const btn = document.querySelector('#gloginStepPass .glogin-btn-next');
  btn.textContent = 'A verificar...';
  btn.disabled = true;

  // Gera avatar com iniciais
  const name   = email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const avatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=4285F4&color=fff&bold=true&size=96`;

  // Simula verificação (1s)
  await new Promise(r => setTimeout(r, 1000));

  // Mostra etapa de confirmação
  document.getElementById('gloginStepPass').style.display = 'none';
  document.getElementById('gloginStepDone').style.display = 'block';
  document.getElementById('gloginAvatar').src             = avatar;
  document.getElementById('gloginWelcomeName').textContent = `Olá, ${name}`;
  document.getElementById('gloginWelcomeEmail').textContent = email;

  btn.textContent = 'Próxima';
  btn.disabled = false;

  // Salva dados temporários
  window._pendingUser = { name, email, picture: avatar };
}

function gloginConfirm() {
  if (!window._pendingUser) return;
  currentUser = window._pendingUser;
  delete window._pendingUser;
  localStorage.setItem('av_user', JSON.stringify(currentUser));
  closeLoginScreen();
  showUserProfile();
  showToast(`👋 Bem-vindo, ${currentUser.name}!`);
}

function _gloginShake(inputId) {
  const el = document.getElementById(inputId);
  el.classList.add('glogin-shake');
  setTimeout(() => el.classList.remove('glogin-shake'), 500);
  el.focus();
}

// Enter nas inputs
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('gloginEmail')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') gloginNextStep();
  });
  document.getElementById('gloginPass')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') gloginSubmit();
  });

  document.getElementById('searchInput')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchQuery = e.target.value.trim();
      showPage('search');
      loadSearchPage(true);
    }
  });
});

function showUserProfile() {
  if (!currentUser) return;
  document.getElementById('googleLoginDiv').style.display = 'none';
  document.getElementById('userProfile').style.display    = 'flex';
  document.getElementById('userPhoto').src                = currentUser.picture || '';
  document.getElementById('userName').textContent         = currentUser.name;
}

function handleLogout() {
  currentUser = null;
  localStorage.removeItem('av_user');
  document.getElementById('userProfile').style.display = 'none';
  renderLoginBtn();
  showToast('👋 Você foi desconectado.');
}

window.addEventListener('load', initLogin);

// ── PAGES ─────────────────────────────────────
function showPage(name) {
  if (name !== 'detail') prevPage = name;

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById(name + 'Page').classList.add('active');

  const hero = document.getElementById('heroSection');
  hero.style.display = name === 'home' ? 'flex' : 'none';

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (name === 'favorites') renderFavorites();
  if (name === 'profile')   renderProfilePage();
  if (name === 'seasons' && seasonAllAnime.length === 0) loadSeasonAnime();
  if (name === 'search' && document.getElementById('searchGrid').children.length === 0) {
    loadSearchPage();
  }
}

function goBack() {
  showPage(prevPage);
}

// ── FAV COUNT BADGE ───────────────────────────
function updateFavBadge() {
  const el = document.getElementById('navFavCount');
  el.textContent = favorites.length > 0 ? favorites.length : '';
}

function isFavorited(id) {
  return favorites.some(a => a.mal_id === id);
}

function toggleFavorite(anime) {
  const idx = favorites.findIndex(a => a.mal_id === anime.mal_id);
  if (idx === -1) {
    favorites.push(anime);
    showToast(`❤️ "${anime.title}" adicionado aos favoritos!`);
  } else {
    favorites.splice(idx, 1);
    showToast(`💔 "${anime.title}" removido dos favoritos.`);
  }
  localStorage.setItem('av_favorites', JSON.stringify(favorites));
  updateFavBadge();
  refreshFavButtons(anime.mal_id);
}

function refreshFavButtons(id) {
  document.querySelectorAll(`.card-fav-btn[data-id="${id}"]`).forEach(btn => {
    btn.classList.toggle('active', isFavorited(id));
    const icon = btn.querySelector('i');
    icon.className = isFavorited(id) ? 'ri-heart-fill' : 'ri-heart-line';
  });
}

// ── CARD BUILDER ──────────────────────────────
function buildCard(anime, rank = null) {
  const faved = isFavorited(anime.mal_id);
  const score = anime.score ? anime.score.toFixed(1) : 'N/A';
  const img   = anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '';
  const type  = anime.type || 'ANIME';
  const eps   = anime.episodes ? `${anime.episodes} eps` : '';
  const ytId  = anime.trailer?.youtube_id || null;

  const card = document.createElement('div');
  card.className = 'anime-card';
  card.style.animationDelay = `${(rank || 0) * 0.05}s`;

  card.innerHTML = `
    <div class="card-img-wrap">
      <img src="${img}" alt="${anime.title}" loading="lazy" />
      ${rank !== null ? `<span class="card-rank">#${rank + 1}</span>` : ''}
      <div class="card-score"><i class="ri-star-fill"></i> ${score}</div>
      <div class="card-overlay">
        <div class="card-play-btn"><i class="ri-information-line"></i></div>
        ${ytId ? `
        <button class="card-trailer-btn" title="Assistir trailer no YouTube" onclick="handleTrailerClick(event, '${ytId}')">
          <i class="ri-youtube-fill"></i>
        </button>` : ''}
      </div>
      <button class="card-fav-btn ${faved ? 'active' : ''}" data-id="${anime.mal_id}" title="Favoritar" onclick="handleFavClick(event, ${anime.mal_id})">
        <i class="${faved ? 'ri-heart-fill' : 'ri-heart-line'}"></i>
      </button>
    </div>
    <div class="card-body">
      <div class="card-title">${anime.title}</div>
      <div class="card-meta">
        <span class="card-type">${type}</span>
        ${eps ? `<span>${eps}</span>` : ''}
        ${ytId ? `<span class="card-has-trailer"><i class="ri-youtube-fill"></i> Trailer</span>` : ''}
      </div>
    </div>
  `;

  card.addEventListener('click', (e) => {
    if (e.target.closest('.card-fav-btn')) return;
    if (e.target.closest('.card-trailer-btn')) return;
    showDetail(anime.mal_id);
  });

  return card;
}

function handleFavClick(e, id) {
  e.stopPropagation();
  const allAnime = getAllAnimeCache();
  const anime    = allAnime.find(a => a.mal_id === id) || favorites.find(a => a.mal_id === id);
  if (anime) toggleFavorite(anime);
}

function handleTrailerClick(e, youtubeId) {
  e.stopPropagation();
  window.open(`https://www.youtube.com/watch?v=${youtubeId}`, '_blank');
}

// Simple in-memory cache of all displayed anime
const _cache = new Map();
function cacheAnime(list) { list.forEach(a => _cache.set(a.mal_id, a)); }
function getAllAnimeCache() { return [..._cache.values()]; }

// ── RENDER FAVORITES ──────────────────────────
function renderFavorites() {
  const grid  = document.getElementById('favoritesGrid');
  const empty = document.getElementById('favEmpty');
  grid.innerHTML = '';

  if (favorites.length === 0) {
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';
  favorites.forEach((a, i) => grid.appendChild(buildCard(a, i)));
}

// ── HERO SECTION ──────────────────────────────
async function setHero(anime) {
  heroAnime = anime;
  document.getElementById('heroTitle').textContent  = anime.title;
  document.getElementById('heroDesc').textContent   = anime.synopsis || 'Sem sinopse disponível.';
  document.getElementById('heroImg').src            = anime.images?.jpg?.large_image_url || '';

  // Traduz sinopse do hero em background
  if (anime.synopsis) {
    translateToPT(anime.synopsis).then(translated => {
      document.getElementById('heroDesc').textContent = translated;
    });
  }

  const score  = anime.score ? `⭐ ${anime.score.toFixed(1)}` : '';
  const eps    = anime.episodes ? `${anime.episodes} eps` : '';
  const status = anime.status  || '';

  document.getElementById('heroMeta').innerHTML = `
    ${score  ? `<span class="score">${score}</span>` : ''}
    ${eps    ? `<span><i class="ri-play-list-line"></i> ${eps}</span>` : ''}
    ${status ? `<span><i class="ri-circle-fill" style="font-size:0.5rem;color:#34d399"></i> ${status}</span>` : ''}
  `;

  const watchBtn = document.getElementById('heroWatchBtn');
  const favBtn   = document.getElementById('heroFavBtn');

  watchBtn.onclick = () => showDetail(anime.mal_id);
  favBtn.onclick   = () => {
    toggleFavorite(anime);
    favBtn.innerHTML = isFavorited(anime.mal_id)
      ? '<i class="ri-heart-fill"></i> Favoritado'
      : '<i class="ri-heart-line"></i> Favoritar';
  };
}

// ── HOME LOADER ───────────────────────────────
async function loadHome() {
  showSpinner();
  try {
    const [topRes, popularRes, recentRes] = await Promise.all([
      fetchAPI('/top/anime?limit=10&filter=airing'),
      fetchAPI('/top/anime?limit=20&type=tv'),
      fetchAPI('/seasons/now?limit=16'),
    ]);

    const topList     = topRes.data     || [];
    const popularList = popularRes.data || [];
    const recentList  = recentRes.data  || [];

    cacheAnime([...topList, ...popularList, ...recentList]);

    // Set hero to #1 of top
    if (topList.length > 0) setHero(topList[0]);

    renderGrid('topWeekGrid',   topList,     true);
    renderGrid('popularGrid',   popularList, false);
    renderGrid('recentGrid',    recentList,  false);

  } catch (err) {
    console.error('Erro ao carregar home:', err);
    showToast('⚠️ Erro ao carregar dados. Tente novamente.');
  } finally {
    hideSpinner();
  }
}

function renderGrid(gridId, list, withRank) {
  const grid = document.getElementById(gridId);
  grid.innerHTML = '';
  list.forEach((a, i) => grid.appendChild(buildCard(a, withRank ? i : null)));
}

// ── SEARCH / EXPLORE ──────────────────────────
async function loadSearchPage(reset = true) {
  if (reset) {
    searchPage = 1;
    document.getElementById('searchGrid').innerHTML = '';
  }

  showSpinner();
  showSearchMessage('Buscando animes...', 'info');

  try {
    let endpoint = '';

    if (searchQuery.trim()) {
      endpoint = `/anime?q=${encodeURIComponent(searchQuery)}&page=${searchPage}&limit=24&sfw=true`;
    } else {
      endpoint = `/top/anime?page=${searchPage}&limit=24&type=tv`;
    }

    if (searchFilters.genre)  endpoint += `&genres=${searchFilters.genre}`;
    if (searchFilters.status) endpoint += `&status=${searchFilters.status}`;
    if (searchFilters.score)  endpoint += `&min_score=${searchFilters.score}`;

    await sleep(DELAY_MS);
    const res  = await fetchAPI(endpoint);
    const list = res.data || [];
    cacheAnime(list);

    const grid = document.getElementById('searchGrid');
    grid.innerHTML = '';
    list.forEach((a, i) => grid.appendChild(buildCard(a, null)));

    document.getElementById('loadMoreSearch').style.display =
      res.pagination?.has_next_page ? 'flex' : 'none';

    if (list.length === 0) {
      showSearchMessage(
        searchQuery.trim()
          ? 'Nenhum anime encontrado para essa busca.'
          : 'Nenhum anime disponível no momento. Tente novamente mais tarde.',
        'info'
      );
    } else {
      clearSearchMessage();
    }

  } catch (err) {
    console.error('Erro na busca:', err);
    document.getElementById('searchGrid').innerHTML = '';
    document.getElementById('loadMoreSearch').style.display = 'none';
    showSearchMessage('Erro ao buscar animes. Tente novamente em alguns segundos.', 'error');
    showToast('⚠️ Erro ao buscar animes.');
  } finally {
    hideSpinner();
  }
}

function showSearchMessage(message, type = 'info') {
  const el = document.getElementById('searchStatus');
  if (!el) return;
  el.textContent = message || '';
  el.className = `search-status ${type}`;
  el.style.display = message ? 'block' : 'none';
}

function clearSearchMessage() {
  showSearchMessage('', 'info');
}

async function loadMoreSearch() {
  searchPage++;
  await loadSearchPage(false);
}

async function loadMore() {
  showPage('search');
}

function applyFilters() {
  searchFilters.genre  = document.getElementById('filterGenre').value;
  searchFilters.status = document.getElementById('filterStatus').value;
  searchFilters.score  = document.getElementById('filterScore').value;
  loadSearchPage(true);
}

// Live search from navbar
document.getElementById('searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchQuery = e.target.value;
  if (searchQuery.length === 0 || searchQuery.length >= 3) {
    searchTimer = setTimeout(() => {
      showPage('search');
      loadSearchPage(true);
    }, 500);
  }
});

// ── SEASONS PAGE ──────────────────────────────
let seasonYear     = new Date().getFullYear();
let seasonCurrent  = 'winter';
let seasonAllAnime = [];
let seasonTypeFilter = '';

const SEASON_NAMES = { winter: 'Inverno', spring: 'Primavera', summer: 'Verão', fall: 'Outono' };

function changeSeasonYear(delta) {
  const newYear = seasonYear + delta;
  if (newYear < 1990 || newYear > new Date().getFullYear() + 1) return;
  seasonYear = newYear;
  document.getElementById('seasonYearDisplay').textContent = seasonYear;
  loadSeasonAnime();
}

function selectSeasonTab(el, season) {
  document.querySelectorAll('.season-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  seasonCurrent = season;
  loadSeasonAnime();
}

function filterSeasonType(el, type) {
  document.querySelectorAll('.season-filter-btn').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  seasonTypeFilter = type;
  renderSeasonGrid();
}

async function loadSeasonAnime() {
  showSpinner();
  const grid = document.getElementById('seasonsGrid');
  const empty = document.getElementById('seasonsEmpty');
  grid.innerHTML = '';
  empty.style.display = 'none';

  try {
    await sleep(DELAY_MS);
    const res = await fetchAPI(`/seasons/${seasonYear}/${seasonCurrent}`);
    seasonAllAnime = res.data || [];
    cacheAnime(seasonAllAnime);
    renderSeasonGrid();
  } catch (err) {
    console.error('Erro ao carregar temporada:', err);
    showToast('⚠️ Erro ao carregar temporada.');
  } finally {
    hideSpinner();
  }
}

function renderSeasonGrid() {
  const grid  = document.getElementById('seasonsGrid');
  const empty = document.getElementById('seasonsEmpty');
  const count = document.getElementById('seasonCount');

  let list = seasonAllAnime;
  if (seasonTypeFilter) {
    list = list.filter(a => (a.type || '').toLowerCase() === seasonTypeFilter);
  }

  grid.innerHTML = '';

  if (list.length === 0) {
    empty.style.display = 'block';
    count.textContent = '';
    return;
  }

  empty.style.display = 'none';
  count.textContent = `${list.length} anime${list.length !== 1 ? 's' : ''}`;
  list.forEach((a, i) => grid.appendChild(buildCard(a, null)));
}

// ── TRAILERS PAGE ─────────────────────────────
async function loadTrailers() {
  showSpinner();
  try {
    const season = document.getElementById('filterSeason')?.value || '2025-winter';
    const [year, quarter] = season.split('-');

    await sleep(DELAY_MS);
    const res = await fetchAPI(`/seasons/${year}/${quarter}`);
    const list = res.data || [];
    cacheAnime(list);

    renderTrailers(list);
  } catch (err) {
    console.error('Erro ao carregar trailers:', err);
    showToast('⚠️ Erro ao carregar trailers.');
  } finally {
    hideSpinner();
  }
}

function renderTrailers(list) {
  const grid = document.getElementById('trailersGrid');
  grid.innerHTML = '';

  if (list.length === 0) {
    grid.innerHTML = `<div class="empty-state"><p>Nenhum trailer disponível para esta temporada.</p></div>`;
    return;
  }

  list.forEach((anime, index) => {
    // Get streaming platforms
    const platforms = anime.streaming || [];
    const streamHTML = platforms.length > 0
      ? platforms.map(p => `<a href="${p.url}" target="_blank" class="streaming-link">${p.name}</a>`).join('')
      : '<span class="no-stream">Plataforma não informada</span>';

    // Get trailer URL
    const trailerUrl = anime.trailer?.youtube_url || anime.trailer?.url || null;

    const card = document.createElement('div');
    card.className = 'trailer-card';
    card.style.animationDelay = `${index * 0.05}s`;

    const img = anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '';
    const score = anime.score ? anime.score.toFixed(1) : 'N/A';
    const status = anime.status || 'Desconhecido';
    const synopsisOriginal = (anime.synopsis || 'Sinopse indisponível.').substring(0, 120);

    card.innerHTML = `
      <div class="trailer-img-wrap">
        <img src="${img}" alt="${anime.title}" loading="lazy" />
        ${trailerUrl ? `
          <div class="trailer-overlay">
            <a href="${trailerUrl}" target="_blank" class="trailer-play-btn" title="Assistir trailer">
              <i class="ri-play-circle-fill"></i>
            </a>
          </div>
        ` : '<div class="trailer-overlay"><span>Sem trailer</span></div>'}
      </div>
      <div class="trailer-content">
        <h3 class="trailer-title">${anime.title}</h3>
        ${anime.title_japanese ? `<p class="trailer-jp">${anime.title_japanese}</p>` : ''}
        <div class="trailer-meta">
          <span><i class="ri-star-fill"></i> ${score}</span>
          <span><i class="ri-circle-fill" style="font-size:0.4rem;margin:0 4px"></i> ${status}</span>
          ${anime.episodes ? `<span><i class="ri-play-list-line"></i> ${anime.episodes} eps</span>` : ''}
        </div>
        <p class="trailer-synopsis" data-trailer-synopsis="${index}">${synopsisOriginal}...</p>
        <div class="streaming-platforms">
          <div class="platform-label">Onde assistir:</div>
          ${streamHTML}
        </div>
        <button class="btn-details-trailer" onclick="showDetail(${anime.mal_id})">
          <i class="ri-information-line"></i> Ver Detalhes
        </button>
      </div>
    `;

    grid.appendChild(card);

    // Traduz sinopse em background
    if (anime.synopsis) {
      translateToPT(synopsisOriginal).then(translated => {
        const el = grid.querySelector(`[data-trailer-synopsis="${index}"]`);
        if (el) el.textContent = translated + '...';
      });
    }
  });
}

// ── EPISODES CACHE ────────────────────────────
const _episodesCache  = new Map(); // animeId → array de episódios (lista)
const _epDetailCache  = new Map(); // `${animeId}-${epNum}` → detalhe do ep

async function fetchEpisodes(animeId, totalEps) {
  if (_episodesCache.has(animeId)) return _episodesCache.get(animeId);

  const pages = totalEps ? Math.ceil(totalEps / 100) : 1;
  const safePages = Math.min(pages, 5); // máx 500 eps via API
  const results = [];

  for (let p = 1; p <= safePages; p++) {
    try {
      await sleep(DELAY_MS);
      const res = await fetchAPI(`/anime/${animeId}/episodes?page=${p}`);
      results.push(...(res.data || []));
      if (!res.pagination?.has_next_page) break;
    } catch { break; }
  }

  _episodesCache.set(animeId, results);
  return results;
}

async function fetchEpDetail(animeId, epNum) {
  const key = `${animeId}-${epNum}`;
  if (_epDetailCache.has(key)) return _epDetailCache.get(key);

  try {
    await sleep(DELAY_MS);
    const res  = await fetchAPI(`/anime/${animeId}/episodes/${epNum}`);
    const data = res.data || null;
    _epDetailCache.set(key, data);
    return data;
  } catch {
    return null;
  }
}

// ── EP MODAL ──────────────────────────────────
function showEpModal(epNum, title, synopsis, aired, score) {
  document.getElementById('epModal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'epModal';
  modal.className = 'ep-modal-overlay';
  modal.innerHTML = `
    <div class="ep-modal">
      <button class="ep-modal-close" onclick="document.getElementById('epModal').remove()">
        <i class="ri-close-line"></i>
      </button>
      <div class="ep-modal-header">
        <span class="ep-modal-num">Episódio ${epNum}</span>
        ${aired  ? `<span class="ep-modal-aired"><i class="ri-calendar-line"></i> ${aired}</span>` : ''}
        ${score  ? `<span class="ep-modal-aired"><i class="ri-star-fill" style="color:#fbbf24"></i> ${score}</span>` : ''}
      </div>
      <h3 class="ep-modal-title">${title || `Episódio ${epNum}`}</h3>
      <p class="ep-modal-synopsis" id="epModalSynopsis">
        <span class="ep-loading-text"><i class="ri-loader-4-line ri-spin"></i> Buscando descrição...</span>
      </p>
    </div>
  `;

  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  document.body.appendChild(modal);
  requestAnimationFrame(() => modal.classList.add('active'));

  // Preenche sinopse depois
  if (synopsis) {
    document.getElementById('epModalSynopsis').textContent = synopsis;
  }
}

function updateEpModalSynopsis(text) {
  const el = document.getElementById('epModalSynopsis');
  if (el) el.textContent = text || 'Descrição não disponível para este episódio.';
}

// ── SEASONS (temporadas do anime) ─────────────
const _relationsCache = new Map();

async function fetchAnimeSeasons(animeId) {
  if (_relationsCache.has(animeId)) return _relationsCache.get(animeId);

  try {
    await sleep(DELAY_MS);
    const res = await fetchAPI(`/anime/${animeId}/relations`);
    const relations = res.data || [];

    // Pega sequências e prequelas para montar a lista de temporadas
    const sequels   = relations.find(r => r.relation === 'Sequel')?.entry    || [];
    const prequels  = relations.find(r => r.relation === 'Prequel')?.entry   || [];
    const altVer    = relations.find(r => r.relation === 'Alternative Version')?.entry || [];

    const result = { sequels, prequels, altVer };
    _relationsCache.set(animeId, result);
    return result;
  } catch {
    return { sequels: [], prequels: [], altVer: [] };
  }
}

// Monta lista ordenada de temporadas: [{ mal_id, title, season: 1 }, ...]
async function buildSeasonList(currentAnime) {
  const seasons = [];
  const visited = new Set();

  // Função recursiva para subir até a raiz (prequela)
  async function walkBack(id, depth = 0) {
    if (depth > 10 || visited.has(id)) return;
    visited.add(id);
    const rel = await fetchAnimeSeasons(id);
    if (rel.prequels.length > 0) {
      for (const p of rel.prequels) {
        await walkBack(p.mal_id, depth + 1);
      }
    }
    seasons.push(id);
  }

  await walkBack(currentAnime.mal_id);

  // Adiciona sequências a partir do anime atual
  async function walkForward(id, depth = 0) {
    if (depth > 10 || visited.has(id)) return;
    visited.add(id);
    const rel = await fetchAnimeSeasons(id);
    for (const s of rel.sequels) {
      seasons.push(s.mal_id);
      await walkForward(s.mal_id, depth + 1);
    }
  }

  await walkForward(currentAnime.mal_id);

  // Remove duplicatas mantendo ordem
  return [...new Set(seasons)];
}

async function renderSeasonsSection(currentAnime) {
  const container = document.getElementById('seasons-section');
  if (!container) return;

  container.innerHTML = `<div class="eps-loading"><i class="ri-loader-4-line ri-spin"></i> Buscando temporadas...</div>`;

  const seasonIds = await buildSeasonList(currentAnime);

  if (seasonIds.length <= 1) {
    container.innerHTML = '';
    return; // só uma temporada, não precisa mostrar nada
  }

  // Busca título de cada temporada (usa cache se disponível)
  const seasonItems = await Promise.all(seasonIds.map(async (id, idx) => {
    const cached = _cache.get(id);
    if (cached) return { mal_id: id, title: cached.title, num: idx + 1 };
    try {
      await sleep(DELAY_MS);
      const res = await fetchAPI(`/anime/${id}`);
      const d = res.data;
      cacheAnime([d]);
      return { mal_id: id, title: d.title, num: idx + 1 };
    } catch {
      return { mal_id: id, title: `Temporada ${idx + 1}`, num: idx + 1 };
    }
  }));

  const currentIdx = seasonItems.findIndex(s => s.mal_id === currentAnime.mal_id);

  container.innerHTML = `
    <div class="seasons-strip">
      ${seasonItems.map((s, i) => `
        <button
          class="season-pill ${s.mal_id === currentAnime.mal_id ? 'active' : ''}"
          onclick="showDetail(${s.mal_id})"
          title="${escapeStr(s.title)}"
        >
          <span class="season-pill-num">T${s.num}</span>
          <span class="season-pill-title">${s.title}</span>
        </button>
      `).join('')}
    </div>
  `;
}

// ── DETAIL PAGE ───────────────────────────────
async function showDetail(id) {
  showSpinner();
  showPage('detail');

  try {
    await sleep(DELAY_MS);
    let animeRes;
    let charsRes = { data: [] };

    try {
      animeRes = await fetchAPI(`/anime/${id}/full`);
      charsRes = await fetchAPI(`/anime/${id}/characters`);
    } catch (err) {
      console.warn('showDetail: primary fetch failed', err);
      showToast('⚠️ Detalhes demoraram a carregar. Tentando novamente...');
      animeRes = await fetchAPI(`/anime/${id}`).catch(() => null);
      charsRes = await fetchAPI(`/anime/${id}/characters`).catch(() => ({ data: [] }));
      if (!animeRes) throw err;
    }

    const a     = animeRes.data;
    const chars = (charsRes.data || []).slice(0, 12);
    cacheAnime([a]);

    // Renderiza imediatamente com sinopse original
    renderDetail(a, chars);

    // Traduz sinopse em background e atualiza o elemento
    if (a.synopsis) {
      translateToPT(a.synopsis).then(translated => {
        const el = document.getElementById(`synopsis-${id}`);
        if (el && translated) el.textContent = translated;
      });
    }

    // Busca episódios em background
    if (a.episodes && a.episodes > 0) {
      fetchEpisodes(id, a.episodes).then(epList => {
        renderEpisodesGrid(id, a.episodes, epList);
      });
    }

    // Busca temporadas em background
    renderSeasonsSection(a);

  } catch (err) {
    console.error('Erro ao carregar detalhes:', err);
    document.getElementById('detailContent').innerHTML =
      `<div class="empty-state"><i class="ri-error-warning-line"></i><p>Erro ao carregar detalhes.</p></div>`;
  } finally {
    hideSpinner();
  }
}

function renderEpisodesGrid(animeId, totalEps, epList) {
  const container = document.getElementById(`eps-grid-${animeId}`);
  if (!container) return;

  // Remove o loading
  const loadingEl = container.previousElementSibling;
  if (loadingEl?.classList.contains('eps-loading')) loadingEl.remove();

  // Na rota /anime/{id}/episodes, mal_id = número do episódio
  const epMap = new Map(epList.map(e => [e.mal_id, e]));

  container.innerHTML = '';
  const count = Math.min(totalEps || epList.length, 500);

  for (let i = 1; i <= count; i++) {
    const ep  = epMap.get(i);
    const btn = document.createElement('button');
    btn.className = 'ep-btn' + (ep ? ' ep-has-info' : '');
    btn.textContent = `Ep ${i}`;
    btn.title = ep?.title || `Episódio ${i}`;

    btn.addEventListener('click', async () => {
      // Dados básicos da lista
      const aired = ep?.aired ? new Date(ep.aired).toLocaleDateString('pt-BR') : '';
      const score = ep?.score || '';

      // Abre modal imediatamente com loading
      showEpModal(i, ep?.title || '', null, aired, score);

      // Busca detalhe completo do episódio (tem synopsis)
      const detail = await fetchEpDetail(animeId, i);
      let synopsis = detail?.synopsis || ep?.synopsis || '';

      if (synopsis) {
        synopsis = await translateToPT(synopsis);
      }

      updateEpModalSynopsis(synopsis);
    });

    container.appendChild(btn);
  }
}

function renderDetail(a, chars) {
  const faved   = isFavorited(a.mal_id);
  const score   = a.score   ? a.score.toFixed(1) : 'N/A';
  const rank    = a.rank    ? `#${a.rank}`        : 'N/A';
  const eps     = a.episodes || '?';
  const img     = a.images?.jpg?.large_image_url  || '';
  const genres  = (a.genres || []).map(g => `<span class="genre-tag">${g.name}</span>`).join('');

  // Episodes placeholder — preenchido depois por renderEpisodesGrid
  let epsHtml = '';
  if (a.episodes && a.episodes > 0) {
    epsHtml = `
      <div class="eps-loading"><i class="ri-loader-4-line ri-spin"></i> Carregando episódios...</div>
      <div class="episodes-grid" id="eps-grid-${a.mal_id}"></div>
    `;
  } else {
    epsHtml = `<p style="color:var(--text-muted)">Informação de episódios não disponível.</p>`;
  }

  // Characters — clicáveis
  const charsHtml = chars.length
    ? chars.map(c => `
        <div class="char-card" onclick="showCharModal(${c.character.mal_id})" title="Ver ficha de ${c.character.name}">
          <img src="${c.character.images?.jpg?.image_url || ''}" alt="${c.character.name}" loading="lazy" />
          <div class="char-card-body">
            <p class="char-name">${c.character.name}</p>
            <span class="char-role">${c.role || ''}</span>
          </div>
        </div>`
      ).join('')
    : '<p style="color:var(--text-muted)">Sem dados de personagens.</p>';

  // Status class
  const statusClass = a.status?.toLowerCase().includes('airing') ? 'status-airing' : 'status-complete';

  document.getElementById('detailContent').innerHTML = `
    <div class="detail-hero">
      <div class="detail-poster">
        <img src="${img}" alt="${a.title}" />
      </div>
      <div class="detail-info">
        <h1 class="detail-title">${a.title}</h1>
        ${a.title_japanese ? `<p class="detail-title-jp">${a.title_japanese}</p>` : ''}
        <div class="detail-stats">
          <span class="stat-chip score"><i class="ri-star-fill"></i> ${score}</span>
          <span class="stat-chip rank"><i class="ri-trophy-line"></i> Rank ${rank}</span>
          <span class="stat-chip type">${a.type || 'TV'}</span>
          <span class="stat-chip"><i class="ri-play-list-line"></i> ${eps} eps</span>
          <span class="stat-chip ${statusClass}">
            <i class="ri-circle-fill" style="font-size:0.5rem"></i> ${a.status || 'Desconhecido'}
          </span>
          ${a.year ? `<span class="stat-chip"><i class="ri-calendar-line"></i> ${a.year}</span>` : ''}
        </div>
        <div class="detail-genres">${genres}</div>
        <p class="detail-synopsis" id="synopsis-${a.mal_id}">${a.synopsis || 'Sinopse não disponível.'}</p>
        <div class="detail-actions">
          ${a.trailer?.youtube_id ? `
          <a class="btn-trailer" href="https://www.youtube.com/watch?v=${a.trailer.youtube_id}" target="_blank" rel="noopener">
            <i class="ri-youtube-fill"></i> Ver Trailer no YouTube
          </a>` : ''}
          <button class="btn-primary" onclick="openMAL(${a.mal_id})">
            <i class="ri-external-link-line"></i> Ver no MyAnimeList
          </button>
          <button class="btn-secondary detail-fav-btn ${faved ? 'active' : ''}" onclick="handleDetailFav(${a.mal_id})">
            <i class="${faved ? 'ri-heart-fill' : 'ri-heart-line'}"></i>
            ${faved ? 'Favoritado' : 'Favoritar'}
          </button>
        </div>
      </div>
    </div>

    ${(() => {
      const ytId = a.trailer?.youtube_id
        || (a.trailer?.url?.includes('youtube') ? a.trailer.url.match(/[?&]v=([^&]+)/)?.[1] : null)
        || (a.trailer?.youtube_url?.includes('v=') ? a.trailer.youtube_url.match(/[?&]v=([^&]+)/)?.[1] : null);
      if (!ytId) return '';
      return `
      <div class="trailer-preview-wrap">
        <h3 class="trailer-section-title"><i class="ri-youtube-fill" style="color:#ff0000"></i> Trailer Oficial</h3>
        <a class="trailer-preview" href="https://www.youtube.com/watch?v=${ytId}" target="_blank" rel="noopener">
          <img
            src="https://img.youtube.com/vi/${ytId}/maxresdefault.jpg"
            onerror="this.src='https://img.youtube.com/vi/${ytId}/hqdefault.jpg'"
            alt="Trailer de ${escapeStr(a.title)}"
          />
          <div class="trailer-preview-overlay">
            <div class="trailer-preview-play"><i class="ri-play-fill"></i></div>
            <div class="trailer-preview-label">
              <span>Assistir Trailer Oficial</span>
              <span class="trailer-preview-sub">Abre no YouTube</span>
            </div>
          </div>
        </a>
      </div>`;
    })()}

    <div class="detail-sections">
      <div id="seasons-section"></div>

      <div class="detail-section">
        <h3><i class="ri-play-list-line"></i> Episódios</h3>
        ${epsHtml}
      </div>

      <div class="detail-section">
        <h3><i class="ri-user-smile-line"></i> Personagens</h3>
        <div class="chars-grid">${charsHtml}</div>
      </div>

      <div class="detail-section">
        <h3><i class="ri-chat-3-line"></i> Comentários</h3>
        <div class="comments-section" id="commentSection-${a.mal_id}">
          ${renderComments(a.mal_id)}
          <div class="comment-form">
            <textarea class="comment-input" id="commentInput-${a.mal_id}" placeholder="Deixe seu comentário sobre ${a.title}..." rows="2"></textarea>
            <button class="btn-comment" onclick="submitComment(${a.mal_id}, '${escapeStr(a.title)}')">
              <i class="ri-send-plane-fill"></i>
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ── CHARACTER MODAL ───────────────────────────
const _charCache = new Map();

// Extrai campos estruturados do campo "about" do personagem
function parseCharAbout(about) {
  if (!about) return {};
  const fields = {};
  const lines  = about.split('\n');

  const patterns = [
    { key: 'age',        label: 'Idade',          regex: /^Age:\s*(.+)/i },
    { key: 'birthday',   label: 'Aniversário',    regex: /^Birthday:\s*(.+)/i },
    { key: 'height',     label: 'Altura',         regex: /^Height:\s*(.+)/i },
    { key: 'weight',     label: 'Peso',           regex: /^Weight:\s*(.+)/i },
    { key: 'blood',      label: 'Tipo sanguíneo', regex: /^Blood\s*type:\s*(.+)/i },
    { key: 'gender',     label: 'Gênero',         regex: /^Gender:\s*(.+)/i },
    { key: 'food',       label: 'Comida favorita',regex: /^Fav(?:ou?rite)?\s*food:\s*(.+)/i },
    { key: 'affiliation',label: 'Afiliação',      regex: /^Affiliation:\s*(.+)/i },
    { key: 'occupation', label: 'Ocupação',       regex: /^Occupation:\s*(.+)/i },
    { key: 'status',     label: 'Status',         regex: /^Status:\s*(.+)/i },
  ];

  for (const line of lines) {
    for (const p of patterns) {
      const m = line.match(p.regex);
      if (m) fields[p.key] = { label: p.label, value: m[1].trim() };
    }
  }

  // Descrição = tudo depois das linhas de metadados
  const descStart = lines.findIndex(l => l.trim() === '' && Object.keys(fields).length > 0);
  fields._desc = descStart >= 0
    ? lines.slice(descStart).join('\n').trim()
    : '';

  return fields;
}

async function showCharModal(charId) {
  // Cria modal com loading
  document.getElementById('charModal')?.remove();

  const modal = document.createElement('div');
  modal.id = 'charModal';
  modal.className = 'char-modal-overlay';
  modal.innerHTML = `
    <div class="char-modal">
      <button class="ep-modal-close" onclick="document.getElementById('charModal').remove()">
        <i class="ri-close-line"></i>
      </button>
      <div class="char-modal-loading">
        <i class="ri-loader-4-line ri-spin"></i> Carregando ficha...
      </div>
    </div>
  `;
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  document.body.appendChild(modal);
  requestAnimationFrame(() => modal.classList.add('active'));

  // Busca dados
  let data = _charCache.get(charId);
  if (!data) {
    try {
      await sleep(DELAY_MS);
      const res = await fetchAPI(`/characters/${charId}/full`);
      data = res.data;
      _charCache.set(charId, data);
    } catch {
      modal.querySelector('.char-modal').innerHTML += `<p style="color:var(--text-muted)">Erro ao carregar dados.</p>`;
      return;
    }
  }

  const fields = parseCharAbout(data.about);
  const img    = data.images?.jpg?.image_url || data.images?.webp?.image_url || '';
  const nicks  = data.nicknames?.length ? data.nicknames.join(', ') : '';

  // Traduz descrição em background
  let desc = fields._desc || data.about?.split('\n\n').slice(-1)[0] || '';

  const statsHtml = Object.entries(fields)
    .filter(([k]) => k !== '_desc')
    .map(([, v]) => `
      <div class="char-stat">
        <span class="char-stat-label">${v.label}</span>
        <span class="char-stat-value">${v.value}</span>
      </div>
    `).join('');

  const inner = modal.querySelector('.char-modal');
  inner.innerHTML = `
    <button class="ep-modal-close" onclick="document.getElementById('charModal').remove()">
      <i class="ri-close-line"></i>
    </button>
    <div class="char-modal-top">
      <img class="char-modal-img" src="${img}" alt="${data.name}" />
      <div class="char-modal-info">
        <h2 class="char-modal-name">${data.name}</h2>
        ${data.name_kanji ? `<p class="char-modal-kanji">${data.name_kanji}</p>` : ''}
        ${nicks ? `<p class="char-modal-nick">🏷️ ${nicks}</p>` : ''}
        ${data.favorites ? `<p class="char-modal-fav"><i class="ri-heart-fill" style="color:#fb7185"></i> ${data.favorites.toLocaleString('pt-BR')} favoritos</p>` : ''}
      </div>
    </div>
    ${statsHtml ? `<div class="char-stats-grid">${statsHtml}</div>` : ''}
    ${desc ? `<div class="char-modal-desc" id="charDesc-${charId}"><i class="ri-loader-4-line ri-spin"></i> Traduzindo...</div>` : ''}
  `;

  // Traduz descrição em background
  if (desc) {
    translateToPT(desc.slice(0, 800)).then(translated => {
      const el = document.getElementById(`charDesc-${charId}`);
      if (el) el.textContent = translated;
    });
  }
}

function openMAL(id) {
  window.open(`https://myanimelist.net/anime/${id}`, '_blank');
}

function openTrailer(youtubeId, title) {
  window.open(`https://www.youtube.com/watch?v=${youtubeId}`, '_blank');
}

function handleDetailFav(id) {
  const anime = _cache.get(id) || favorites.find(a => a.mal_id === id);
  if (!anime) return;
  toggleFavorite(anime);
  const btn = document.querySelector('.detail-fav-btn');
  if (btn) {
    btn.classList.toggle('active', isFavorited(id));
    btn.innerHTML = isFavorited(id)
      ? '<i class="ri-heart-fill"></i> Favoritado'
      : '<i class="ri-heart-line"></i> Favoritar';
  }
}

// ── COMMENTS (localStorage) ───────────────────
function getComments(animeId) {
  return JSON.parse(localStorage.getItem(`av_comments_${animeId}`) || '[]');
}

function saveComments(animeId, list) {
  localStorage.setItem(`av_comments_${animeId}`, JSON.stringify(list));
}

function renderComments(animeId) {
  const list = getComments(animeId);
  if (list.length === 0) return `<p style="color:var(--text-muted);margin-bottom:16px;">Seja o primeiro a comentar!</p>`;
  return list.map(c => `
    <div class="comment-item">
      <div class="comment-header">
        <div class="comment-avatar">${c.user[0].toUpperCase()}</div>
        <span class="comment-user">${c.user}</span>
        <span class="comment-time">${c.time}</span>
      </div>
      <p class="comment-text">${escapeHtml(c.text)}</p>
    </div>
  `).join('');
}

function submitComment(animeId, title) {
  const input = document.getElementById(`commentInput-${animeId}`);
  const text  = input?.value.trim();
  if (!text) { showToast('⚠️ Escreva algo antes de comentar!'); return; }

  const user  = currentUser ? currentUser.name : 'Visitante';
  const time  = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const list  = getComments(animeId);
  list.unshift({ user, text, time });
  saveComments(animeId, list);

  const section = document.getElementById(`commentSection-${animeId}`);
  if (section) {
    section.innerHTML = renderComments(animeId) + `
      <div class="comment-form">
        <textarea class="comment-input" id="commentInput-${animeId}" placeholder="Deixe seu comentário..." rows="2"></textarea>
        <button class="btn-comment" onclick="submitComment(${animeId}, '${escapeStr(title)}')">
          <i class="ri-send-plane-fill"></i>
        </button>
      </div>
    `;
  }
  showToast('💬 Comentário adicionado!');
}

// ── HELPERS ───────────────────────────────────
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeStr(str) {
  return str.replace(/'/g, "\\'").replace(/"/g, '\\"');
}

// ── PROFILE PAGE ──────────────────────────────
function renderProfilePage() {
  if (!currentUser) { showPage('home'); openLoginScreen(); return; }

  // Avatar e banner
  const avatar = currentUser.picture || `https://ui-avatars.com/api/?name=${encodeURIComponent(currentUser.name)}&background=8b5cf6&color=fff&bold=true&size=128`;
  document.getElementById('profileAvatarImg').src = avatar;

  const banner = currentUser.banner || '';
  const bannerEl = document.getElementById('profileBannerBg');
  bannerEl.style.background = banner
    ? `url(${banner}) center/cover no-repeat`
    : 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4c1d95 100%)';

  // Info
  document.getElementById('profileDisplayName').textContent = currentUser.name;
  document.getElementById('profileEmailText').textContent   = currentUser.email || '';
  document.getElementById('settingsNameVal').textContent    = currentUser.name;

  // Stats
  document.getElementById('statFavCount').textContent = favorites.length;

  // Conta comentários em todos os animes
  let totalComments = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('av_comments_')) {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      totalComments += list.filter(c => c.user === currentUser.name).length;
    }
  }
  document.getElementById('statCommentCount').textContent = totalComments;

  const since = currentUser.since
    ? new Date(currentUser.since).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
  document.getElementById('statMemberSince').textContent = since;

  // Salva data de entrada se não tiver
  if (!currentUser.since) {
    currentUser.since = new Date().toISOString();
    localStorage.setItem('av_user', JSON.stringify(currentUser));
  }

  // Renderiza tab ativa
  renderProfileFavs();
}

function switchProfileTab(el, tab) {
  document.querySelectorAll('.profile-tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.querySelectorAll('.profile-tab-content').forEach(c => c.style.display = 'none');

  if (tab === 'favs')     { document.getElementById('profileTabFavs').style.display = 'block'; renderProfileFavs(); }
  if (tab === 'comments') { document.getElementById('profileTabComments').style.display = 'block'; renderProfileComments(); }
  if (tab === 'settings') { document.getElementById('profileTabSettings').style.display = 'block'; }
}

function renderProfileFavs() {
  const grid  = document.getElementById('profileFavsGrid');
  const empty = document.getElementById('profileFavsEmpty');
  grid.innerHTML = '';
  if (favorites.length === 0) { empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  favorites.forEach((a, i) => grid.appendChild(buildCard(a, null)));
}

function renderProfileComments() {
  const list  = document.getElementById('profileCommentsList');
  const empty = document.getElementById('profileCommentsEmpty');
  list.innerHTML = '';

  const allComments = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith('av_comments_')) continue;
    const animeId = key.replace('av_comments_', '');
    const comments = JSON.parse(localStorage.getItem(key) || '[]');
    comments
      .filter(c => c.user === currentUser?.name)
      .forEach(c => allComments.push({ ...c, animeId }));
  }

  if (allComments.length === 0) { empty.style.display = 'block'; return; }
  empty.style.display = 'none';

  allComments.forEach(c => {
    const item = document.createElement('div');
    item.className = 'profile-comment-item';
    item.innerHTML = `
      <div class="profile-comment-meta">
        <span class="profile-comment-anime" onclick="showDetail(${c.animeId})">
          <i class="ri-play-circle-line"></i> Anime #${c.animeId}
        </span>
        <span class="profile-comment-time">${c.time}</span>
      </div>
      <p class="profile-comment-text">${escapeHtml(c.text)}</p>
    `;
    list.appendChild(item);
  });
}

// ── EDITAR PERFIL ─────────────────────────────
function openEditProfileModal() {
  if (!currentUser) return;
  document.getElementById('editNameInput').value = currentUser.name || '';
  document.getElementById('editBioInput').value  = currentUser.bio  || '';
  const modal = document.getElementById('editProfileModal');
  modal.style.display = 'flex';
  requestAnimationFrame(() => modal.classList.add('active'));
  setTimeout(() => document.getElementById('editNameInput').focus(), 100);
}

function closeEditProfileModal() {
  const modal = document.getElementById('editProfileModal');
  modal.classList.remove('active');
  setTimeout(() => modal.style.display = 'none', 220);
}

function saveProfileEdit() {
  const name = document.getElementById('editNameInput').value.trim();
  const bio  = document.getElementById('editBioInput').value.trim();
  if (!name) { document.getElementById('editNameInput').classList.add('glogin-shake'); return; }

  currentUser.name = name;
  currentUser.bio  = bio;
  localStorage.setItem('av_user', JSON.stringify(currentUser));

  // Atualiza navbar e página
  document.getElementById('userName').textContent = name;
  closeEditProfileModal();
  renderProfilePage();
  showToast('✅ Perfil atualizado!');
}

// ── UPLOAD DE IMAGENS ─────────────────────────
function triggerAvatarUpload() {
  document.getElementById('avatarFileInput').click();
}

function triggerBannerUpload() {
  document.getElementById('bannerFileInput').click();
}

function handleAvatarUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    currentUser.picture = e.target.result;
    localStorage.setItem('av_user', JSON.stringify(currentUser));
    document.getElementById('profileAvatarImg').src = e.target.result;
    document.getElementById('userPhoto').src         = e.target.result;
    showToast('✅ Foto de perfil atualizada!');
  };
  reader.readAsDataURL(file);
}

function handleBannerUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    currentUser.banner = e.target.result;
    localStorage.setItem('av_user', JSON.stringify(currentUser));
    document.getElementById('profileBannerBg').style.background =
      `url(${e.target.result}) center/cover no-repeat`;
    showToast('✅ Capa atualizada!');
  };
  reader.readAsDataURL(file);
}

// ── CONFIGURAÇÕES ─────────────────────────────
function exportProfileData() {
  const data = {
    user:      currentUser,
    favorites: favorites,
    comments:  {},
  };
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith('av_comments_')) {
      data.comments[key] = JSON.parse(localStorage.getItem(key));
    }
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = 'meu-perfil-animeguia.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast('📦 Dados exportados!');
}

function confirmClearFavorites() {
  if (!confirm('Tem certeza? Isso vai remover todos os seus favoritos.')) return;
  favorites = [];
  localStorage.setItem('av_favorites', '[]');
  updateFavBadge();
  renderProfilePage();
  showToast('🗑️ Favoritos removidos.');
}

// ── INIT ──────────────────────────────────────
(function init() {
  updateFavBadge();
  loadHome();
})();
