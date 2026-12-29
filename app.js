const KITS = [
  { key: "vanilla",       label: "Vanilla",          emoji: "💎", icon: "assets/vanilla.svg" },
  { key: "uhc",           label: "UHC",              emoji: "❤️", icon: "assets/uhc.svg" },
  { key: "shieldlessUhc", label: "Shieldless UHC",   emoji: "🛡️", icon: "assets/shieldlessuhc.svg" },
  { key: "pot",           label: "Pot",              emoji: "🧪", icon: "assets/pot.svg" },
  { key: "netheriteOp",   label: "NethPot",          emoji: "🔮", icon: "assets/nethop.svg" },
  { key: "smp",           label: "SMP",              emoji: "🟢", icon: "assets/smp.svg" },
  { key: "moneySmp",      label: "MoneySMP",         emoji: "💰", icon: "assets/moneysmp.svg" },
  { key: "sword",         label: "Sword",            emoji: "⚔️", icon: "assets/sword.svg" },
  { key: "axe",           label: "Axe",              emoji: "🪓", icon: "assets/axe.svg" },
  { key: "mace",          label: "Mace",             emoji: "🔨", icon: "assets/mace.svg" },
  { key: "spearMace",     label: "Spear Mace",       emoji: "🔱", icon: "assets/spearmace.svg" },
  { key: "htCart",        label: "HT Cart",          emoji: "🛒", icon: "assets/htcart.svg" },
  { key: "ltCart",        label: "LT Cart",          emoji: "🛍️", icon: "assets/ltcart.svg" },
];

const TSB_CHARACTERS = [
  { code: "S",  name: "Saitama" },
  { code: "G",  name: "Garou" },
  { code: "Mg", name: "Monster Garou" },
  { code: "Ge", name: "Genos" },
  { code: "So", name: "Sonic" },
  { code: "Mb", name: "Metal Bat" },
  { code: "As", name: "Atomic Samurai" },
  { code: "T",  name: "Tatsumaki" },
  { code: "Su", name: "Suiryu" },
  { code: "C",  name: "Child Emperor" },
  { code: "Zm", name: "Zombie Man" },
];

const TSB_TIER_RANK = {
  HT1: 10, LT1: 9,
  HT2: 8,  LT2: 7,
  HT3: 6,  LT3: 5,
  HT4: 4,  LT4: 3,
  HT5: 2,  LT5: 1,
};

const TSB_SUB_RANK = { L: 1, M: 2, H: 3 };
const TSB_SUB_LABEL = { L: "LOW", M: "MID", H: "HIGH" };

const API_BASE = "https://cookietiers.wispbyte.app";

const DB_PATHS = {
  mc: `${API_BASE}/db/mc`,
  tsb: `${API_BASE}/db/tsb`,
};

async function fetchDbFile(rawPath) {
  const url = /^https?:\/\//i.test(rawPath)
    ? rawPath
    : rawPath.split("/").map(encodeURIComponent).join("/");
  const sep = url.includes("?") ? "&" : "?";
  const res = await fetch(`${url}${sep}t=${Date.now()}`, {
    cache: "no-store",
    mode: "cors",
  });
  if (!res.ok) return null;
  return await res.text();
}

const AUTO_REFRESH_MS = 15000;
const CACHE_KEY_PREFIX = "cookietiers_db_v1_";

const GAMES = ["home", "mc", "tsb", "jjs"];
let game = "home";
let kit = "overall";
let players = { mc: [], tsb: [] };
let lastSnapshots = { mc: "", tsb: "" };
let isLoading = false;
let isInitialLoading = { mc: true, tsb: true };

function readCachedDb(mode) {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${mode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.players)) return null;
    return {
      text: typeof parsed.text === "string" ? parsed.text : "",
      players: parsed.players,
    };
  } catch {
    return null;
  }
}

function writeCachedDb(mode, text, list) {
  try {
    localStorage.setItem(
      `${CACHE_KEY_PREFIX}${mode}`,
      JSON.stringify({ text, players: list, savedAt: Date.now() })
    );
  } catch {
    // Depolama kotası veya gizli mod hatalarını yok say
  }
}

function hydrateInitialCache() {
  let hasAny = false;
  for (const mode of ["mc", "tsb"]) {
    const cached = readCachedDb(mode);
    if (cached && cached.players.length) {
      players[mode] = cached.players;
      lastSnapshots[mode] = cached.text;
      isInitialLoading[mode] = false;
      hasAny = true;
    }
  }
  if (hasAny) render();
}

const robloxCache = new Map();
const ROBLOX_STORE_KEY = "cookietiers_roblox_v1";
const ROBLOX_STORE_MS = 6 * 60 * 60 * 1000; // başarılı sonuçlar 6 saat saklanır
const ROBLOX_RETRY_MS = 30000; // başarısız istek bu süreden sonra yeniden denenir
const DEFAULT_AVATAR = "assets/cookie-tiers-logo.webp";

const robloxPending = new Map();
const robloxFailedAt = new Map();
let robloxQueue = [];

let robloxStore = {};
try {
  robloxStore = JSON.parse(localStorage.getItem(ROBLOX_STORE_KEY)) || {};
  Object.entries(robloxStore).forEach(([key, item]) => {
    if (Date.now() - item.savedAt < ROBLOX_STORE_MS) robloxCache.set(key, item.info);
    else delete robloxStore[key];
  });
} catch {
  robloxStore = {};
}

function buildRobloxHeadshotUrl(robloxIds) {
  return `https://thumbnails.roproxy.com/v1/users/avatar-headshot?userIds=${robloxIds.join(",")}&size=180x180&format=Png&isCircular=false`;
}

// Oyuncuları tek tek değil toplu soruyoruz; yüzlerce ayrı istek hız sınırına takılıyor
async function robloxRequest(url, body) {
  try {
    const res = await fetch(
      url,
      body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()).data || [];
  } catch (error) {
    console.warn("Roblox request failed:", url, error.message);
    return null;
  }
}

