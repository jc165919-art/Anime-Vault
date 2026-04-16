/* ============================================
   ANIMEVAULT — MAIN SCRIPT
   Jikan API v4 (MyAnimeList)
   ============================================ */

'use strict';

// ── CONFIG ────────────────────────────────────
const API_BASE   = 'https://api.jikan.moe/v4';
const DELAY_MS   = 400; // respect rate limit (3 req/s)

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

async function fetchAPI(endpoint) {
  const url = `${API_BASE}${endpoint}`;
  const res  = await fetch(url);
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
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

// ── LOGIN SETUP ─────────────────────────────────
function initLogin() {
  const loginBtn = document.getElementById('googleLoginDiv');
  if (loginBtn) {
    loginBtn.innerHTML = `
      <button class="btn-login" onclick="showLoginModal()">
        <i class="ri-user-line"></i> Entrar
      </button>
    `;
  }
  if (currentUser) {
    showUserProfile();
  }
}

function showLoginModal() {
  const userName = prompt('👤 Digite seu nome de usuário:');
  if (userName && userName.trim()) {
    currentUser = {
      name: userName.trim(),
      picture: `https://ui-avatars.com/api/?name=${encodeURIComponent(userName)}&background=7c3aed&color=fff`
    };
    localStorage.setItem('av_user', JSON.stringify(currentUser));
    showUserProfile();
    showToast(`👋 Bem-vindo, ${currentUser.name}!`);
  }
}

function showUserProfile() {
  if (currentUser) {
    document.getElementById('googleLoginDiv').style.display = 'none';
    document.getElementById('userProfile').style.display = 'flex';
    document.getElementById('userPhoto').src = currentUser.picture;
    document.getElementById('userName').textContent = currentUser.name;
  }
}

function handleLogout() {
  currentUser = null;
  localStorage.removeItem('av_user');
  document.getElementById('userProfile').style.display = 'none';
  document.getElementById('googleLoginDiv').style.display = 'block';
  showToast('👋 Você foi desconectado.');
}

// Initialize Login on load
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
function setHero(anime) {
  heroAnime = anime;
  document.getElementById('heroTitle').textContent  = anime.title;
  document.getElementById('heroDesc').textContent   = anime.synopsis || 'Sem sinopse disponível.';
  document.getElementById('heroImg').src            = anime.images?.jpg?.large_image_url || '';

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
    list.forEach((a, i) => grid.appendChild(buildCard(a, null)));

    // Show/hide load more button
    document.getElementById('loadMoreSearch').style.display =
      res.pagination?.has_next_page ? 'flex' : 'none';

  } catch (err) {
    console.error('Erro na busca:', err);
    showToast('⚠️ Erro ao buscar animes.');
  } finally {
    hideSpinner();
  }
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
        <p class="trailer-synopsis">${(anime.synopsis || 'Sinopse indisponível.').substring(0, 120)}...</p>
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
  });
}

// ── DETAIL PAGE ───────────────────────────────
async function showDetail(id) {
  showSpinner();
  showPage('detail');

  try {
    await sleep(DELAY_MS);
    const [animeRes, charsRes] = await Promise.all([
      fetchAPI(`/anime/${id}/full`),
      fetchAPI(`/anime/${id}/characters`),
    ]);

    const a     = animeRes.data;
    const chars = (charsRes.data || []).slice(0, 12);
    cacheAnime([a]);

    renderDetail(a, chars);
  } catch (err) {
    console.error('Erro ao carregar detalhes:', err);
    document.getElementById('detailContent').innerHTML =
      `<div class="empty-state"><i class="ri-error-warning-line"></i><p>Erro ao carregar detalhes.</p></div>`;
  } finally {
    hideSpinner();
  }
}

function renderDetail(a, chars) {
  const faved   = isFavorited(a.mal_id);
  const score   = a.score   ? a.score.toFixed(1) : 'N/A';
  const rank    = a.rank    ? `#${a.rank}`        : 'N/A';
  const eps     = a.episodes || '?';
  const img     = a.images?.jpg?.large_image_url  || '';
  const genres  = (a.genres || []).map(g => `<span class="genre-tag">${g.name}</span>`).join('');

  // Episodes buttons
  let epsHtml = '';
  if (a.episodes && a.episodes <= 200) {
    const btns = Array.from({ length: a.episodes }, (_, i) =>
      `<button class="ep-btn">Ep ${i + 1}</button>`
    ).join('');
    epsHtml = `<div class="episodes-grid">${btns}</div>`;
  } else {
    epsHtml = `<p style="color:var(--text-muted)">
      ${a.episodes ? a.episodes + ' episódios disponíveis' : 'Informação de episódios não disponível'}
    </p>`;
  }

  // Characters
  const charsHtml = chars.length
    ? chars.map(c => `
        <div class="char-card">
          <img src="${c.character.images?.jpg?.image_url || ''}" alt="${c.character.name}" loading="lazy" />
          <p>${c.character.name}</p>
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
        <p class="detail-synopsis">${a.synopsis || 'Sinopse não disponível.'}</p>
        <div class="detail-actions">
          ${a.trailer?.youtube_id ? `
          <button class="btn-trailer" onclick="openTrailer('${a.trailer.youtube_id}', '${escapeStr(a.title)}')">
            <i class="ri-youtube-fill"></i> Assistir Trailer
          </button>` : ''}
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

    <div class="detail-sections">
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

// ── INIT ──────────────────────────────────────
(function init() {
  updateFavBadge();
  loadHome();
})();
