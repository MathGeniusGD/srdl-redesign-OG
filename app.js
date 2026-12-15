const SOURCE = 'https://raw.githubusercontent.com/The-MathGenius-Demon-List/SRDL/main/data';
const CACHE_KEY = 'srdl-redesign-live-data-v3';
const CACHE_TTL = 20 * 60 * 1000;
const CORE_PROGRESS_CAP = 99;
const state = { levels: [], players: [], corePlayers: [], coreExtraRecords: [], activeFilter: 'all', selectedPlayer: 0, sortMode: 'rank-asc' };
const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const percentFor = (level) => number(level.percentToQualify, 100);
const round3 = (value) => Math.round((value + Number.EPSILON) * 1000) / 1000;
const formatPoints = (value) => number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatCorePoints = (value) => number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function youtubeId(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    let id = '';
    if (host === 'youtu.be') id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    else if (['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)) {
      id = parsed.searchParams.get('v') || parsed.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] || '';
    }
    return /^[\w-]{11}$/.test(id) ? id : '';
  } catch { return ''; }
}
function safeExternalUrl(url) {
  try { const parsed = new URL(url); return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : ''; }
  catch { return ''; }
}

function playerFlag(user) {
  const normalized = String(user || '').trim().toLocaleLowerCase();
  if (normalized === 'matsuba') return '<img class="player-flag custom-player-flag" src="navajo-flag.webp" alt="Navajo flag" title="Navajo flag">';
  if (normalized === 'hydra') return '<img class="player-flag custom-player-flag" src="super-straight-flag.png" alt="Super-Straight flag" title="Super-Straight flag">';
  const country = normalized === 'whitechocolate' ? ['ca', 'Canada'] : normalized === 'killer' ? ['de', 'Germany'] : normalized === 'zenmode' ? ['au', 'Australia'] : normalized === 'iconic' ? ['jm', 'Jamaica'] : normalized === 'thegoldenbo' ? ['kp', 'North Korea'] : ['us', 'United States'];
  return `<span class="fi fi-${country[0]} player-flag" role="img" aria-label="${country[1]} flag" title="${country[1]}"></span>`;
}

function recordVideoUrl(record) {
  const preferred = [record?.link, record?.videoLink, record?.videoUrl, record?.videoURL, record?.video, record?.url, record?.proofLink, record?.proof, record?.youtube, record?.youtubeUrl];
  const candidates = [...preferred, ...Object.values(record || {})];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    const value = candidate.trim();
    const urlLike = /^(?:https?:\/\/|\/\/|www\.|(?:m\.)?youtube\.com\/|youtu\.be\/)/i.test(value);
    if (!urlLike) continue;
    const normalized = safeExternalUrl(value.startsWith('//') ? `https:${value}` : safeExternalUrl(value) || `https://${value.replace(/^www\./i, 'www.')}`);
    if (normalized) return normalized;
  }
  return '';
}

function levelScore(basePoints, percent, qualify) {
  if (percent < qualify) return 0;
  if (percent >= 100) return Math.max(round3(basePoints), 0);
  const progressRatio = (percent - qualify) / (100 - qualify);
  return Math.max(round3(basePoints * (0.1 + progressRatio * 0.4)), 0);
}

function coreBoardPoints(basePoints, percent) {
  const progress = Math.min(100, Math.max(0, number(percent)));
  if (progress >= 100) return Math.max(round3(number(basePoints)), 0);
  const progressReward = 0.9 * Math.min(progress, CORE_PROGRESS_CAP) / CORE_PROGRESS_CAP;
  return Math.max(round3(number(basePoints) * progressReward), 0);
}

function corePlacement(rank, percent, maxRank = state.levels.length || 1) {
  const h = Math.min(Math.max(1, rank), Math.max(1, maxRank));
  if (percent >= 100) return h;
  if (percent <= 0) return null;
  const progress = percent / 100;
  return Math.min(maxRank, h / (progress * progress));
}

function generalizedMeanMinusThird(values) {
  if (!values.length) return null;
  return Math.pow(values.reduce((sum, value) => sum + Math.pow(value, -1 / 3), 0) / values.length, -3);
}

function victorCount(level) {
  const victors = new Set(level.records.filter((record) => number(record.percent) === 100 && number(record.startPercent) === 0).map((record) => record.user?.trim().toLocaleLowerCase()).filter(Boolean));
  if (level.verifier) victors.add(level.verifier.trim().toLocaleLowerCase());
  return victors.size;
}

function rankTier(rank) {
  if (rank === 1) return 'apex';
  if (rank <= 20) return 'mythic';
  if (rank <= 50) return 'legendary';
  if (rank <= 100) return 'epic';
  if (rank <= 200) return 'rare';
  if (rank <= 350) return 'uncommon';
  return 'common';
}