async function loadRobloxBatch(batch) {
  const byName = batch.filter((item) => !item.userId);
  const byId = batch.filter((item) => item.userId);

  const [nameData, idData] = await Promise.all([
    byName.length
      ? robloxRequest("https://users.roproxy.com/v1/usernames/users", {
          usernames: byName.map((item) => item.username),
          excludeBannedUsers: false,
        })
      : [],
    byId.length
      ? robloxRequest("https://users.roproxy.com/v1/users", {
          userIds: byId.map((item) => Number(item.userId)),
          excludeBannedUsers: false,
        })
      : [],
  ]);

  byName.forEach((item) => {
    const user = nameData?.find((u) => String(u.requestedUsername).toLowerCase() === item.username.toLowerCase());
    if (user) {
      item.userId = String(user.id);
      item.displayName = user.displayName;
    }
    item.notFound = Boolean(nameData) && !user;
  });
  byId.forEach((item) => {
    item.displayName = idData?.find((u) => String(u.id) === item.userId)?.displayName;
  });

  const ids = batch.map((item) => item.userId).filter(Boolean);
  const thumbs = ids.length ? await robloxRequest(buildRobloxHeadshotUrl(ids)) : [];

  for (const item of batch) {
    // Toplu isim sorgusu sonuç vermezse oyuncuyu tek tek sor
    if (!item.displayName && item.userId) item.displayName = await fetchDisplayName(item.userId);
    const avatarUrl = thumbs?.find((t) => String(t.targetId) === item.userId)?.imageUrl;
    const info = {
      userId: item.userId || null,
      displayName: item.displayName || item.username,
      avatarUrl: avatarUrl || DEFAULT_AVATAR,
    };

    if (item.displayName && avatarUrl) {
      robloxCache.set(item.cacheKey, info);
      robloxStore[item.cacheKey] = { info, savedAt: Date.now() };
      robloxFailedAt.delete(item.cacheKey);
    } else if (item.notFound) {
      robloxCache.set(item.cacheKey, info); // böyle bir kullanıcı yok, tekrar sorma
    } else {
      robloxFailedAt.set(item.cacheKey, { at: Date.now(), info });
    }
    robloxPending.delete(item.cacheKey);
    item.resolve(info);
    saveRobloxStore();
  }
}

function saveRobloxStore() {
  try {
    localStorage.setItem(ROBLOX_STORE_KEY, JSON.stringify(robloxStore));
  } catch {
    // Depolama doluysa yalnızca bellekteki kayıt kullanılır
  }
}

let robloxSingleBlockedUntil = 0;

