(() => {
  const DATA = window.OWL_DATA || { items: [], episodes: [], members: [], meta: {} };
  const STORAGE_KEY = 'owl_watchclub_state_v1';

  const items = DATA.items || [];
  const episodes = DATA.episodes || [];
  const members = DATA.members || [];
  const itemById = new Map(items.map(it => [it.id, it]));

  // Persisted watchlist / watched state
  let userState = { watchlist: [], watched: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && Array.isArray(saved.watchlist) && Array.isArray(saved.watched)) {
      userState = saved;
    }
  } catch { /* ignore */ }

  const watchlistSet = new Set(userState.watchlist);
  const watchedSet = new Set(userState.watched);

  function saveUserState() {
    userState = { watchlist: [...watchlistSet], watched: [...watchedSet] };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(userState)); } catch { /* ignore */ }
    updateWatchlistBadge();
  }

  // Filter / UI state
  const state = {
    tab: 'discover',
    category: 'all',
    search: '',
    genre: '',
    member: '',
    decade: '',
    rating: '',
    meetup: '',
    hideWatched: false,
    sort: 'featured',
    layout: 'grid',
    filteredIds: [],
    activeModalId: null,
    spotlightIdx: 0,
    spotlightItems: [],
  };

  const esc = (s = '') => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const $ = id => document.getElementById(id);

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
  }

  function displayType(it) {
    if (!it.type) return 'Other';
    if (/anime/i.test(it.type)) return 'Anime';
    if (/doc/i.test(it.type)) return 'Documentary';
    if (/miniseries/i.test(it.type)) return 'Miniseries';
    if (/tv|animation/i.test(it.type)) return 'TV Show';
    if (/movie|film/i.test(it.type)) return 'Movie';
    return it.type;
  }

  function typeClass(it) {
    const d = displayType(it).toLowerCase();
    if (d.includes('tv') || d.includes('mini')) return 'tv';
    if (d.includes('movie')) return 'movie';
    if (d.includes('anime')) return 'anime';
    if (d.includes('doc')) return 'doc';
    return 'other';
  }

  function decadeOf(year) {
    if (!year || Number.isNaN(Number(year))) return 'unknown';
    return `${Math.floor(Number(year) / 10) * 10}s`;
  }

  // Unified rating out of 10 (TVMaze/MAL directly, or RT/Metacritic scaled /10)
  function normalizedScore(it) {
    if (typeof it.rating === 'number' && !Number.isNaN(it.rating)) return it.rating;
    if (typeof it.rtScore === 'number' && !Number.isNaN(it.rtScore)) return it.rtScore / 10;
    if (typeof it.metacritic === 'number' && !Number.isNaN(it.metacritic)) return it.metacritic / 10;
    return null;
  }

  function matchesRating(it, bucket) {
    if (!bucket) return true;
    const s = normalizedScore(it);
    switch (bucket) {
      case '9plus': return s !== null && s >= 9;
      case '8plus': return s !== null && s >= 8;
      case '7plus': return s !== null && s >= 7;
      case '6plus': return s !== null && s >= 6;
      case 'below6': return s !== null && s < 6;
      case 'unrated': return s === null;
      default: return true;
    }
  }

  function ratingBucketLabel(bucket) {
    return {
      '9plus': '9+ / 10 (All-Timers)',
      '8plus': '8+ / 10 (Acclaimed)',
      '7plus': '7+ / 10 (Great Watch)',
      '6plus': '6+ / 10 (Worth a Look)',
      'below6': 'Under 6 / 10',
      'unrated': 'Unrated',
    }[bucket] || bucket;
  }

  function matchesCategory(it, cat) {
    const t = (it.type || '').toLowerCase();
    switch (cat) {
      case 'all': return true;
      case 'tv': return /tv|miniseries|animation/i.test(t) && !/anime/i.test(t);
      case 'movie': return /movie|film/i.test(t) && !/anime/i.test(t);
      case 'anime': return /anime/i.test(t);
      case 'doc': return /doc/i.test(t);
      case 'favorites': return it.count >= 2 && !it.antiRec;
      case 'anti': return Boolean(it.antiRec);
      case 'watchlist': return watchlistSet.has(it.id);
      default: return true;
    }
  }

  function featuredScore(it) {
    let s = 0;
    if (it.antiRec) s -= 40;
    s += (it.count || 1) * 18;
    if (it.image) s += 14;
    const ns = normalizedScore(it);
    if (ns !== null) s += ns * 3.1;
    if (it.summary) s += 6;
    if (it.review) s += 6;
    s += (it.latestMeetup || 0) * 0.25;
    return s;
  }

  function bestRatingLabel(it) {
    if (it.rating) return { icon: '★', val: `${it.rating.toFixed(1)}`, src: it.ratingSource || 'Rating' };
    if (it.rtScore) return { icon: '🍅', val: `${it.rtScore}%`, src: 'RT' };
    if (it.metacritic) return { icon: 'MC', val: `${it.metacritic}`, src: 'MC' };
    return null;
  }

  function paletteFor(str = '') {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    return Math.abs(h) % 5;
  }

  function posterHtml(it, eager = false) {
    const safeTitle = esc(it.title);
    const safeType = esc(displayType(it));
    const safeYear = esc(it.yearDisplay || '');
    const p = paletteFor(it.id || it.title);
    const fallback = `
      <div class="poster-fallback palette-${p}">
        <span class="pf-type">${safeType}</span>
        <div class="pf-title">${safeTitle}</div>
        ${safeYear ? `<div class="pf-year">${safeYear}</div>` : ''}
      </div>`;
    if (!it.image) return fallback;
    return `<img src="${esc(it.image)}" alt="${safeTitle} poster" ${eager ? 'loading="eager"' : 'loading="lazy"'} decoding="async" referrerpolicy="no-referrer" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" /><div class="poster-fallback palette-${p}" style="display:none;"><span class="pf-type">${safeType}</span><div class="pf-title">${safeTitle}</div>${safeYear ? `<div class="pf-year">${safeYear}</div>` : ''}</div>`;
  }

  function updateWatchlistBadge() {
    $('watchlistCount').textContent = watchlistSet.size;
  }

  // Spotlight hero
  function initSpotlight() {
    const pool = items
      .filter(it => !it.antiRec && it.image && it.summary && (it.count >= 2 || ((normalizedScore(it) || 0) >= 8.5)))
      .sort((a, b) => featuredScore(b) - featuredScore(a));
    state.spotlightItems = pool.slice(0, 7);
    if (!state.spotlightItems.length) state.spotlightItems = items.slice(0, 5);
    renderSpotlight();
  }

  function renderSpotlight() {
    const it = state.spotlightItems[state.spotlightIdx];
    if (!it) return;
    $('heroBackdrop').style.backgroundImage = it.image ? `url("${it.image.replace(/"/g, '%22')}")` : 'none';
    $('heroEyebrow').textContent = it.count >= 2
      ? `🔥 CLUB FAVORITE · RECOMMENDED ${it.count}×`
      : `✨ CLUB SPOTLIGHT · MEET UP #${it.latestMeetup}`;
    $('heroTitle').textContent = it.title;

    const metaParts = [];
    metaParts.push(`<span class="pill pill-coral">${esc(displayType(it))}</span>`);
    if (it.yearDisplay) metaParts.push(`<span class="pill">${esc(it.yearDisplay)}</span>`);
    if (it.rating) metaParts.push(`<span class="pill pill-gold">★ ${it.rating.toFixed(1)} ${esc(it.ratingSource || '')}</span>`);
    if (it.rtScore) metaParts.push(`<span class="pill pill-emerald">🍅 ${it.rtScore}%</span>`);
    if (it.genres?.length) metaParts.push(`<span>${esc(it.genres.slice(0, 3).join(' · '))}</span>`);
    $('heroMeta').innerHTML = metaParts.join(' ');

    $('heroSummary').textContent = it.summary || 'Recommended during our watch club sessions.';
    const snippet = (it.review || '').length > 165
      ? `${it.review.slice(0, 165).replace(/\s+\S*$/, '')}…`
      : (it.review || '');
    $('heroReview').textContent = snippet ? `“${snippet}”` : '';
    $('heroPosterFrame').innerHTML = posterHtml(it, true);
    $('heroPosterFrame').onclick = () => openModal(it.id);
    $('heroDetailsBtn').onclick = () => openModal(it.id);

    const wlBtn = $('heroWatchlistBtn');
    const inWL = watchlistSet.has(it.id);
    wlBtn.textContent = inWL ? '★ In Watchlist' : '+ Watchlist';
    wlBtn.classList.toggle('active-state', inWL);
    wlBtn.onclick = () => {
      toggleWatchlist(it.id);
      renderSpotlight();
    };

    const dots = $('heroDots');
    dots.innerHTML = state.spotlightItems.map((_, idx) =>
      `<button class="hero-dot ${idx === state.spotlightIdx ? 'active' : ''}" data-sidx="${idx}" aria-label="Spotlight ${idx + 1}"></button>`
    ).join('');
    dots.querySelectorAll('.hero-dot').forEach(btn => {
      btn.onclick = () => {
        state.spotlightIdx = Number(btn.dataset.sidx);
        renderSpotlight();
      };
    });
  }

  let spotlightTimer = null;
  function startSpotlightAuto() {
    clearInterval(spotlightTimer);
    spotlightTimer = setInterval(() => {
      if (state.tab === 'discover' && !state.activeModalId && state.spotlightItems.length > 1) {
        state.spotlightIdx = (state.spotlightIdx + 1) % state.spotlightItems.length;
        renderSpotlight();
      }
    }, 8500);
  }

  // Cheerful Stats Strip
  function renderStats() {
    const totalMentions = items.reduce((a, b) => a + (b.count || 1), 0);
    const scored = items.map(normalizedScore).filter(x => x !== null);
    const avgRating = scored.length ? (scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1) : '—';
    const multiCount = items.filter(it => it.count >= 2 && !it.antiRec).length;
    $('footerMeetups').textContent = episodes.length;
    $('statsStrip').innerHTML = `
      <div class="stat-card"><div class="stat-icon">🎬</div><div><div class="stat-val">${items.length}</div><div class="stat-label">Unique Picks</div></div></div>
      <div class="stat-card"><div class="stat-icon">🗓️</div><div><div class="stat-val">${episodes.length}</div><div class="stat-label">Meetup Sessions</div></div></div>
      <div class="stat-card"><div class="stat-icon">🙌</div><div><div class="stat-val">${members.length}</div><div class="stat-label">Club Members</div></div></div>
      <div class="stat-card"><div class="stat-icon">🔥</div><div><div class="stat-val">${multiCount}<span>×</span></div><div class="stat-label">Picked 2+ Times</div></div></div>
      <div class="stat-card"><div class="stat-icon">⭐</div><div><div class="stat-val">${avgRating}<span>/10</span></div><div class="stat-label">Avg Rating · ${totalMentions} Recs</div></div></div>
    `;
  }

  // Populate filter dropdowns
  function populateFilters() {
    // Recommender
    const memberSel = $('memberFilter');
    const recMembers = [...new Set(items.flatMap(it => it.recommenders || []))].sort((a, b) => a.localeCompare(b));
    recMembers.forEach(m => {
      const cnt = items.filter(it => (it.recommenders || []).includes(m)).length;
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = `${m} (${cnt})`;
      memberSel.appendChild(opt);
    });

    // Genre
    const genreCounts = new Map();
    for (const it of items) {
      for (const g of it.genres || []) {
        if (!g) continue;
        genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
      }
    }
    const genreSel = $('genreFilter');
    [...genreCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .forEach(([g, c]) => {
        const opt = document.createElement('option');
        opt.value = g;
        opt.textContent = `${g} (${c})`;
        genreSel.appendChild(opt);
      });

    // Decade (2020s, 2010s, 2000s, 1990s, 1980s, 1970s, 1960s, 1950s)
    const decCounts = new Map();
    for (const it of items) {
      const d = decadeOf(it.year);
      if (d === 'unknown') continue;
      decCounts.set(d, (decCounts.get(d) || 0) + 1);
    }
    const decSel = $('decadeFilter');
    [...decCounts.entries()]
      .sort((a, b) => parseInt(b[0], 10) - parseInt(a[0], 10))
      .forEach(([d, c]) => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = `${d} (${c})`;
        decSel.appendChild(opt);
      });

    // Rating buckets
    const ratingSel = $('ratingFilter');
    const buckets = ['9plus', '8plus', '7plus', '6plus', 'below6', 'unrated'];
    buckets.forEach(b => {
      const c = items.filter(it => matchesRating(it, b)).length;
      if (!c) return;
      const opt = document.createElement('option');
      opt.value = b;
      opt.textContent = `${ratingBucketLabel(b)} (${c})`;
      ratingSel.appendChild(opt);
    });

    // Meetup
    const meetupSel = $('meetupFilter');
    episodes
      .filter(ep => items.some(it => it.recommendations.some(r => r.meetupNumber === ep.number)))
      .forEach(ep => {
        const opt = document.createElement('option');
        opt.value = String(ep.number);
        opt.textContent = `#${ep.number} · ${ep.date}`;
        meetupSel.appendChild(opt);
      });
  }

  function renderCategoryPills() {
    const cats = [
      ['all', '✨ All'],
      ['tv', '📺 TV Shows'],
      ['movie', '🎬 Movies'],
      ['anime', '🌸 Anime'],
      ['doc', '🎙 Docs'],
      ['favorites', '🔥 Club Favs (2×+)'],
      ['anti', '🚫 Skip Warnings'],
      ['watchlist', '★ Watchlist'],
    ];
    const container = $('typePills');
    container.innerHTML = cats.map(([key, label]) => {
      const count = items.filter(it => matchesCategory(it, key)).length;
      if (key === 'doc' && count === 0) return '';
      return `<button class="type-pill ${state.category === key ? 'active' : ''}" data-cat="${key}">${esc(label)} <span class="pill-num">${count}</span></button>`;
    }).join('');
    container.querySelectorAll('.type-pill').forEach(btn => {
      btn.onclick = () => {
        state.category = btn.dataset.cat;
        renderCategoryPills();
        renderCatalog();
      };
    });
  }

  function getFilteredItems() {
    const q = state.search.trim().toLowerCase();
    const meetupNum = state.meetup ? parseInt(state.meetup, 10) : null;

    const list = items.filter(it => {
      if (!matchesCategory(it, state.category)) return false;
      if (state.genre && !(it.genres || []).includes(state.genre)) return false;
      if (state.member && !(it.recommenders || []).includes(state.member)) return false;
      if (state.decade && decadeOf(it.year) !== state.decade) return false;
      if (state.rating && !matchesRating(it, state.rating)) return false;
      if (meetupNum && !it.recommendations.some(r => r.meetupNumber === meetupNum)) return false;
      if (state.hideWatched && watchedSet.has(it.id)) return false;
      if (q) {
        const hay = [
          it.title,
          ...(it.rawTitles || []),
          it.summary,
          it.review,
          it.type,
          it.director,
          it.network,
          it.country,
          it.language,
          ...(it.genres || []),
          ...(it.recommenders || []),
          ...it.recommendations.map(r => r.meetupLabel + ' ' + r.date),
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (state.sort) {
        case 'count':
          return (b.count - a.count) || ((normalizedScore(b) || 0) - (normalizedScore(a) || 0)) || a.title.localeCompare(b.title);
        case 'rating':
          return ((normalizedScore(b) ?? -1) - (normalizedScore(a) ?? -1)) || a.title.localeCompare(b.title);
        case 'rt':
          return ((b.rtScore || -1) - (a.rtScore || -1)) || ((normalizedScore(b) || -1) - (normalizedScore(a) || -1)) || a.title.localeCompare(b.title);
        case 'meetup':
          return (b.latestMeetup - a.latestMeetup) || a.title.localeCompare(b.title);
        case 'year':
          return ((b.year || 0) - (a.year || 0)) || a.title.localeCompare(b.title);
        case 'yearAsc':
          return ((a.year || 9999) - (b.year || 9999)) || a.title.localeCompare(b.title);
        case 'title':
          return a.title.localeCompare(b.title);
        case 'featured':
        default:
          return featuredScore(b) - featuredScore(a);
      }
    });

    return list;
  }

  function renderActiveChips() {
    const chips = [];
    if (state.search) chips.push([`“${state.search}”`, () => { state.search = ''; $('searchInput').value = ''; $('searchClear').hidden = true; }]);
    if (state.member) chips.push([`By ${state.member}`, () => { state.member = ''; $('memberFilter').value = ''; }]);
    if (state.genre) chips.push([state.genre, () => { state.genre = ''; $('genreFilter').value = ''; }]);
    if (state.decade) chips.push([state.decade, () => { state.decade = ''; $('decadeFilter').value = ''; }]);
    if (state.rating) chips.push([ratingBucketLabel(state.rating), () => { state.rating = ''; $('ratingFilter').value = ''; }]);
    if (state.meetup) chips.push([`Meet Up #${state.meetup}`, () => { state.meetup = ''; $('meetupFilter').value = ''; }]);
    if (state.hideWatched) chips.push(['Unwatched only', () => { state.hideWatched = false; $('hideWatchedToggle').checked = false; }]);

    const hasAny = chips.length > 0 || state.category !== 'all';
    $('resetFiltersBtn').hidden = !hasAny;

    const wrap = $('activeFilterChips');
    wrap.innerHTML = chips.map(([label], i) => `<button class="chip-dismiss" data-ci="${i}">${esc(label)} ×</button>`).join('');
    wrap.querySelectorAll('.chip-dismiss').forEach(btn => {
      btn.onclick = () => {
        chips[Number(btn.dataset.ci)][1]();
        renderCatalog();
      };
    });
  }

  function renderCatalog() {
    const list = getFilteredItems();
    state.filteredIds = list.map(it => it.id);
    const grid = $('catalogGrid');
    grid.classList.toggle('list-view', state.layout === 'list');
    $('resultsCount').textContent = `Showing ${list.length} of ${items.length} recommendations`;
    renderActiveChips();

    if (!list.length) {
      grid.innerHTML = '';
      $('emptyState').hidden = false;
      return;
    }
    $('emptyState').hidden = true;

    grid.innerHTML = list.map(it => {
      const rBadge = bestRatingLabel(it);
      const inWL = watchlistSet.has(it.id);
      const isWatched = watchedSet.has(it.id);
      const recsText = it.recommenders.slice(0, 2).join(', ') + (it.recommenders.length > 2 ? ` +${it.recommenders.length - 2}` : '');
      const typeLabel = displayType(it);
      const metaBits = [`<span class="type-tag ${typeClass(it)}">${esc(typeLabel)}</span>`];
      if (it.yearDisplay) metaBits.push(`<span>${esc(it.yearDisplay)}</span>`);
      if (it.genres?.length && it.genres[0].toLowerCase() !== typeLabel.toLowerCase()) {
        metaBits.push(`<span>· ${esc(it.genres[0])}</span>`);
      }

      return `
        <article class="card ${it.antiRec ? 'anti-rec' : ''} ${(inWL || isWatched) ? 'has-state' : ''}" data-id="${esc(it.id)}">
          <div class="card-poster">
            ${posterHtml(it)}
            <div class="card-overlay-top">
              <div style="display:flex;gap:0.3rem;flex-wrap:wrap;">
                ${it.antiRec ? '<span class="badge-float anti">DON’T WATCH</span>' : ''}
                ${!it.antiRec && it.count >= 2 ? `<span class="badge-float count">${it.count}× REC</span>` : ''}
              </div>
              ${rBadge ? `<span class="badge-float rating">${esc(rBadge.icon)} ${esc(rBadge.val)}</span>` : ''}
            </div>
            <div class="card-quick-actions">
              <button class="quick-btn ${inWL ? 'active' : ''}" data-action="wl" data-id="${esc(it.id)}" title="${inWL ? 'Remove from Watchlist' : 'Add to Watchlist'}" aria-label="Toggle watchlist">${inWL ? '★' : '☆'}</button>
              <button class="quick-btn watched ${isWatched ? 'active' : ''}" data-action="watched" data-id="${esc(it.id)}" title="${isWatched ? 'Mark unwatched' : 'Mark watched'}" aria-label="Toggle watched">✓</button>
            </div>
          </div>
          <div class="card-body">
            <h3 class="card-title">${esc(it.title)}</h3>
            <div class="card-meta">${metaBits.join('')}</div>
            <p class="card-summary">${esc(it.summary || it.review || 'Click to see full summary and review.')}</p>
            <div class="card-footer">
              <span class="card-recommenders" title="${esc(it.recommenders.join(', '))}">By ${esc(recsText || 'Club')}</span>
              <span class="card-meetup">#${it.latestMeetup}</span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.card').forEach(card => {
      card.addEventListener('click', e => {
        const btn = e.target.closest('button[data-action]');
        if (btn) {
          e.stopPropagation();
          const id = btn.dataset.id;
          if (btn.dataset.action === 'wl') toggleWatchlist(id);
          else if (btn.dataset.action === 'watched') toggleWatched(id);
          return;
        }
        openModal(card.dataset.id);
      });
    });
  }

  function toggleWatchlist(id) {
    const it = itemById.get(id);
    if (watchlistSet.has(id)) {
      watchlistSet.delete(id);
      showToast(`Removed “${it?.title || id}” from Watchlist`);
    } else {
      watchlistSet.add(id);
      showToast(`Saved “${it?.title || id}” to Watchlist ★`);
    }
    saveUserState();
    renderCategoryPills();
    renderCatalog();
  }

  function toggleWatched(id) {
    const it = itemById.get(id);
    if (watchedSet.has(id)) {
      watchedSet.delete(id);
      showToast(`Marked “${it?.title || id}” unwatched`);
    } else {
      watchedSet.add(id);
      showToast(`Checked off “${it?.title || id}” ✓`);
    }
    saveUserState();
    renderCatalog();
  }

  function resetAllFilters() {
    state.category = 'all';
    state.search = '';
    state.genre = '';
    state.member = '';
    state.decade = '';
    state.rating = '';
    state.meetup = '';
    state.hideWatched = false;
    $('searchInput').value = '';
    $('searchClear').hidden = true;
    $('genreFilter').value = '';
    $('memberFilter').value = '';
    $('decadeFilter').value = '';
    $('ratingFilter').value = '';
    $('meetupFilter').value = '';
    $('hideWatchedToggle').checked = false;
    renderCategoryPills();
    renderCatalog();
  }

  // Modal
  function openModal(id) {
    const it = itemById.get(id);
    if (!it) return;
    state.activeModalId = id;
    const modal = $('detailModal');
    modal.hidden = false;
    document.body.style.overflow = 'hidden';

    $('modalBackdrop').style.backgroundImage = it.image ? `url("${it.image.replace(/"/g, '%22')}")` : 'none';

    const inWL = watchlistSet.has(id);
    const isWatched = watchedSet.has(id);

    const ratingsHtml = [];
    if (it.rating) ratingsHtml.push(`<div class="rating-box"><strong>★ ${it.rating.toFixed(1)}/10</strong><span>${esc(it.ratingSource || 'Rating')}</span></div>`);
    if (it.rtScore) ratingsHtml.push(`<div class="rating-box"><strong>🍅 ${it.rtScore}%</strong><span>Rotten Tomatoes</span></div>`);
    if (it.metacritic) ratingsHtml.push(`<div class="rating-box"><strong>${it.metacritic}/100</strong><span>Metacritic</span></div>`);
    if (!it.antiRec) ratingsHtml.push(`<div class="rating-box"><strong>${it.count}×</strong><span>Club Recs</span></div>`);

    const metaItems = [];
    if (it.yearDisplay) metaItems.push(['Release', it.yearDisplay]);
    if (it.runtime) metaItems.push(['Format / Runtime', it.runtime]);
    if (it.genres?.length) metaItems.push(['Genres', it.genres.join(', ')]);
    if (it.network) metaItems.push(['Network / Studio', it.network]);
    if (it.director) metaItems.push(['Director', it.director]);
    if (it.country) metaItems.push(['Country', it.country]);
    if (it.language) metaItems.push(['Language', it.language]);
    if (it.sourcesUsed?.length) metaItems.push(['Sources', it.sourcesUsed.join(' · ')]);

    const extLinks = [];
    if (it.links?.imdb) extLinks.push(`<a class="btn-outline btn-sm" href="${esc(it.links.imdb)}" target="_blank" rel="noopener noreferrer">IMDb ↗</a>`);
    if (it.links?.wikipedia) extLinks.push(`<a class="btn-outline btn-sm" href="${esc(it.links.wikipedia)}" target="_blank" rel="noopener noreferrer">Wikipedia ↗</a>`);
    if (it.links?.tvmaze) extLinks.push(`<a class="btn-outline btn-sm" href="${esc(it.links.tvmaze)}" target="_blank" rel="noopener noreferrer">TVMaze ↗</a>`);
    if (it.links?.mal) extLinks.push(`<a class="btn-outline btn-sm" href="${esc(it.links.mal)}" target="_blank" rel="noopener noreferrer">MyAnimeList ↗</a>`);
    if (it.links?.apple) extLinks.push(`<a class="btn-outline btn-sm" href="${esc(it.links.apple)}" target="_blank" rel="noopener noreferrer">Apple TV ↗</a>`);

    const histHtml = it.recommendations.map(r => {
      const noteBits = [];
      if (r.note) noteBits.push(r.note);
      if (r.rawTitle && r.rawTitle !== it.title) noteBits.push(`Listed as: “${r.rawTitle}”`);
      return `
        <div class="rec-hist-item">
          <div>
            <span class="person-link" data-jump-member="${esc(r.person)}">${esc(r.person)}</span>
            ${r.antiRec ? '<span class="pill pill-crimson" style="margin-left:0.4rem;">DO NOT WATCH</span>' : ''}
            ${noteBits.length ? `<div style="font-size:0.74rem;color:var(--muted);margin-top:0.15rem;">${esc(noteBits.join(' · '))}</div>` : ''}
          </div>
          <span class="pill">${esc(r.meetupLabel)} · ${esc(r.date)}</span>
        </div>
      `;
    }).join('');

    $('modalBody').innerHTML = `
      <div>
        <div class="modal-poster">${posterHtml(it, true)}</div>
        <div class="modal-left-actions">
          <button class="btn-outline ${inWL ? 'active-state' : ''}" id="modalWlBtn">${inWL ? '★ In My Watchlist' : '+ Add to Watchlist'}</button>
          <button class="btn-outline ${isWatched ? 'active-state' : ''}" id="modalWatchedBtn">${isWatched ? '✓ Watched' : 'Mark as Watched'}</button>
        </div>
      </div>
      <div>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;">
          <span class="pill pill-${typeClass(it) === 'movie' ? 'coral' : typeClass(it) === 'tv' ? 'sky' : typeClass(it) === 'anime' ? 'grape' : 'emerald'}">${esc(displayType(it))}</span>
          ${it.yearDisplay ? `<span class="pill">${esc(it.yearDisplay)}</span>` : ''}
          ${it.count >= 2 && !it.antiRec ? `<span class="pill pill-gold">🔥 Club Favorite (${it.count}×)</span>` : ''}
          ${it.note ? `<span class="pill">${esc(it.note)}</span>` : ''}
        </div>
        <h2 class="modal-title" id="modalTitle">${esc(it.title)}</h2>
        ${it.antiRec ? '<div class="anti-banner"><strong>Heads up — Skip Warning:</strong> Flagged as “DO NOT WATCH” during our meetup.</div>' : ''}
        ${ratingsHtml.length ? `<div class="ratings-row">${ratingsHtml.join('')}</div>` : ''}

        <div class="modal-section">
          <h3>Summary</h3>
          <p>${esc(it.summary || 'No web summary found yet for this title.')}</p>
        </div>

        ${it.review ? `
        <div class="modal-section">
          <h3>Critical Reception &amp; Reviews</h3>
          <div class="review-box">
            <p>${esc(it.review)}</p>
            <span class="review-attr">Excerpt summarized from ${it.links?.wikipedia ? 'Wikipedia critical reception' : 'web sources'}</span>
          </div>
        </div>` : ''}

        ${metaItems.length ? `
        <div class="modal-section">
          <h3>Details</h3>
          <div class="meta-grid">
            ${metaItems.map(([k, v]) => `<div class="meta-item"><span>${esc(k)}</span>${esc(v)}</div>`).join('')}
          </div>
        </div>` : ''}

        <div class="modal-section">
          <h3>Recommended by the Club</h3>
          <div class="rec-history">${histHtml}</div>
        </div>

        ${extLinks.length ? `
        <div class="modal-section">
          <h3>Explore on the Web</h3>
          <div class="ext-links">${extLinks.join('')}</div>
        </div>` : ''}
      </div>
    `;

    $('modalWlBtn').onclick = () => { toggleWatchlist(id); openModal(id); };
    $('modalWatchedBtn').onclick = () => { toggleWatched(id); openModal(id); };
    $('modalBody').querySelectorAll('[data-jump-member]').forEach(el => {
      el.onclick = () => { closeModal(); jumpToMember(el.dataset.jumpMember); };
    });
  }

  function closeModal() {
    state.activeModalId = null;
    $('detailModal').hidden = true;
    document.body.style.overflow = '';
  }

  function stepModal(delta) {
    if (!state.activeModalId || !state.filteredIds.length) return;
    const idx = state.filteredIds.indexOf(state.activeModalId);
    if (idx === -1) return;
    const nextIdx = (idx + delta + state.filteredIds.length) % state.filteredIds.length;
    openModal(state.filteredIds[nextIdx]);
  }

  function jumpToMember(name) {
    switchTab('discover');
    resetAllFilters();
    state.member = name;
    $('memberFilter').value = name;
    renderCatalog();
    window.scrollTo({ top: 360, behavior: 'smooth' });
  }

  // Meetups Timeline View
  function findItemByRecTitle(title) {
    const t = title.toLowerCase();
    return items.find(it => it.title.toLowerCase() === t || (it.rawTitles || []).some(rt => rt.toLowerCase() === t));
  }

  function renderMeetups(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const list = episodes.filter(ep => {
      if (!q) return true;
      const hay = [
        ep.label, ep.date, ep.note,
        ...ep.entries.flatMap(e => [e.person, ...(e.recommended || []), ...(e.discussed || [])]),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });

    $('meetupsList').innerHTML = list.map((ep, idx) => {
      const recCount = ep.entries.reduce((a, e) => a + (e.recommended?.length || 0), 0);
      const discCount = ep.entries.reduce((a, e) => a + (e.discussed?.length || 0), 0);
      const rowsHtml = ep.entries.length
        ? ep.entries.map(e => `
          <div class="meetup-row">
            <div class="mr-person" data-member="${esc(e.person)}">${esc(e.person || 'Member')}</div>
            <div>
              <span class="mr-label">Recommended</span>
              <div class="chip-list">
                ${(e.recommended || []).length
                  ? e.recommended.map(t => {
                      const found = findItemByRecTitle(t);
                      return found
                        ? `<button class="rec-chip ${found.antiRec ? 'anti' : ''}" data-open="${esc(found.id)}">${esc(found.title)}${found.antiRec ? ' ⚠' : ''}</button>`
                        : `<span class="disc-chip">${esc(t)}</span>`;
                    }).join('')
                  : '<span style="font-size:0.78rem;color:var(--muted);">—</span>'}
              </div>
            </div>
            <div>
              <span class="mr-label">Discussed</span>
              <div class="chip-list">
                ${(e.discussed || []).length
                  ? e.discussed.map(t => `<span class="disc-chip">${esc(t)}</span>`).join('')
                  : '<span style="font-size:0.78rem;color:var(--muted);">—</span>'}
              </div>
            </div>
          </div>`).join('')
        : '<div style="padding:1rem 0;color:var(--muted);font-size:0.86rem;">No entries logged for this meetup session.</div>';

      return `
        <article class="meetup-card ${(!q && idx > 5) ? 'collapsed' : ''}">
          <div class="meetup-header">
            <div class="meetup-title-row">
              <span class="meetup-num">#${ep.number}</span>
              <span class="meetup-date">${esc(ep.date)}</span>
              ${ep.note ? `<span class="pill pill-gold">${esc(ep.note)}</span>` : ''}
            </div>
            <div class="meetup-counts">
              <span class="pill">${ep.entries.length} members</span>
              <span class="pill pill-coral">${recCount} recs</span>
              <span class="pill pill-sky">${discCount} discussed</span>
            </div>
          </div>
          <div class="meetup-rows">${rowsHtml}</div>
        </article>
      `;
    }).join('');

    $('meetupsList').querySelectorAll('.meetup-header').forEach(hdr => {
      hdr.onclick = () => hdr.closest('.meetup-card').classList.toggle('collapsed');
    });
    $('meetupsList').querySelectorAll('[data-open]').forEach(btn => {
      btn.onclick = e => { e.stopPropagation(); openModal(btn.dataset.open); };
    });
    $('meetupsList').querySelectorAll('[data-member]').forEach(el => {
      el.onclick = e => { e.stopPropagation(); if (el.dataset.member) jumpToMember(el.dataset.member); };
    });
  }

  // Members View
  function renderMembers(filterText = '') {
    const q = filterText.trim().toLowerCase();
    const enrichedMembers = members.map(m => {
      const picks = items.filter(it => (it.recommenders || []).includes(m.name));
      const gCounts = new Map();
      for (const p of picks) {
        for (const g of p.genres || []) gCounts.set(g, (gCounts.get(g) || 0) + 1);
      }
      const topGenres = [...gCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
      return { ...m, picks, topGenres };
    }).filter(m => {
      if (!q) return true;
      return [m.name, ...m.picks.map(p => p.title), ...m.topGenres].join(' ').toLowerCase().includes(q);
    });

    $('membersGrid').innerHTML = enrichedMembers.map(m => `
      <div class="member-card">
        <div class="member-top">
          <div class="member-id">
            <div class="avatar">${esc((m.name || '?')[0].toUpperCase())}</div>
            <div>
              <h3 class="member-name">${esc(m.name)}</h3>
              <div class="member-stats">${m.recommendationsCount} rec${m.recommendationsCount === 1 ? '' : 's'} · ${m.meetingsCount} meetup${m.meetingsCount === 1 ? '' : 's'}</div>
            </div>
          </div>
          ${m.picks.length ? `<button class="btn-outline btn-sm" data-filter-member="${esc(m.name)}">View all</button>` : ''}
        </div>
        ${m.topGenres.length ? `<div class="chip-list">${m.topGenres.map(g => `<span class="disc-chip">${esc(g)}</span>`).join('')}</div>` : ''}
        <div class="member-picks">
          ${m.picks.slice(0, 5).map(p => `<button class="rec-chip ${p.antiRec ? 'anti' : ''}" data-open="${esc(p.id)}">${esc(p.title)}</button>`).join('')}
          ${m.picks.length > 5 ? `<span class="disc-chip">+${m.picks.length - 5} more</span>` : ''}
          ${!m.picks.length ? '<span style="font-size:0.78rem;color:var(--muted);">Joined discussions</span>' : ''}
        </div>
      </div>
    `).join('');

    $('membersGrid').querySelectorAll('[data-open]').forEach(btn => {
      btn.onclick = () => openModal(btn.dataset.open);
    });
    $('membersGrid').querySelectorAll('[data-filter-member]').forEach(btn => {
      btn.onclick = () => jumpToMember(btn.dataset.filterMember);
    });
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.nav-tab').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    $(`view-${tab}`).classList.add('active');
    if (tab === 'meetups' && !$('meetupsList').children.length) renderMeetups($('meetupSearchInput').value);
    if (tab === 'members' && !$('membersGrid').children.length) renderMembers($('memberSearchInput').value);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach(btn => btn.onclick = () => switchTab(btn.dataset.tab));
    $('brandHome').onclick = e => { e.preventDefault(); switchTab('discover'); resetAllFilters(); };

    $('btnWatchlistShortcut').onclick = () => {
      switchTab('discover');
      state.category = state.category === 'watchlist' ? 'all' : 'watchlist';
      renderCategoryPills();
      renderCatalog();
      window.scrollTo({ top: 380, behavior: 'smooth' });
    };

    $('btnSurprise').onclick = () => {
      const pool = (state.filteredIds.length ? state.filteredIds.map(id => itemById.get(id)) : items)
        .filter(it => it && !it.antiRec && !watchedSet.has(it.id));
      const list = pool.length ? pool : items.filter(it => !it.antiRec);
      const pick = list[Math.floor(Math.random() * list.length)];
      if (pick) openModal(pick.id);
    };

    $('heroPrev').onclick = () => {
      state.spotlightIdx = (state.spotlightIdx - 1 + state.spotlightItems.length) % state.spotlightItems.length;
      renderSpotlight();
    };
    $('heroNext').onclick = () => {
      state.spotlightIdx = (state.spotlightIdx + 1) % state.spotlightItems.length;
      renderSpotlight();
    };

    let searchDebounce = null;
    $('searchInput').addEventListener('input', e => {
      const val = e.target.value;
      $('searchClear').hidden = !val;
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => { state.search = val; renderCatalog(); }, 120);
    });
    $('searchClear').onclick = () => {
      $('searchInput').value = '';
      $('searchClear').hidden = true;
      state.search = '';
      renderCatalog();
      $('searchInput').focus();
    };

    $('sortSelect').onchange = e => { state.sort = e.target.value; renderCatalog(); };
    $('memberFilter').onchange = e => { state.member = e.target.value; renderCatalog(); };
    $('genreFilter').onchange = e => { state.genre = e.target.value; renderCatalog(); };
    $('decadeFilter').onchange = e => { state.decade = e.target.value; renderCatalog(); };
    $('ratingFilter').onchange = e => { state.rating = e.target.value; renderCatalog(); };
    $('meetupFilter').onchange = e => { state.meetup = e.target.value; renderCatalog(); };
    $('hideWatchedToggle').onchange = e => { state.hideWatched = e.target.checked; renderCatalog(); };
    $('resetFiltersBtn').onclick = resetAllFilters;
    $('emptyResetBtn').onclick = resetAllFilters;

    document.querySelectorAll('.toggle-btn').forEach(btn => {
      btn.onclick = () => {
        state.layout = btn.dataset.layout;
        document.querySelectorAll('.toggle-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderCatalog();
      };
    });

    $('meetupSearchInput').addEventListener('input', e => renderMeetups(e.target.value));
    $('memberSearchInput').addEventListener('input', e => renderMembers(e.target.value));

    $('modalClose').onclick = closeModal;
    $('modalPrev').onclick = () => stepModal(-1);
    $('modalNext').onclick = () => stepModal(1);
    $('detailModal').addEventListener('click', e => { if (e.target === $('detailModal')) closeModal(); });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && state.activeModalId) closeModal();
      else if (e.key === 'ArrowLeft' && state.activeModalId) stepModal(-1);
      else if (e.key === 'ArrowRight' && state.activeModalId) stepModal(1);
      else if (e.key === '/' && !state.activeModalId && state.tab === 'discover' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT') {
        e.preventDefault();
        $('searchInput').focus();
      }
    });

    $('btnExportList').onclick = () => {
      const lines = [
        'OWL Watch Club — My Watchlist & Watched',
        '========================================',
        '',
        `WATCHLIST (${watchlistSet.size}):`,
        ...[...watchlistSet].map(id => `- ${itemById.get(id)?.title || id}`),
        '',
        `WATCHED (${watchedSet.size}):`,
        ...[...watchedSet].map(id => `- ${itemById.get(id)?.title || id}`),
      ].join('\n');
      const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'owl-my-watchlist.txt';
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('Exported owl-my-watchlist.txt');
    };
  }

  // Boot
  updateWatchlistBadge();
  renderStats();
  populateFilters();
  renderCategoryPills();
  initSpotlight();
  startSpotlightAuto();
  renderCatalog();
  bindEvents();
})();