async function getJson(path) {
  const response = await fetch(`${SOURCE}/${path}`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  return response.json();
}

async function loadLiveData() {
  const progress = $('#load-progress');
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.savedAt < CACHE_TTL && parsed.levels?.length) {
        state.levels = parsed.levels;
        await finishDataLoad();
        return;
      }
    }
  } catch { /* Ignore stale or unavailable local storage. */ }

  try {
    const [paths, rankMap] = await Promise.all([getJson('_list.json'), getJson('_aredl_ranks.json')]);
    if (!Array.isArray(paths) || !paths.length) throw new Error('The SRDL list is empty or unavailable.');
    const loaded = new Array(paths.length);
    let cursor = 0;
    let finished = 0;
    const workers = Array.from({ length: Math.min(18, paths.length) }, async () => {
      while (cursor < paths.length) {
        const index = cursor++;
        const path = paths[index];
        try {
          const source = await getJson(`${encodeURIComponent(path)}.json`);
          loaded[index] = { ...source, path, rank: index + 1, aredlRank: number(rankMap?.[path]?.rank, NaN), records: Array.isArray(source.records) ? source.records : [] };
        } catch (error) {
          loaded[index] = { path, rank: index + 1, name: path, author: '—', verifier: '', percentToQualify: 100, records: [], loadError: true };
          console.warn(`SRDL level data unavailable for ${path}`, error);
        }
        finished++;
        if (finished % 20 === 0 || finished === paths.length) progress.textContent = `Loading level data ${finished.toLocaleString()} / ${paths.length.toLocaleString()}…`;
      }
    });
    await Promise.all(workers);
    if (!loaded.some((level) => !level.loadError)) throw new Error('No individual level files could be loaded.');
    state.levels = assignLevelPoints(loaded);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), levels: state.levels })); } catch { /* The site still works when storage is full or disabled. */ }
    await finishDataLoad();
  } catch (error) {
    $('#level-list').innerHTML = `<div class="error-panel"><b>Could not load the live SRDL data.</b><span>${escapeHtml(error.message || 'Check your connection and reload the page.')}</span><button class="primary-button" id="retry-load">Try again</button><small>This prototype reads the current data files from the original SRDL GitHub repository.</small></div>`;
    $('#retry-load')?.addEventListener('click', loadLiveData);
  }
}

function assignLevelPoints(levels) {
  const validRanks = levels.map((level) => level.aredlRank).filter(Number.isFinite);
  const hardest = Math.min(...validRanks);
  const easiest = Math.max(...validRanks);
  const rankedValues = validRanks.map((aredlRank) => {
    const difficulty = Math.min(1, Math.max(0, (easiest - aredlRank) / Math.max(1, easiest - hardest)));
    return Math.max(round3(1 + 999 * Math.pow(difficulty, 4)), 0);
  }).sort((a, b) => b - a);
  const transitionStartRank = 200;
  const transitionEndRank = 282;
  const anchorPoints = rankedValues[Math.min(transitionEndRank - 1, rankedValues.length - 1)] || 1;
  const remainingLevels = rankedValues.length - transitionEndRank;
  let pointIndex = 0;
  return levels.map((level) => {
    if (!Number.isFinite(level.aredlRank)) return { ...level, basePoints: 0 };
    const position = ++pointIndex;
    const current = rankedValues[position - 1] || 1;
    let points = current;
    if (position > transitionStartRank && remainingLevels > 0) {
      const eased = 1 + (anchorPoints - 1) * Math.pow(Math.max(0, (rankedValues.length - position) / remainingLevels), 2.5);
      if (position <= transitionEndRank) {
        const t = (position - transitionStartRank) / (transitionEndRank - transitionStartRank);
        const smooth = t * t * (3 - 2 * t);
        points = current + smooth * (eased - current);
      } else points = eased;
    }
    return { ...level, basePoints: round3(points) };
  });
}

async function finishDataLoad() {
  const levels = state.levels;
  const achievements = buildPlayerAchievements(levels);
  state.players = rankPlayers(achievements);
  state.coreExtraRecords = await getCoreExtraRecords();
  state.corePlayers = buildCorePlayers(achievements, state.coreExtraRecords);
  $('#hero-level-count').textContent = levels.length.toLocaleString();
  $('#hero-player-count').textContent = state.players.length.toLocaleString();
  const recordCount = levels.reduce((count, level) => count + level.records.length + (level.verifier ? 1 : 0), 0);
  $('#hero-record-count').textContent = recordCount.toLocaleString();
  $('#hero-top-level').textContent = levels[0]?.name || '—';
  $('#hero-top-caption').textContent = levels[0] ? `#1 · ${formatPoints(levels[0].basePoints)} points` : 'no levels loaded';
  $('#filter-all-count').textContent = levels.length.toLocaleString();
  $('#total-count').textContent = levels.length.toLocaleString();
  renderLevels();
  renderPlayers();
  renderCoreBoard();
  $('#spin').disabled = false;
}