async function fetchDisplayName(userId) {
  if (Date.now() < robloxSingleBlockedUntil) return undefined;
  try {
    const res = await fetch(`https://users.roproxy.com/v1/users/${encodeURIComponent(userId)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()).displayName;
  } catch (error) {
    console.warn("Roblox name request failed:", userId, error.message);
    robloxSingleBlockedUntil = Date.now() + 10000; // sınıra takıldıysak kısa süre bekle
    return undefined;
  }
}

function fetchRobloxProfile(player) {
  const username = String((typeof player === "string" ? player : player?.ign) || "").trim();
  const userId = typeof player === "object" ? String(player?.robloxId || "").trim() : "";
  if (!username && !userId) return Promise.resolve(null);

  const cacheKey = userId ? `id:${userId}` : `user:${username.toLowerCase()}`;
  if (robloxCache.has(cacheKey)) return Promise.resolve(robloxCache.get(cacheKey));
  if (robloxPending.has(cacheKey)) return robloxPending.get(cacheKey);

  const failed = robloxFailedAt.get(cacheKey);
  if (failed && Date.now() - failed.at < ROBLOX_RETRY_MS) return Promise.resolve(failed.info);

  const promise = new Promise((resolve) => {
    if (!robloxQueue.length) {
      // Aynı anda istenen herkes tek pakette toplanır
      setTimeout(() => {
        const queue = robloxQueue;
        robloxQueue = [];
        for (let i = 0; i < queue.length; i += 100) loadRobloxBatch(queue.slice(i, i + 100));
      }, 0);
    }
    robloxQueue.push({ username, userId, cacheKey, resolve });
  });
  robloxPending.set(cacheKey, promise);
  return promise;
}

function cachedRoblox(p) {
  return p.robloxId ? robloxCache.get(`id:${p.robloxId}`) : robloxCache.get(`user:${p.ign.toLowerCase()}`);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function showAvatarFallback(img) {
  img.style.display = "none";
  const fallback = img.nextElementSibling;
  if (fallback) fallback.style.display = "grid";
}

function hydrateTsbAvatars(list) {
  list.forEach(async (p) => {
    const info = await fetchRobloxProfile(p);
    if (!info) return;
    document
      .querySelectorAll(`.player-name[data-roblox="${encodeURIComponent(p.ign)}"]`)
      .forEach((el) => (el.textContent = info.displayName));
    if (info.avatarUrl === "assets/cookie-tiers-logo.webp") return;
    document
      .querySelectorAll(`.tsb-avatar-img[data-roblox="${encodeURIComponent(p.ign)}"]`)
      .forEach((img) => {
        img.src = info.avatarUrl;
        img.style.display = "block";
        const fallback = img.nextElementSibling;
        if (fallback) fallback.style.display = "none";
      });
  });
}

function animateEloBars() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.querySelectorAll(".tsb-elo-fill[data-elo]").forEach((bar) => {
        const target = Math.max(0, Math.min(100, Number(bar.dataset.elo) || 0));
        bar.style.width = `${target}%`;
      });
    });
  });
}

function animateCounter(el, target, duration = 600, suffix = "") {
  if (!el) return;
  const start = 0;
  const end = Number(target) || 0;
  const startTime = performance.now();

  function step(now) {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = Math.round(start + (end - start) * eased);
    el.textContent = `${value}${suffix}`;
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

const CODE_POINTS = { H5: 60, L5: 45, H4: 30, L4: 20, H3: 10, L3: 6, H2: 4, L2: 3, H1: 2, L1: 1 };

const REGIONS = {
  EU: "EU", NA: "NA", AS: "AS", SA: "SA", OC: "OC", AF: "AF", ME: "ME", GLB: "GLB",
};

function kitIconHtml(kitInfo, className = "kit-icon") {
  if (!kitInfo.icon) return `<span class="${className}">${kitInfo.emoji}</span>`;
  return `<img class="${className} kit-svg" src="${kitInfo.icon}" alt="${kitInfo.label}" onerror="this.outerHTML='<span class=\\'${className}\\'>${kitInfo.emoji}</span>'" />`;
}

function parseRegion(token) {
  const code = String(token || "").trim().toUpperCase();
  return REGIONS[code] || "GLB";
}

function regionBadge(region) {
  const r = parseRegion(region);
  return `<div class="region-pill reg-${r.toLowerCase()}" title="Region: ${r}">${r}</div>`;
}

function parseCode(token) {
  let code = String(token || "").trim().toUpperCase();
  const retired = code.startsWith("R");
  if (retired) code = code.slice(1);
  return CODE_POINTS[code] ? { code, retired } : { code: "", retired: false };
}

function codeToTier(code) {
  if (!code) return { cls: "empty", tier: 0, high: false };
  const high = code[0] === "H";
  return { cls: high ? "ht" : "lt", tier: 6 - Number(code[1]), high };
}

function normalizeName(text) {
  return String(text || "").toLowerCase().normalize("NFD").replace(/\u0307/g, "").replace(/ı/g, "i");
}

function nameMatches(name, query) {
  const n = normalizeName(name);
  if (n.includes(query)) return true;
  if (query.length < 5) return false;
  let prev = new Array(n.length + 1).fill(0);
  for (let i = 1; i <= query.length; i++) {
    const row = [i];
    for (let j = 1; j <= n.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (query[i - 1] === n[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return Math.min(...prev) <= 1;
}

const COOKIE_EDGE = Array.from({ length: 12 }, (_, i) => {
  const point = (k) => {
    const a = (k / 12) * Math.PI * 2;
    return `${(22 + 18.5 * Math.cos(a)).toFixed(2)} ${(22 + 18.5 * Math.sin(a)).toFixed(2)}`;
  };
  return `${i ? "" : `M${point(0)}`}A5.4 5.4 0 0 1 ${point(i + 1)}`;
}).join("") + "Z";
let cookieId = 0;

const RANK_NAMES = { 1: "Golden", 2: "Choco", 3: "Baked", 4: "Dough", 5: "Crumb" };
const CHIP_SPOTS = {
  1: [[15, 16], [28, 17], [22, 23], [15, 29], [29, 29]],
  2: [[15, 16], [28, 17], [15, 29], [29, 29]],
  3: [[15, 16], [22, 23], [29, 29]],
  4: [[15, 16], [29, 29]],
  5: [[22, 23]],
};

function cookieBadge(kitInfo, entry, index = 0) {
  const t = codeToTier(entry.code);
  const id = `bite${++cookieId}`;
  const bitten = t.tier && !t.high;
  const bite = bitten
    ? `<mask id="${id}" maskUnits="userSpaceOnUse" x="-4" y="-4" width="52" height="52"><rect x="-4" y="-4" width="52" height="52" fill="#fff"/><circle cx="38" cy="8" r="10"/><circle cx="29" cy="1" r="5.5"/><circle cx="44" cy="19" r="5.5"/></mask>`
    : "";
  const chips = (CHIP_SPOTS[t.tier] || [])
    .map(([x, y]) => `<circle class="chip" cx="${x}" cy="${y}" r="3.5"/><circle class="shine" cx="${x - 1}" cy="${y - 1.1}" r="1"/>`)
    .join("");
  const name = t.tier
    ? `${entry.retired ? "Retired " : ""}${t.high ? "" : "Bitten "}${RANK_NAMES[t.tier]} (${entry.code})`
    : "Unranked";
  const tag = entry.retired ? `<b class="r-tag">R</b>` : "";
  return `<div class="cookie t${t.tier} ${entry.retired ? "is-old" : ""}" style="--i:${index};" title="${kitInfo.label}: ${name}">
    <div class="cookie-face"><svg viewBox="0 0 44 44" role="img" aria-label="${name}">${bite}<g ${bitten ? `mask="url(#${id})"` : ""}><path d="${COOKIE_EDGE}"/>${t.tier ? `<circle class="crust" cx="22" cy="22" r="16"/>` : ""}${chips}</g></svg>${tag}</div>
    ${kitIconHtml(kitInfo, "cookie-kit-icon")}</div>`;
}

function combatTitle(total) {
  if (total >= 300) return "Cookie Grandmaster";
  if (total >= 200) return "Cookie Master";
  if (total >= 100) return "Cookie Ace";
  return "Cookie Taster";
}

function parseRetired(flag) {
  const v = String(flag || "").trim().toLowerCase();
  return v === "retired" || v === "true" || v === "1" || v === "yes" || v === "r";
}

function parseMcLine(line) {
  const p = line.split("-");
  if (p.length < 4) return null;

  const order = KITS.map((k) => k.key);
  const ranks = {};
  const scores = {};
  order.forEach((key, i) => {
    ranks[key] = parseCode(p[4 + i]);
    scores[key] = CODE_POINTS[ranks[key].code] || 0;
  });

  const kitTotal = Object.values(scores).reduce((sum, val) => sum + (Number.isFinite(val) ? val : 0), 0);

  return {
    mode: "mc",
    ign: (p[0] || "").trim(),
    discord: (p[1] || "").trim(),
    region: parseRegion(p[3]),
    retired: parseRetired(p[17]) || Object.values(ranks).some((r) => r.retired),
    ranks,
    scores,
    total: kitTotal,
  };
}

function parseTsbMains(raw) {
  const value = String(raw || "").trim();
  const lower = value.toLowerCase();

  if (lower === "e" || lower === "everything" || lower === "all") {
    return { isAll: true, isNone: false, chars: [...TSB_CHARACTERS], points: TSB_CHARACTERS.length };
  }

  if (!value || lower === "nan" || lower === "none") {
    return { isAll: false, isNone: true, chars: [], points: 0 };
  }

  let rest = value;
  const matched = [];
  const sortedChars = [...TSB_CHARACTERS].sort((a, b) => b.code.length - a.code.length);

  while (rest.length > 0) {
    const hit = sortedChars.find((c) => rest.toLowerCase().startsWith(c.code.toLowerCase()));
    if (hit) {
      if (!matched.some((m) => m.code === hit.code)) matched.push(hit);
      rest = rest.slice(hit.code.length);
    } else {
      rest = rest.slice(1);
    }
  }

  return {
    isAll: matched.length === TSB_CHARACTERS.length,
    isNone: matched.length === 0,
    chars: matched,
    points: matched.length,
  };
}

function parseTsbLine(line) {
  const p = line.split("-");
  if (p.length < 7) return null;

  const roblox = (p[0] || "").trim();
  const discord = (p[1] || "").trim();
  const robloxIdRaw = (p[3] || "").trim();
  const robloxId = /^\d+$/.test(robloxIdRaw) ? robloxIdRaw : "";
  const tier = (p[4] || "LT5").trim().toUpperCase();
  const sub = (p[5] || "L").trim().toUpperCase();
  const elo = Math.max(0, Math.min(100, Number(p[6]) || 0));

  const tokens = p.slice(7).map((t) => t.trim()).filter(Boolean);
  let retired = false;

  if (tokens.length > 0) {
    const last = tokens[tokens.length - 1].toLowerCase();
    if (last === "retired" || last === "active") {
      retired = last === "retired";
      tokens.pop();
    }
  }

  let region = "GLB";
  let mainsRaw = "";

  if (tokens.length >= 2) {
    const lastUpper = tokens[tokens.length - 1].toUpperCase();
    if (REGIONS[lastUpper]) {
      region = REGIONS[lastUpper];
      mainsRaw = tokens.slice(0, -1).join("-");
    } else {
      mainsRaw = tokens.join("-");
    }
  } else {
    mainsRaw = tokens.join("-");
  }

  const mains = parseTsbMains(mainsRaw);
  const tierRank = TSB_TIER_RANK[tier] || 1;
  const subRank = TSB_SUB_RANK[sub] || 1;
  const total = tierRank * 100 + subRank * 25 + mains.points * 10 + elo;

  return {
    mode: "tsb",
    ign: roblox,
    discord,
    robloxId,
    region,
    tier: TSB_TIER_RANK[tier] ? tier : "LT5",
    sub: TSB_SUB_RANK[sub] ? sub : "L",
    elo,
    mains,
    retired,
    total,
  };
}

function compareTsbPlayers(a, b) {
  const tierDiff = (TSB_TIER_RANK[b.tier] || 0) - (TSB_TIER_RANK[a.tier] || 0);
  if (tierDiff !== 0) return tierDiff;

  const subDiff = (TSB_SUB_RANK[b.sub] || 0) - (TSB_SUB_RANK[a.sub] || 0);
  if (subDiff !== 0) return subDiff;

  const eloDiff = (b.elo || 0) - (a.elo || 0);
  if (eloDiff !== 0) return eloDiff;

  const mainsDiff = (b.mains?.points || 0) - (a.mains?.points || 0);
  if (mainsDiff !== 0) return mainsDiff;

  return String(a.ign || "").localeCompare(String(b.ign || ""));
}

function parseDatabaseText(rawText, mode) {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (mode === "tsb" ? parseTsbLine(line) : parseMcLine(line)))
    .filter((entry) => entry && entry.ign);
}

async function loadDatabase(forceRender = false) {
  if (isLoading) return;
  isLoading = true;

  if (location.protocol === "file:") {
    isInitialLoading = { mc: false, tsb: false };
    isLoading = false;
    render();
    return;
  }

  let changed = forceRender;

  for (const [key, rawPath] of Object.entries(DB_PATHS)) {
    try {
      const text = await fetchDbFile(rawPath);
      if (text === null) {
        isInitialLoading[key] = false;
        if (lastSnapshots[key] !== "__MISSING__") {
          lastSnapshots[key] = "__MISSING__";
          players[key] = [];
          changed = true;
        }
        continue;
      }

      if (text !== lastSnapshots[key]) {
        lastSnapshots[key] = text;
        players[key] = parseDatabaseText(text, key);
        writeCachedDb(key, text, players[key]);
        changed = true;
      }
      isInitialLoading[key] = false;
    } catch {
      isInitialLoading[key] = false;
      if (lastSnapshots[key] !== "__ERROR__") {
        lastSnapshots[key] = "__ERROR__";
        players[key] = [];
        changed = true;
      }
    }
  }

  isLoading = false;
  if (changed) render();
}

function renderSkeletonRows(container, count = 6) {
  container.innerHTML = Array.from({ length: count }, () => `<div class="skeleton-row"></div>`).join("");
}

function renderKits() {
  const bar = document.getElementById("kitBar");
  if (!bar) return;

  bar.style.display = "flex";

  // Sekmeler bir kez oluşturulur; yeniden oluşturulursa animasyon baştan oynar
  if (bar.dataset.game === game && bar.children.length) {
    bar.querySelectorAll(".kit-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.kit === kit);
    });
    return;
  }

  bar.dataset.game = game;
  const overall = { key: "overall", label: "Overall", emoji: "🏆" };
  const tabs = game === "tsb"
    ? [overall, { key: "characters", label: "Characters", emoji: "🥊" }]
    : [overall, ...KITS];
  bar.innerHTML = tabs
    .map(
      (t, i) => `
        <button class="kit-tab ${kit === t.key ? "active" : ""}" data-kit="${t.key}" title="${t.label}" style="--i:${i};">
          ${kitIconHtml(t)}
          <span>${t.label}</span>
        </button>
      `
    )
    .join("");

  bar.querySelectorAll(".kit-tab").forEach((btn) => {
    btn.onclick = () => {
      kit = btn.dataset.kit;
      savePage();
      shownView = "";
      render();
    };
  });
}

let shownView = "";
let enterTimer = 0;

let animatedOnce = { mc: false, tsb: false };

function playEnter(force = false) {
  const view = `${game}:${kit}`;
  const main = document.querySelector(".container");
  if (!main) return;
  if (!force && view === shownView) {
    main.classList.remove("enter"); // veri yenilenince animasyon tekrar oynamasın
    return;
  }
  shownView = view;
  clearTimeout(enterTimer);
  main.classList.remove("enter");
  void main.offsetWidth;
  main.classList.add("enter");
  enterTimer = setTimeout(() => main.classList.remove("enter"), 1800);
}


function renderTsbBoard(filtered) {
  const tsbWrap = document.getElementById("tsbWrap");
  const viewTitle = document.getElementById("viewTitle");
  viewTitle.textContent = "TSB Rankings";
  tsbWrap.style.display = "flex";

  if (isInitialLoading.tsb && !filtered.length) {
    renderSkeletonRows(tsbWrap, 6);
    return;
  }

  const list = [...filtered].sort(compareTsbPlayers);

  if (!list.length) {
    tsbWrap.innerHTML = `<div class="empty-state">No TSB players found. Add entries to <code>data/db tsb.txt</code>.</div>`;
    return;
  }

  const headers = `
    <div class="tsb-headers">
      <div>#</div>
      <div>Player</div>
      <div style="text-align:center;">Region</div>
      <div>Tier / Level</div>
      <div>Elo</div>
      <div style="text-align:right;">Mains</div>
    </div>
  `;

  const body = list
    .map((p, idx) => {
      const rankClass = idx === 0 ? "rank-1" : idx === 1 ? "rank-2" : idx === 2 ? "rank-3" : "";
      const subLabel = TSB_SUB_LABEL[p.sub] || "LOW";
      const cached = cachedRoblox(p);
      const shownName = cached ? escapeHtml(cached.displayName) : "…";
      const initials = cached ? escapeHtml(cached.displayName.slice(0, 2).toUpperCase()) : "?";
      const hasAvatar = Boolean(cached && cached.avatarUrl && cached.avatarUrl !== "assets/cookie-tiers-logo.webp");
      const retiredTag = p.retired ? `<span class="retired-pill">Retired</span>` : "";

      const mainHtml = p.mains.isAll
        ? `<span class="main-pill all">ALL (${p.mains.points}/${TSB_CHARACTERS.length})</span>`
        : p.mains.isNone
          ? `<span class="main-pill none">NAN (0)</span>`
          : p.mains.chars
              .map((c) => `<span class="main-pill" title="${c.name}">${c.name}</span>`)
              .join("");

      return `
        <div class="tsb-row ${rankClass}" style="--i:${idx};" data-ign="${encodeURIComponent(p.ign)}" data-rank="${[...players.tsb].sort(compareTsbPlayers).findIndex((x) => x.ign === p.ign) + 1}">
          <div class="pos">${idx + 1}.</div>
          <div class="player-cell">
            <div class="tsb-avatar" style="overflow:hidden; position:relative;">
              <img
                class="tsb-avatar-img"
                data-roblox="${encodeURIComponent(p.ign)}"
                src="${hasAvatar ? cached.avatarUrl : ""}"
                alt=""
                onerror="showAvatarFallback(this)"
                style="width:100%; height:100%; object-fit:cover; display:${hasAvatar ? "block" : "none"};"
              />
              <span style="display:${hasAvatar ? "none" : "grid"}; place-items:center; width:100%; height:100%;">${initials}</span>
            </div>
            <div>
              <div class="name-line">
                <span class="player-name" data-roblox="${encodeURIComponent(p.ign)}">${shownName}</span>
                ${retiredTag}
              </div>
              <div class="player-sub">TSB Player</div>
            </div>
          </div>
          ${regionBadge(p.region)}
          <div class="tsb-rank-badge">
            <span>${p.tier}</span>
            <span class="sub-pill sub-${p.sub.toLowerCase()}">${subLabel}</span>
          </div>
          <div class="tsb-elo-wrap">
            <div class="tsb-elo-text">${p.elo} / 100 Elo</div>
            <div class="tsb-elo-bar"><div class="tsb-elo-fill" data-elo="${p.elo}" style="width:0%;"></div></div>
          </div>
          <div class="main-pills">${mainHtml}</div>
        </div>
      `;
    })
    .join("");

  tsbWrap.innerHTML = headers + body;

  tsbWrap.querySelectorAll(".tsb-row").forEach((el) => {
    el.onclick = () => {
      const ign = decodeURIComponent(el.dataset.ign || "");
      const rank = Number(el.dataset.rank || 1);
      const found = list.find((p) => p.ign === ign);
      if (found) openProfile(found, rank);
    };
  });

  animateEloBars();
  hydrateTsbAvatars(list);
}

function renderCharactersSoon() {
  const tsbWrap = document.getElementById("tsbWrap");
  document.getElementById("viewTitle").textContent = "Character Rankings";
  document.getElementById("countText").textContent = "Coming soon";
  tsbWrap.style.display = "flex";
  tsbWrap.innerHTML = `
    <div class="soon-box">
      <div class="soon-icon">🥊</div>
      <h2>Characters Are Coming Soon</h2>
      <p>We are currently working on character rankings for The Strongest Battlegrounds. Soon you will be able to see who stands out with each character, from Saitama and Garou to Genos, Sonic, Metal Bat and many more.</p>
      <p>We want every ranking to be fair and accurate, so we are taking the time to prepare this section properly before opening it. Until then, you can still check every player's tier, level, Elo and mains in the Overall tab.</p>
      <p>When the characters are added, we will announce it in the <strong>#announcements</strong> channel of our Discord server. Keep an eye on it so you don't miss the release!</p>
    </div>
  `;
}

function render() {
  const isHome = game === "home";
  document.getElementById("homeWrap").style.display = isHome ? "block" : "none";
  document.getElementById("search").style.display = isHome ? "none" : "";
  if (isHome) updateHomeData();
  const isJjs = game === "jjs";
  document.getElementById("jjsWrap").style.display = isJjs ? "block" : "none";
  document.querySelector(".board-meta").style.display = isJjs || isHome ? "none" : "";
  document.getElementById("search").style.visibility = isJjs ? "hidden" : "";
  if (isJjs || isHome) {
    ["kitBar", "rankLegend", "overallWrap", "tierGridWrap", "tsbWrap"].forEach(
      (id) => (document.getElementById(id).style.display = "none")
    );
    return;
  }
  renderKits();
  playEnter();

  const searchInput = document.getElementById("search");
  const rowsEl = document.getElementById("rows");
  const overallWrap = document.getElementById("overallWrap");
  const tierGridWrap = document.getElementById("tierGridWrap");
  const tsbWrap = document.getElementById("tsbWrap");
  const rankLegend = document.getElementById("rankLegend");
  const countEl = document.getElementById("countText");
  const viewTitle = document.getElementById("viewTitle");

  const q = normalizeName((searchInput?.value || "").trim());
  const source = players[game] || [];

  const filtered = source.filter(
    (p) => !q || nameMatches(p.ign, q) || (game === "tsb" && nameMatches(cachedRoblox(p)?.displayName || "", q))
  );

  if (countEl) {
    countEl.textContent = isInitialLoading[game] && !filtered.length ? "Loading..." : `${filtered.length} players`;
  }

  if (game === "tsb") {
    overallWrap.style.display = "none";
    tierGridWrap.style.display = "none";
    if (rankLegend) rankLegend.style.display = "none";
    if (kit === "characters") {
      renderCharactersSoon();
    } else {
      renderTsbBoard(filtered);
    }
    return;
  }

  tsbWrap.style.display = "none";
  if (rankLegend) rankLegend.style.display = "block";

  const sortedAll = [...source].sort((a, b) => b.total - a.total);

  if (kit === "overall") {
    viewTitle.textContent = "Overall Rankings";
    overallWrap.style.display = "block";
    tierGridWrap.style.display = "none";

    if (isInitialLoading.mc && !q) {
      renderSkeletonRows(rowsEl, 6);
      return;
    }

    const list = [...filtered].sort((a, b) => b.total - a.total);

    if (!list.length) {
      rowsEl.innerHTML = `<div class="empty-state">No players found. Add entries to <code>data/db mc.txt</code>.</div>`;
      return;
    }

    rowsEl.innerHTML = list
      .map((p, idx) => {
        const overallRank = sortedAll.findIndex((x) => x.ign === p.ign) + 1;
        const rankClass = idx === 0 ? "rank-1" : idx === 1 ? "rank-2" : idx === 2 ? "rank-3" : "";
        const avatarBody = `https://mc-heads.net/body/${encodeURIComponent(p.ign)}/right`;
        const retiredTag = p.retired ? `<span class="retired-pill">Retired</span>` : "";
        const tierChips = KITS.map((k, ki) => cookieBadge(k, p.ranks[k.key], ki)).join("");

        return `
          <div class="row ${rankClass}" style="--i:${idx};" data-ign="${encodeURIComponent(p.ign)}" data-rank="${overallRank}">
            <div class="pos">${idx + 1}.</div>
            <div class="player-cell">
              <img class="body-skin" src="${avatarBody}" alt="${p.ign}" onerror="this.style.visibility='hidden'" />
              <div>
                <div class="name-line">
                  <span class="player-name">${p.ign}</span>
                  ${retiredTag}
                </div>
                <div class="player-sub">${combatTitle(p.total)} (${p.total} cookies)</div>
              </div>
            </div>
            ${regionBadge(p.region)}
            <div class="tiers-strip">${tierChips}</div>
          </div>
        `;
      })
      .join("");

    rowsEl.querySelectorAll(".row").forEach((el) => {
      el.onclick = () => {
        const ign = decodeURIComponent(el.dataset.ign || "");
        const rank = Number(el.dataset.rank || 1);
        const found = source.find((p) => p.ign === ign);
        if (found) openProfile(found, rank);
      };
    });
  } else {
    const activeKit = KITS.find((k) => k.key === kit);
    viewTitle.textContent = activeKit ? `${activeKit.label} Rankings` : "Rankings";
    overallWrap.style.display = "none";
    tierGridWrap.style.display = "grid";

    if (isInitialLoading.mc && !q) {
      tierGridWrap.innerHTML = Array.from(
        { length: 5 },
        (_, i) => `<div class="tier-col t${i + 1}"><div class="tier-col-header">${RANK_NAMES[i + 1]}</div><div class="tier-list" style="padding:10px; gap:8px;">${Array.from({ length: 3 }, () => `<div class="skeleton-row" style="height:44px;"></div>`).join("")}</div></div>`
      ).join("");
      return;
    }

    const tiers = [1, 2, 3, 4, 5];
    tierGridWrap.innerHTML = tiers
      .map((tierNum, colIdx) => {
        const trophy = tierNum <= 3 ? "🏆" : "";
        const group = filtered
          .map((p) => ({ player: p, info: codeToTier(p.ranks[kit].code), pts: p.scores[kit] || 0 }))
          .filter((item) => item.info.tier === tierNum)
          .sort((a, b) => b.pts - a.pts);

        const bodyHtml = group.length
          ? group
              .map((item, itemIdx) => {
                const p = item.player;
                const avatarHead = `https://mc-heads.net/avatar/${encodeURIComponent(p.ign)}/40`;
                const chevron = item.info.high ? "«" : "‹";
                const overallRank = sortedAll.findIndex((x) => x.ign === p.ign) + 1;
                const isRetired = p.retired || p.ranks[kit].retired;
                const retiredTag = isRetired ? `<span class="retired-pill">R</span>` : "";

                return `
                  <div class="tier-item ${item.info.cls} ${isRetired ? "is-retired" : ""}" style="--i:${itemIdx};" data-ign="${encodeURIComponent(p.ign)}" data-rank="${overallRank}">
                    <img class="tier-head" src="${avatarHead}" alt="${p.ign}" />
                    <div class="tier-info">
                      <span class="tier-name">${p.ign}</span>
                      ${retiredTag}
                    </div>
                    <span class="tier-chevron" style="transform: rotate(90deg); display:inline-block;">${chevron}</span>
                  </div>
                `;
              })
              .join("")
          : `<div class="tier-empty">Empty</div>`;

        return `
          <div class="tier-col t${tierNum}" style="--i:${colIdx};">
            <div class="tier-col-header">${trophy ? `<span>${trophy}</span>` : ""}<span>${RANK_NAMES[tierNum]}</span></div>
            <div class="tier-list">${bodyHtml}</div>
          </div>
        `;
      })
      .join("");

    tierGridWrap.querySelectorAll(".tier-item").forEach((el) => {
      el.onclick = () => {
        const ign = decodeURIComponent(el.dataset.ign || "");
        const rank = Number(el.dataset.rank || 1);
        const found = source.find((p) => p.ign === ign);
        if (found) openProfile(found, rank);
      };
    });
  }
}

function openProfile(p, rank) {
  const backdrop = document.getElementById("backdrop");
  const avatarEl = document.getElementById("mAvatar");
  const profileBtn = document.getElementById("mNameMC");
  const extraSection = document.getElementById("mExtraSection");
  const tiersSection = document.getElementById("mTiers").previousElementSibling;
  const tiersBox = document.getElementById("mTiers");
  const rankEl = document.getElementById("mRank");
  const overallEl = document.getElementById("mOverall");

  document.getElementById("mName").textContent = p.ign;
  document.getElementById("mName").dataset.ign = "";
  document.getElementById("mDiscord").textContent = p.region || "GLB";

  // İlk üç için altın / gümüş / bronz pencere görünümü
  const modal = backdrop.querySelector(".modal");
  modal.classList.remove("rank-1", "rank-2", "rank-3");
  if (rank <= 3) modal.classList.add(`rank-${rank}`);
  document.getElementById("mRetired").style.display = p.retired ? "inline-flex" : "none";
  animateCounter(rankEl, rank, 450, ".");

  if (p.mode === "tsb") {
    const cached = cachedRoblox(p);
    const nameEl = document.getElementById("mName");
    nameEl.textContent = cached?.displayName || "…";
    nameEl.dataset.ign = p.ign;
    avatarEl.src = cached?.avatarUrl || "assets/cookie-tiers-logo.webp";
    profileBtn.style.display = "none";
    profileBtn.removeAttribute("href");

    if (!cached) {
      fetchRobloxProfile(p).then((info) => {
        if (nameEl.dataset.ign === p.ign && info) {
          nameEl.textContent = info.displayName;
          avatarEl.src = info.avatarUrl;
        }
      });
    }

    document.getElementById("mTitle").textContent = `${p.tier} · ${TSB_SUB_LABEL[p.sub] || "LOW"}`;
    overallEl.textContent = `⚡ TSB RANK (${p.elo} Elo · +${p.mains.points} Mains)`;

    const mainsText = p.mains.isAll
      ? `All Characters (${TSB_CHARACTERS.length}/${TSB_CHARACTERS.length})`
      : p.mains.isNone
        ? "None (NAN)"
        : p.mains.chars.map((c) => c.name).join(", ");

    extraSection.style.display = "block";
    document.getElementById("mTsbDetails").innerHTML = `
      <div class="modal-tsb-row"><span>Tier & Sub-level</span><strong>${p.tier} (${TSB_SUB_LABEL[p.sub]})</strong></div>
      <div class="modal-tsb-row"><span>Region</span><strong>${p.region || "GLB"}</strong></div>
      <div class="modal-tsb-row"><span>Elo Rating</span><strong>${p.elo} / 100</strong></div>
      <div class="modal-tsb-row"><span>Main Score</span><strong>+${p.mains.points}</strong></div>
      <div class="modal-tsb-row"><span>Mains</span><strong>${mainsText}</strong></div>
    `;
    tiersSection.style.display = "none";
    tiersBox.style.display = "none";
  } else {
    avatarEl.src = `https://mc-heads.net/avatar/${encodeURIComponent(p.ign)}/160`;
    profileBtn.style.display = "inline-flex";
    profileBtn.textContent = "NameMC ↗";
    profileBtn.href = `https://namemc.com/profile/${encodeURIComponent(p.ign)}`;
    document.getElementById("mTitle").textContent = combatTitle(p.total);
    overallEl.innerHTML = `🏆 OVERALL (<span id="mScoreNum">0</span> cookies)`;
    animateCounter(document.getElementById("mScoreNum"), p.total, 650, "");
    extraSection.style.display = "none";
    tiersSection.style.display = "block";
    tiersBox.style.display = "flex";
    tiersBox.innerHTML = KITS.map((k, i) => cookieBadge(k, p.ranks[k.key], i)).join("");
    tiersBox.querySelectorAll(".cookie").forEach((c, i) => c.style.setProperty("--ci", i));
  }

  document.body.style.overflow = "hidden";
  backdrop.classList.add("open");
}