async function getCoreExtraRecords() {
  try {
    const response = await fetch('./coreboard-extra-records.json', { cache: 'no-cache' });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Could not load optional CoreBoard records (${response.status})`);
    const data = await response.json();
    return Array.isArray(data.records) ? data.records : [];
  } catch (error) {
    console.warn('Optional off-list CoreBoard records unavailable', error);
    return [];
  }
}

function buildPlayerAchievements(levels) {
  const byPlayer = new Map();
  const add = (user, level, progress, link, type) => {
    if (!user) return;
    const key = user.trim().toLocaleLowerCase();
    if (!key) return;
    if (!byPlayer.has(key)) byPlayer.set(key, { user: user.trim(), achievements: [] });
    const player = byPlayer.get(key);
    if (user.trim().length > player.user.length) player.user = user.trim();
    const minimumPercent = progress.startPercent > 0 ? 0 : percentFor(level);
    const points = levelScore(level.basePoints, progress.percent, minimumPercent);
    const duplicate = player.achievements.find((item) => item.path === level.path && item.startPercent === progress.startPercent && item.endPercent === progress.endPercent);
    if (duplicate) {
      if (type === 'verified') duplicate.type = 'verified';
      if (!duplicate.link && link) duplicate.link = link;
      return;
    }
    player.achievements.push({ rank: level.rank, path: level.path, level: level.name, ...progress, qualify: minimumPercent, points, basePoints: number(level.basePoints), type, link: link || '' });
  };
  levels.forEach((level) => {
    level.records.forEach((record) => {
      const progress = normalizeRecordProgress(record);
      if (progress) add(record.user, level, progress, recordVideoUrl(record), progress.isClear ? 'completed' : 'progress');
    });
    if (level.verifier) add(level.verifier, level, normalizeRecordProgress({ percent: 100 }), level.verification, 'verified');
  });
  return byPlayer;
}

function normalizeRecordProgress(record) {
  const endPercent = number(record.percent, NaN);
  const startPercent = number(record.startPercent, 0);
  if (!Number.isFinite(endPercent) || endPercent < 0 || endPercent > 100 || !Number.isFinite(startPercent) || startPercent < 0 || startPercent >= endPercent) return null;
  const hasStart = startPercent > 0;
  return {
    percent: hasStart ? endPercent - startPercent : endPercent,
    ...(hasStart ? { startPercent } : {}),
    endPercent,
    isClear: !hasStart && endPercent === 100
  };
}

function recordProgressLabel(record) {
  return record.startPercent !== undefined
    ? `${record.startPercent}–${record.endPercent}%`
    : `${record.endPercent}%`;
}

function rankPlayers(achievementMap) {
  return [...achievementMap.values()].map((player) => {
    const achievements = [...player.achievements].sort((a, b) => b.points - a.points || a.rank - b.rank);
    const weighted = achievements.reduce((sum, achievement, index) => {
      const position = index + 1;
      const multiplier = position <= 20 ? 1 : Math.pow(0.71068712, (position - 20) / 20);
      const value = achievement.points * multiplier;
      return sum + (achievement.isClear && value > 0 ? Math.max(value, 0.1) : value);
    }, 0);
    return { user: player.user, achievements, total: round3(weighted) };
  }).sort((a, b) => b.total - a.total || a.user.localeCompare(b.user));
}

function equivalentBasePoints(rank) {
  const ranked = state.levels.filter((level) => Number.isFinite(level.basePoints)).sort((a, b) => a.rank - b.rank);
  if (!ranked.length) return 0;
  const lower = [...ranked].reverse().find((level) => level.rank <= rank) || ranked[0];
  const upper = ranked.find((level) => level.rank >= rank) || ranked.at(-1);
  if (lower.rank === upper.rank) return number(lower.basePoints);
  const ratio = (rank - lower.rank) / (upper.rank - lower.rank);
  return round3(number(lower.basePoints) + (number(upper.basePoints) - number(lower.basePoints)) * ratio);
}

function resolveCoreAnchor(reference) {
  const key = String(reference || '').trim().toLocaleLowerCase();
  if (!key) return null;
  const matches = state.levels.filter((level) =>
    String(level.path || '').trim().toLocaleLowerCase() === key ||
    String(level.name || '').trim().toLocaleLowerCase() === key
  );
  return matches.length === 1 ? matches[0] : null;
}

function coreRankLabel(record) {
  const rank = Number.isInteger(record.rank) ? record.rank : Number(record.rank.toFixed(2));
  return `${record.isOffList ? '≈' : ''}#${rank}`;
}

function coreProgressLabel(record) {
  return record.startPercent !== undefined
    ? `${record.startPercent}–${record.endPercent}%`
    : `${record.endPercent ?? record.percent}%`;
}

function buildCorePlayers(achievementMap, extraRecords = []) {
  const fallbackRank = Math.max(1, state.levels.length);
  const coreAchievements = new Map([...achievementMap.entries()].map(([key, player]) => [key, { ...player, achievements: [...player.achievements] }]));
  extraRecords.forEach((record) => {
    const user = String(record.user || '').trim();
    const level = String(record.level || '').trim();
    const harderAnchor = resolveCoreAnchor(record.harderAnchor);
    const easierAnchor = resolveCoreAnchor(record.easierAnchor);
    const anchorPosition = number(record.anchorPosition, 0.5);
    const hasValidAnchors = harderAnchor && easierAnchor && harderAnchor.rank < easierAnchor.rank && anchorPosition >= 0 && anchorPosition <= 1;
    const rank = hasValidAnchors
      ? harderAnchor.rank + (easierAnchor.rank - harderAnchor.rank) * anchorPosition
      : NaN;
    const hasRange = record.startPercent !== undefined || record.endPercent !== undefined;
    const startPercent = hasRange ? number(record.startPercent, NaN) : undefined;
    const endPercent = hasRange ? number(record.endPercent ?? record.percent, NaN) : undefined;
    const percent = hasRange ? endPercent - startPercent : number(record.percent, NaN);
    if (!user || !level || !Number.isFinite(percent) || percent <= 0 || percent > 100 || !Number.isFinite(rank) || rank < 1 || rank > fallbackRank) return;
    if (hasRange && (!Number.isFinite(startPercent) || !Number.isFinite(endPercent) || startPercent < 0 || endPercent > 100 || endPercent <= startPercent)) return;
    const key = user.toLocaleLowerCase();
    if (!coreAchievements.has(key)) coreAchievements.set(key, { user, achievements: [] });
    const player = coreAchievements.get(key);
    const stableId = String(record.id || level).trim().toLocaleLowerCase();
    player.achievements.push({
      rank,
      path: `off-list:${stableId}`,
      level,
      percent,
      ...(hasRange ? { startPercent, endPercent } : {}),
      qualify: 0,
      points: 0,
      basePoints: equivalentBasePoints(rank),
      type: percent === 100 ? 'completed' : 'progress',
      link: safeExternalUrl(record.proof || ''),
      isOffList: true,
      source: String(record.source || 'Off-list').trim()
    });
  });
  const byPlayer = [...coreAchievements.values()].map((player) => {
    const bestByLevel = new Map();
    player.achievements.forEach((achievement) => {
      const placement = corePlacement(achievement.rank, achievement.percent, fallbackRank);
      if (placement === null || !Number.isFinite(placement)) return;
      const points = coreBoardPoints(achievement.basePoints, achievement.percent);
      const current = bestByLevel.get(achievement.path);
      if (!current || placement < current.placement) bestByLevel.set(achievement.path, { ...achievement, points, placement });
    });
    const eligible = [...bestByLevel.values()].sort((a, b) => a.placement - b.placement || a.rank - b.rank);
    const top = eligible.slice(0, 10);
    const slots = [...top.map((record) => record.placement), ...Array(Math.max(0, 10 - top.length)).fill(fallbackRank)];
    const score = generalizedMeanMinusThird(slots);
    const corePoints = round3(top.reduce((sum, record) => sum + record.points, 0));
    return { user: player.user, top, score, corePoints, eligibleCount: eligible.length, fallbackRank };
  });
  return byPlayer.filter((player) => player.eligibleCount > 0).sort((a, b) => a.score - b.score || a.user.localeCompare(b.user));
}

function renderLevels() {
  const query = $('#search').value.trim().toLocaleLowerCase();
  const filtered = state.levels.filter((level) => {
    const inFilter = state.activeFilter === 'all' || (state.activeFilter === 'top75' && level.rank <= 75) || (state.activeFilter === 'extended' && level.rank > 75 && level.rank <= 300) || (state.activeFilter === 'rest' && level.rank > 300);
    return inFilter && (!query || `${level.name} ${level.author} ${level.creators?.join(' ') || ''}`.toLocaleLowerCase().includes(query));
  });
  const sorted = [...filtered].sort((a, b) => {
    if (state.sortMode === 'rank-desc') return b.rank - a.rank;
    if (state.sortMode === 'name-asc') return a.name.localeCompare(b.name);
    if (state.sortMode === 'name-desc') return b.name.localeCompare(a.name);
    if (state.sortMode === 'victors-desc') return victorCount(b) - victorCount(a) || a.rank - b.rank;
    if (state.sortMode === 'victors-asc') return victorCount(a) - victorCount(b) || a.rank - b.rank;
    return a.rank - b.rank;
  });
  $('#level-list').innerHTML = sorted.length ? sorted.map((level) => {
    const video = youtubeId(level.verification);
    const thumb = video ? `<img class="thumb-image" src="https://img.youtube.com/vi/${video}/mqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '';
    const victors = victorCount(level);
    return `<button class="level-row tier-${rankTier(level.rank)}" data-path="${escapeHtml(level.path)}"><span class="rank-pill">#${level.rank}</span><span class="level-title"><span class="level-thumb ${level.rank % 3 === 0 ? 'alt' : level.rank % 3 === 1 ? 'pink' : ''}"><span class="thumb-fallback">${String(level.rank).padStart(2, '0')}</span>${thumb}</span><span class="level-copy"><span class="level-name">${escapeHtml(level.name)}</span><span class="level-creator">by ${escapeHtml(level.author || 'Unknown creator')}</span></span></span><span class="level-points">${formatPoints(level.basePoints)}<small> pts</small></span><span class="record-count">${victors.toLocaleString()} <small>${victors === 1 ? 'victor' : 'victors'}</small></span></button>`;
  }).join('') : '<div class="list-footer">No matching levels. Try another search or category.</div>';
  $('#shown-count').textContent = sorted.length.toLocaleString();
  $('#level-list').querySelectorAll('.thumb-image').forEach((image) => {
    image.addEventListener('load', () => image.closest('.level-thumb')?.classList.add('has-thumbnail'), { once: true });
    image.addEventListener('error', () => image.closest('.level-thumb')?.classList.add('thumbnail-error'), { once: true });
    if (image.complete && image.naturalWidth) image.closest('.level-thumb')?.classList.add('has-thumbnail');
  });
  $('#level-list').querySelectorAll('.level-row').forEach((button) => button.addEventListener('click', () => openLevel(button.dataset.path)));
}

function openLevel(path) {
  const level = state.levels.find((item) => item.path === path);
  if (!level) return;
  $('#detail-rank').textContent = `#${level.rank}`;
  $('#detail-rank').className = `detail-placement-badge tier-${rankTier(level.rank)}`;
  $('#detail-points').parentElement.className = `detail-points tier-${rankTier(level.rank)}`;
  $('#detail-points').textContent = formatPoints(level.basePoints);
  $('#detail-name').textContent = level.name;
  $('#detail-creator').textContent = level.author || 'Unknown creator';
  $('#detail-verifier').textContent = level.verifier || 'Unknown';
  $('#verified-by').classList.toggle('hidden', !level.verifier);
  $('#detail-qualify').textContent = `${percentFor(level)}%`;
  const qualifyPoints = $('#qualify-points');
  const qualifyingPercent = percentFor(level);
  qualifyPoints.classList.toggle('hidden', qualifyingPercent >= 100);
  qualifyPoints.textContent = qualifyingPercent < 100 ? `${formatPoints(levelScore(level.basePoints, qualifyingPercent, qualifyingPercent))} pts at qualify` : '';
  $('#detail-id').textContent = level.id || '—';
  const coverThumb = $('#detail-cover-thumb');
  const safeLevelId = /^\d+$/.test(String(level.id ?? '')) ? String(level.id) : '';
  if (safeLevelId) {
    coverThumb.classList.remove('thumbnail-error', 'loaded');
    coverThumb.onload = () => coverThumb.classList.add('loaded');
    coverThumb.onerror = () => coverThumb.classList.add('thumbnail-error');
    coverThumb.src = `https://levelthumbs.prevter.me/thumbnail/${safeLevelId}`;
  } else {
    coverThumb.removeAttribute('src');
    coverThumb.classList.remove('loaded', 'thumbnail-error');
  }
  const records = level.records.map((record) => {
    const progress = normalizeRecordProgress(record);
    return progress ? { user: record.user, ...progress, label: recordProgressLabel(progress), link: recordVideoUrl(record), isVerifier: Boolean(level.verifier && record.user?.toLocaleLowerCase() === level.verifier.toLocaleLowerCase() && progress.isClear) } : null;
  }).filter(Boolean);
  if (level.verifier && !records.some((record) => record.user?.toLocaleLowerCase() === level.verifier.toLocaleLowerCase() && record.isClear)) {
    const progress = normalizeRecordProgress({ percent: 100 });
    records.unshift({ user: level.verifier, ...progress, label: recordProgressLabel(progress), link: level.verification, isVerifier: true });
  }
  $('#detail-record-count').textContent = records.length.toLocaleString();
  $('#records-title').textContent = `Records (${records.length.toLocaleString()})`;
  $('#detail-records').innerHTML = records.length ? records.map((record) => {
    const recordUrl = safeExternalUrl(record.link);
    const playerName = `<button class="record-player-name record-profile-link" type="button" data-player-name="${escapeHtml(record.user)}">${playerFlag(record.user)}${escapeHtml(record.user)}</button>`;
    return `<div class="detail-record ${record.isVerifier ? 'verifier-record' : record.isClear ? 'clear-record' : 'progress-record'}"><span class="percent">${record.label}</span>${playerName}<span class="record-badge" title="${record.isVerifier ? 'Level verifier' : record.isClear ? 'Completed' : 'Progress'}">${record.isVerifier ? '<span class="clean-check" aria-hidden="true"></span> VERIFIED' : record.isClear ? '<span aria-hidden="true">◆</span> CLEAR' : '<span aria-hidden="true">↗</span> PROGRESS'}</span>${recordUrl ? `<a class="record-link" href="${escapeHtml(recordUrl)}" target="_blank" rel="noreferrer" aria-label="Watch ${escapeHtml(record.user)}’s ${record.label} record">↗</a>` : '<span class="record-link record-link-unavailable" aria-hidden="true">↗</span>'}</div>`;
  }).join('') : '<div class="empty-state">No records have been added yet.</div>';
  const video = youtubeId(level.verification);
  const player = $('#verification-player');
  const iframe = $('#verification-iframe');
  if (video) {
    iframe.src = `https://www.youtube-nocookie.com/embed/${video}?rel=0`;
    iframe.title = `${level.name} verification by ${level.verifier || 'the verifier'}`;
    player.classList.remove('hidden');
  } else {
    iframe.removeAttribute('src');
    player.classList.add('hidden');
  }
  const watch = $('#watch-button');
  const verificationUrl = safeExternalUrl(level.verification);
  if (verificationUrl) { watch.href = verificationUrl; watch.classList.remove('hidden'); } else watch.classList.add('hidden');
  $('#level-modal').classList.add('open');
  $('#level-modal').setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  $('#modal-close').focus();
}

function closeLevel() {
  $('#level-modal').classList.remove('open');
  $('#level-modal').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  $('#verification-iframe').removeAttribute('src');
}

async function copyTextToClipboard(value) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* Try the selection-based fallback below. */ }
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.append(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  field.remove();
  return copied;
}

function renderPlayers() {
  $('#player-list').innerHTML = state.players.length ? state.players.map((player, index) => `<button class="player-row ${index === state.selectedPlayer ? 'selected' : ''}" data-player="${index}"><span class="player-rank">#${index + 1}</span><span class="player-name">${playerFlag(player.user)}<b>${escapeHtml(player.user)}</b></span><span class="player-total">${formatPoints(player.total)}<small> pts</small></span></button>`).join('') : '<div class="empty-state">No SRDL records found.</div>';
  $('#player-list').querySelectorAll('.player-row').forEach((button) => button.addEventListener('click', () => {
    state.selectedPlayer = Number(button.dataset.player);
    renderPlayers();
  }));
  const player = state.players[state.selectedPlayer];
  if (!player) { $('#player-profile').innerHTML = '<div class="empty-state">No player selected.</div>'; return; }
  const sorted = [...player.achievements].sort((a, b) => a.rank - b.rank || b.percent - a.percent);
  const completions = sorted.filter((achievement) => achievement.isClear);
  const mainClears = completions.filter((achievement) => achievement.rank <= 75);
  const extendedClears = completions.filter((achievement) => achievement.rank > 75 && achievement.rank <= 300);
  const legacyClears = completions.filter((achievement) => achievement.rank > 300);
  const progressRecords = sorted.filter((achievement) => !achievement.isClear);
  const mainCount = completions.filter((achievement) => achievement.rank <= 75).length;
  const extendedCount = completions.filter((achievement) => achievement.rank > 75 && achievement.rank <= 300).length;
  const legacyCount = completions.filter((achievement) => achievement.rank > 300).length;
  const progress = Math.min(100, player.total / 50000 * 100);
  const achievementRow = (achievement) => `<div class="achievement-row"><span class="achievement-rank">#${achievement.rank}</span><span class="achievement-level">${escapeHtml(achievement.level)}${achievement.type === 'verified' ? '<span class="achievement-verifier-check" title="Verified by this player" aria-label="Verified by this player"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12.5 9.25 18 20.5 6"/></svg></span>' : ''}</span><span class="achievement-percent ${achievement.isClear ? 'complete' : ''}">${recordProgressLabel(achievement)}</span><span class="achievement-points">${formatPoints(achievement.points)}<small>pts</small></span></div>`;
  const achievementGroup = (id, title, items) => items.length ? `<div class="achievement-section-heading" id="achievement-${id}">${title} (${items.length})</div>${items.map(achievementRow).join('')}` : '';
  $('#player-profile').innerHTML = `<div class="profile-topline"><div class="profile-identity"><span class="profile-rank-badge">#${state.selectedPlayer + 1}</span><div><h3>${escapeHtml(player.user)}${playerFlag(player.user)}</h3><div class="profile-counts"><button type="button" data-achievement-target="main" ${mainCount ? '' : 'disabled'}><b>${mainCount}</b> Main Lists</button><button type="button" data-achievement-target="extended" ${extendedCount ? '' : 'disabled'}><b>${extendedCount}</b> Extended Lists</button><button type="button" data-achievement-target="legacy" ${legacyCount ? '' : 'disabled'}><b>${legacyCount}</b> Legacy Lists</button></div></div></div><div class="profile-total"><span>LIST POINTS</span><b>${formatPoints(player.total)}</b><small>pts</small><div class="score-progress-meta"><span>${progress.toFixed(2)}% OF LIST COMPLETED</span><span>/ 50,000 PTS</span></div><div class="score-progress" role="progressbar" aria-label="Progress toward 50,000 list points" aria-valuemin="0" aria-valuemax="50000" aria-valuenow="${Math.min(50000, player.total)}"><span style="width:${progress}%"></span></div></div></div><div class="achievement-heading"><span>SDL RANK</span><span>LEVEL</span><span>RECORD</span><span>LEVEL POINTS</span></div><div class="achievement-list">${achievementGroup('main','Main List',mainClears)}${achievementGroup('extended','Extended List',extendedClears)}${achievementGroup('legacy','Legacy List',legacyClears)}${achievementGroup('progress','Progress Records',progressRecords)}</div>`;
  $('#player-profile').querySelectorAll('[data-achievement-target]').forEach((button) => button.addEventListener('click', () => document.querySelector(`#achievement-${button.dataset.achievementTarget}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
}

function renderCoreBoard() {
  $('#coreboard-list').innerHTML = state.corePlayers.length ? state.corePlayers.map((player, index) => `<button class="coreboard-row" type="button" data-core-player="${index}" aria-label="Open CoreBoard profile for ${escapeHtml(player.user)}"><span class="cb-rank">#${index + 1}</span><b class="cb-player">${playerFlag(player.user)}${escapeHtml(player.user)}</b><strong class="cb-score">${player.score.toFixed(2)}</strong><strong class="cb-points">${formatCorePoints(player.corePoints)} <small>pts</small></strong><span class="cb-records">${player.top.map((record) => `<span class="cb-record" title="${record.isOffList ? `Equivalent placement ${coreRankLabel(record)}` : `SRDL ${coreRankLabel(record)}`} · ${coreProgressLabel(record)} · ${formatCorePoints(record.points)} CoreBoard pts"><b class="cb-record-rank tier-${rankTier(record.rank)}">${coreRankLabel(record)}</b> ${escapeHtml(record.level)}${record.percent < 100 ? ` <em><strong>${coreProgressLabel(record)}</strong></em>` : ''}</span>`).join('')}${player.top.length < 10 ? `<span class="cb-missing">${10 - player.top.length} open slot${player.top.length === 9 ? '' : 's'} counted at #${player.fallbackRank}</span>` : ''}</span></button>`).join('') : '<div class="empty-state">No progress records are available for the CoreBoard yet.</div>';
}

function openCoreProfile(index) {
  const player = state.corePlayers[index];
  if (!player) return;
  const rank = index + 1;
  const baseline = player.fallbackRank;
  const slots = [...player.top.map((record) => record.placement), ...Array(Math.max(0, 10 - player.top.length)).fill(baseline)];
  const inverseRootSum = slots.reduce((sum, placement) => sum + Math.pow(placement, -1 / 3), 0);
  const openSlots = 10 - player.top.length;
  const rows = player.top.map((record) => {
    const share = inverseRootSum ? Math.pow(record.placement, -1 / 3) / inverseRootSum * 100 : 0;
    return `<div class="core-profile-row"><span class="core-profile-placement">${record.placement.toFixed(2)}</span><span class="core-profile-level"><b><i class="cb-record-rank tier-${rankTier(record.rank)}">${coreRankLabel(record)}</i> ${escapeHtml(record.level)}</b><small><strong>${coreProgressLabel(record)}</strong> · ${formatCorePoints(record.points)} pts earned of ${formatCorePoints(record.basePoints)}</small></span><span class="core-profile-influence">${share.toFixed(1)}%<small>formula share</small></span></div>`;
  });
  $('#coreboard-profile-content').innerHTML = `<div class="core-profile-heading"><div><span class="profile-rank-badge">#${rank}</span><div><h2 id="coreboard-profile-title">${escapeHtml(player.user)}${playerFlag(player.user)}</h2><p>CoreBoard Performance Breakdown</p></div></div><div class="core-profile-score"><span>CORE SCORE</span><b>${player.score.toFixed(2)}</b><small>lower is stronger</small></div></div><div class="core-profile-summary"><div><span>RANK</span><b>#${rank}</b></div><div><span>ELIGIBLE RECORDS</span><b>${player.eligibleCount}</b></div><div><span>TOP 10 RECORDS</span><b>${player.top.length} / 10</b></div><div><span>POINTS FROM TOP 10</span><b>${formatCorePoints(player.corePoints)}</b></div></div><div class="core-profile-explainer">Core Score uses the inverse cube root mean of the ten strongest fractional placements; lower is stronger. Fractional placement is the level’s equivalent rank divided by progress squared, so 80% on #20 maps to #31.25. For continuous runs such as 35–100%, progress is the range length (65%); only 0–100% is a full clear. There is no qualify cutoff. Core Points increase proportionally with progress, reaching 90% of the level value at 99%; a full clear earns full points. “Formula share” shows each record’s contribution to Core Score. Core Points are a separate sum for these same counted achievements.</div><div class="core-profile-columns"><span>FRACTIONAL PLACEMENT</span><span>ACHIEVEMENT · AWARDED / POSSIBLE POINTS</span><span>FORMULA SHARE</span></div><div class="core-profile-records">${rows.join('') || '<div class="empty-state">No eligible records.</div>'}</div>${openSlots ? `<p class="core-profile-footnote">${openSlots} open slot${openSlots === 1 ? '' : 's'} use the bottom list placement (#${baseline}) and add 0 Core Points.</p>` : ''}`;
  $('#coreboard-modal').classList.add('open');
  $('#coreboard-modal').setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  $('#coreboard-modal-close').focus();
}

function closeCoreProfile() {
  $('#coreboard-modal').classList.remove('open');
  $('#coreboard-modal').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
}

function showPage(page) {
  document.querySelectorAll('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.page === page));
  $('#list').classList.toggle('hidden', page !== 'list');
  $('#players').classList.toggle('hidden', page !== 'players');
  $('#coreboard').classList.toggle('hidden', page !== 'coreboard');
  $('#roulette').classList.toggle('hidden', page !== 'roulette');
  if (page === 'list') $('#list').scrollIntoView({ behavior: 'smooth', block: 'start' });
  else document.getElementById(page)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.querySelectorAll('[data-page]').forEach((button) => button.addEventListener('click', () => showPage(button.dataset.page)));
document.querySelector('[data-jump]').addEventListener('click', () => $('#list').scrollIntoView({ behavior: 'smooth' }));
$('#search').addEventListener('input', renderLevels);
document.querySelectorAll('.filter').forEach((button) => button.addEventListener('click', () => {
  state.activeFilter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach((item) => item.classList.toggle('active', item === button));
  renderLevels();
}));
$('#sort-select').addEventListener('change', (event) => { state.sortMode = event.target.value; renderLevels(); });
$('#theme-toggle').addEventListener('click', () => document.body.classList.toggle('light'));
$('#modal-close').addEventListener('click', closeLevel);
$('#modal-scrim').addEventListener('click', closeLevel);
$('#coreboard-list').addEventListener('click', (event) => {
  const row = event.target.closest('[data-core-player]');
  if (row) openCoreProfile(Number(row.dataset.corePlayer));
});
$('#coreboard-modal-close').addEventListener('click', closeCoreProfile);
$('#coreboard-modal-scrim').addEventListener('click', closeCoreProfile);
$('#copy-id-button').addEventListener('click', async () => {
  const label = $('#copy-id-label');
  const original = 'Click to copy';
  label.textContent = await copyTextToClipboard($('#detail-id').textContent) ? 'Copied!' : 'Copy failed';
  window.setTimeout(() => { label.textContent = original; }, 1500);
});
$('#detail-records').addEventListener('click', (event) => {
  const button = event.target.closest('.record-profile-link');
  if (!button) return;
  const playerIndex = state.players.findIndex((player) => player.user.toLocaleLowerCase() === button.dataset.playerName.toLocaleLowerCase());
  if (playerIndex < 0) return;
  state.selectedPlayer = playerIndex;
  closeLevel();
  renderPlayers();
  showPage('players');
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if ($('#level-modal').classList.contains('open')) closeLevel();
  if ($('#coreboard-modal').classList.contains('open')) closeCoreProfile();
});
$('#spin').disabled = true;
$('#spin').addEventListener('click', () => {
  if (!state.levels.length) return;
  const button = $('#spin');
  const result = $('#roulette-result');
  button.disabled = true;
  result.textContent = 'Choosing…';
  window.setTimeout(() => {
    const level = state.levels[Math.floor(Math.random() * state.levels.length)];
    result.textContent = `#${level.rank} · ${level.name}`;
    button.disabled = false;
  }, 650);
});

const heroVideo = $('.hero-video');
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
if (heroVideo && motionPreference.matches) heroVideo.pause();
motionPreference.addEventListener('change', (event) => {
  if (!heroVideo) return;
  if (event.matches) heroVideo.pause();
  else heroVideo.play().catch(() => {});
});

loadLiveData();