function closeProfile() {
  const backdrop = document.getElementById("backdrop");
  if (backdrop) backdrop.classList.remove("open");
  document.body.style.overflow = "";
}

function setFaqOpen(open) {
  document.getElementById("faqBackdrop")?.classList.toggle("open", open);
  document.body.style.overflow = open ? "hidden" : "";
}

function initEvents() {
  const faqBackdrop = document.getElementById("faqBackdrop");
  const faqBtn = document.getElementById("faqBtn");
  const faqClose = document.getElementById("closeFaq");
  if (faqBtn) faqBtn.onclick = () => setFaqOpen(true);
  if (faqClose) faqClose.onclick = () => setFaqOpen(false);
  if (faqBackdrop) {
    faqBackdrop.onclick = (e) => {
      if (e.target === faqBackdrop) setFaqOpen(false);
    };
  }

  const backdrop = document.getElementById("backdrop");
  const closeBtn = document.getElementById("closeModal");
  const searchInput = document.getElementById("search");

  if (closeBtn) closeBtn.onclick = closeProfile;
  if (backdrop) {
    backdrop.onclick = (e) => {
      if (e.target.id === "backdrop") closeProfile();
    };
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeProfile();
      setFaqOpen(false);
    }
  });

  window.addEventListener(
    "scroll",
    () => {
      const topbar = document.querySelector(".topbar");
      if (topbar) topbar.classList.toggle("scrolled", window.scrollY > 12);
    },
    { passive: true }
  );

  if (searchInput) searchInput.oninput = render;

  // Sayfa adresi (#home, #mc, #tsb, #jjs) hangi ekranın açılacağını belirler
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.onclick = () => {
      location.hash = btn.dataset.game;
    };
  });
  window.addEventListener("hashchange", () => {
    openPage();
    render();
  });

  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    loadDatabase(false);
    if (game === "tsb") hydrateTsbAvatars(players.tsb); // yüklenemeyen profilleri yeniden dener
  }, AUTO_REFRESH_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") loadDatabase(false);
  });
}

const PAGE_KEY = "cookietiers_page";

// Açık sayfayı (ör. "mc/sword") hem adrese hem sekme hafızasına yazar; F5 aynı yeri açar
function savePage() {
  const page = kit === "overall" ? game : `${game}/${kit}`;
  history.replaceState(null, "", `#${page}`);
  try {
    sessionStorage.setItem(PAGE_KEY, page);
  } catch {
    // Gizli mod vb. durumlarda yalnızca adres kullanılır
  }
}

function readSavedPage() {
  const fromHash = location.hash.slice(1);
  if (fromHash) return fromHash;
  try {
    return sessionStorage.getItem(PAGE_KEY) || "";
  } catch {
    return "";
  }
}

function openPage() {
  const [name, sub] = readSavedPage().split("/");
  game = GAMES.includes(name) ? name : "home";
  const subPages = game === "mc" ? KITS.map((k) => k.key) : game === "tsb" ? ["characters"] : [];
  kit = subPages.includes(sub) ? sub : "overall";
  shownView = "";
  savePage();
  document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.game === game));
  closeProfile();
  setFaqOpen(false);
  window.scrollTo({ top: 0, behavior: "instant" });
}

// Lobideki canlı sayılar ve ilk üç oyuncu
function updateHomeData() {
  [["statMc", players.mc.length], ["statTsb", players.tsb.length]].forEach(([id, count]) => {
    const el = document.getElementById(id);
    if (!count) el.textContent = "—";
    else if (el.textContent !== String(count)) animateCounter(el, count, 900);
  });

  const top = [...players.mc].sort((a, b) => b.total - a.total).slice(0, 3);
  document.getElementById("homeTopStep").style.display = top.length || players.tsb.length ? "" : "none";
  document.getElementById("homeTopMcGroup").style.display = top.length ? "" : "none";
  updateHomeTsb();
  const list = document.getElementById("homeTop");
  list.innerHTML = top
    .map(
      (p, i) => `
        <button type="button" class="top-${i + 1}">
          <b>${i + 1}.</b>
          <img src="https://mc-heads.net/avatar/${encodeURIComponent(p.ign)}/40" alt="" />
          <span>${escapeHtml(p.ign)}<small>${combatTitle(p.total)}</small></span>
          <em>${p.total} cookies</em>
        </button>`
    )
    .join("");
  list.querySelectorAll("button").forEach((btn, i) => (btn.onclick = () => openProfile(top[i], i + 1)));
}

function updateHomeTsb() {
  const top = [...players.tsb].sort(compareTsbPlayers).slice(0, 3);
  document.getElementById("homeTopTsbGroup").style.display = top.length ? "" : "none";
  const list = document.getElementById("homeTopTsb");
  list.innerHTML = top
    .map((p, i) => {
      const cached = cachedRoblox(p);
      return `
        <button type="button" class="top-${i + 1}">
          <b>${i + 1}.</b>
          <img src="${escapeHtml(cached?.avatarUrl || "assets/cookie-tiers-logo.webp")}" alt="" />
          <span><span class="top-name">${escapeHtml(cached?.displayName || "…")}</span><small>${escapeHtml(p.tier)} · ${TSB_SUB_LABEL[p.sub]}</small></span>
          <em>${p.elo} Elo</em>
        </button>`;
    })
    .join("");

  list.querySelectorAll("button").forEach((btn, i) => {
    btn.onclick = () => openProfile(top[i], i + 1);
    // Roblox adı ve avatarı sonradan gelir
    fetchRobloxProfile(top[i]).then((info) => {
      if (!info) return;
      btn.querySelector(".top-name").textContent = info.displayName;
      btn.querySelector("img").src = info.avatarUrl;
    });
  });
}

function initHome() {
  document.getElementById("homeKits").innerHTML = KITS.map((k) => kitIconHtml(k)).join("");
  const points = [[60, 45], [30, 20], [10, 6], [4, 3], [2, 1]];
  document.getElementById("homeRanks").innerHTML = [5, 4, 3, 2, 1]
    .map((n, i) => {
      const whole = cookieBadge(KITS[7], { code: `H${n}`, retired: false }, i);
      const bitten = cookieBadge(KITS[7], { code: `L${n}`, retired: false }, i);
      return `<figure><div>${whole}${bitten}</div><figcaption>${RANK_NAMES[i + 1]}<small>${points[i].join(" / ")}</small></figcaption></figure>`;
    })
    .join("");
  document.getElementById("homeKitGrid").innerHTML = KITS.map(
    (k) => `<a href="#mc/${k.key}">${kitIconHtml(k)}<span>${k.label}</span></a>`
  ).join("");
  document.getElementById("homeFaq").onclick = () => setFaqOpen(true);

  // Üstteki ilerleme çubuğu
  const progress = document.getElementById("homeProgress");
  window.addEventListener(
    "scroll",
    () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
    },
    { passive: true }
  );

  // Uzaydaki yıldızlar
  document.getElementById("stars").innerHTML = Array.from({ length: 160 }, () => {
    const size = (Math.random() * 2 + 0.8).toFixed(1);
    return `<i style="left:${(Math.random() * 100).toFixed(2)}%;top:${(Math.random() * 130).toFixed(2)}%;width:${size}px;height:${size}px;animation-delay:-${(Math.random() * 4).toFixed(2)}s"></i>`;
  }).join("");

  document.querySelectorAll("#homeKits > *").forEach((el, i) => el.style.setProperty("--i", i));

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // Kurabiye sürekli yavaşça döner, kaydırınca hızlanır
  const cookie = document.getElementById("homeCookie");
  const stars = document.getElementById("stars");
  const spin = (time) => {
    if (game === "home") {
      cookie.style.transform = `rotate(${window.scrollY * 0.06 + time * 0.003}deg)`;
      stars.style.transform = `translateY(${-window.scrollY * 0.08}px)`;
    }
    requestAnimationFrame(spin);
  };
  requestAnimationFrame(spin);

  // Kartlar fareyi takip ederek hafifçe eğilir
  document.querySelectorAll(".home-card").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const box = card.getBoundingClientRect();
      card.style.setProperty("--rx", `${(0.5 - (e.clientY - box.top) / box.height) * 10}deg`);
      card.style.setProperty("--ry", `${((e.clientX - box.left) / box.width - 0.5) * 10}deg`);
    });
    card.addEventListener("pointerleave", () => {
      card.style.removeProperty("--rx");
      card.style.removeProperty("--ry");
    });
  });

  // Yazılar ekrana girince sırayla belirir
  if (!("IntersectionObserver" in window)) return;
  const observer = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => e.target.classList.toggle("seen", e.isIntersecting)),
    { rootMargin: "0px 0px -15% 0px" }
  );
  document.querySelectorAll(".step").forEach((step) => {
    step.classList.add("reveal");
    observer.observe(step);
  });
}

initHome();
initEvents();
openPage();
hydrateInitialCache();
if (game === "home" || (!players.mc.length && !players.tsb.length)) {
  render();
}
loadDatabase(false);