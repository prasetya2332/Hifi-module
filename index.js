const APP_VERSION = "1.2.0";
const LRCLIB_BASE_URL = "https://lrclib.net";

const UPTIME_WORKERS = [
  "https://tidal-uptime.jiffy-puffs-1j.workers.dev/",
  "https://tidal-uptime.props-76styles.workers.dev/"
];

const DEFAULT_TARGETS = [
  "https://triton.squid.wtf",
  "https://tidal.401658.xyz"
];

let activeTargets = [...DEFAULT_TARGETS];
let lastTargetFetch = 0;
const TARGET_CACHE_MS = 15 * 60 * 1000;

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Client");
  res.end(JSON.stringify(data));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshApiTargets() {
  const now = Date.now();
  if (now - lastTargetFetch < TARGET_CACHE_MS && activeTargets.length > 0) {
    return activeTargets;
  }

  const shuffled = [...UPTIME_WORKERS].sort(() => Math.random() - 0.5);
  for (const worker of shuffled) {
    try {
      const res = await fetchWithTimeout(worker, {}, 4000);
      if (!res.ok) continue;
      const data = await res.json();
      if (data && Array.isArray(data.streaming) && data.streaming.length > 0) {
        const urls = data.streaming
          .map(t => (typeof t === "string" ? t : t?.url))
          .filter(u => typeof u === "string" && u.startsWith("http"))
          .map(u => u.replace(/\/+$/, ""));

        if (urls.length > 0) {
          activeTargets = [...new Set([...urls, ...DEFAULT_TARGETS])];
          lastTargetFetch = now;
          return activeTargets;
        }
      }
    } catch {
      // Lanjut ke worker cadangan
    }
  }

  return activeTargets;
}

function isLikelyErrorPayload(payload) {
  const checkEntry = entry => {
    if (!entry || typeof entry !== "object") return false;
    if (typeof entry.status === "number" && entry.status >= 400) return true;
    if (typeof entry.subStatus === "number" && entry.subStatus >= 400) return true;
    const tokenPattern = /(token|invalid|unauthorized)/i;
    if (typeof entry.userMessage === "string" && tokenPattern.test(entry.userMessage)) return true;
    if (typeof entry.detail === "string" && tokenPattern.test(entry.detail)) return true;
    return false;
  };

  if (Array.isArray(payload)) return payload.some(checkEntry);
  return checkEntry(payload);
}

function buildHeaders(baseUrl) {
  const headers = { "User-Agent": "Mozilla/5.0" };
  const isCustom =
    !baseUrl.includes("tidal.com") &&
    !baseUrl.includes("api.tidal.com") &&
    !baseUrl.includes("monochrome.tf");

  if (isCustom) {
    headers["X-Client"] = `BiniLossless/${APP_VERSION}`;
  }
  return headers;
}

async function fetchFromCluster(pathWithQuery) {
  const targets = await refreshApiTargets();
  const maxAttempts = Math.min(targets.length, 4);
  let lastError = null;

  for (let i = 0; i < maxAttempts; i++) {
    const baseUrl = targets[i].replace(/\/+$/, "");
    const url = `${baseUrl}${pathWithQuery.startsWith("/") ? pathWithQuery : "/" + pathWithQuery}`;

    try {
      const res = await fetchWithTimeout(url, { headers: buildHeaders(baseUrl) }, 5000);
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} dari ${baseUrl}`);
        continue;
      }

      const json = await res.json();
      if (isLikelyErrorPayload(json)) {
        lastError = new Error(`Payload error dari ${baseUrl}`);
        continue;
      }

      return json;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error("Semua server HiFi-API gagal merespons.");
}

async function handleSearch(url, res) {
  const query = url.searchParams.get("q") || url.searchParams.get("s") || "";
  const limitParam = parseInt(url.searchParams.get("limit") || "0", 10);

  if (!query.trim()) {
    return sendJson(res, 200, { tracks: [] });
  }

  const json = await fetchFromCluster(`/search/?s=${encodeURIComponent(query)}`);
  const rawItems = json.data?.items || json.tracks || [];
  const items = limitParam > 0 ? rawItems.slice(0, limitParam) : rawItems;

  const tracks = items.map(track => {
    const artistName = track.artist?.name || track.artists?.[0]?.name || "Unknown Artist";
    const artistsList = Array.isArray(track.artists)
      ? track.artists.map(a => a.name).filter(Boolean)
      : [artistName];

    return {
      id: String(track.id),
      title: track.title || "Unknown Title",
      artist: artistName,
      artists: artistsList,
      album: track.album?.title || "",
      duration: track.duration || 0,
      artwork: track.album?.cover
        ? `https://resources.tidal.com/images/${track.album.cover.replace(/-/g, "/")}/640x640.jpg`
        : "",
      audioQuality: "LOSSLESS"
    };
  });

  return sendJson(res, 200, { tracks });
}

async function handleStream(trackId, url, res) {
  if (!trackId) {
    return sendJson(res, 400, { error: "Track ID diperlukan." });
  }

  const quality = url.searchParams.get("quality") || "LOSSLESS";
  const json = await fetchFromCluster(
    `/track/?id=${encodeURIComponent(trackId)}&quality=${encodeURIComponent(quality)}`
  );

  let streamUrl = json.data?.OriginalTrackUrl || json.OriginalTrackUrl || json.url;
  let mimeType = "audio/flac";
  let bitDepth = 16;
  let sampleRate = 44100;

  if (!streamUrl && json.data?.manifest) {
    try {
      const decodedText = Buffer.from(json.data.manifest, "base64").toString("utf-8");
      const decoded = JSON.parse(decodedText);
      streamUrl = decoded.urls?.[0];
      if (decoded.mimeType) mimeType = decoded.mimeType;
    } catch {
      return sendJson(res, 404, { error: "Gagal mendekode manifest stream." });
    }
  }

  if (json.data?.bitDepth) bitDepth = Number(json.data.bitDepth) || bitDepth;
  if (json.data?.sampleRate) sampleRate = Number(json.data.sampleRate) || sampleRate;

  if (!streamUrl) {
    return sendJson(res, 404, { error: "Stream URL tidak ditemukan." });
  }

  return sendJson(res, 200, {
    streamUrl,
    url: streamUrl,
    mimeType,
    track: {
      mimeType,
      bitDepth,
      sampleRate
    }
  });
}

async function handleLyrics(url, res) {
  const title = (url.searchParams.get("title") || "").trim();
  const rawArtist = (url.searchParams.get("artist") || "").trim();
  const primaryArtist = rawArtist.split(",")[0].trim();
  const album = (url.searchParams.get("album") || "").trim();
  const duration = Math.round(Number(url.searchParams.get("duration") || 0));

  if (!title) {
    return sendJson(res, 404, {});
  }

  const params = new URLSearchParams({
    track_name: title,
    artist_name: primaryArtist,
    album_name: album,
    duration: String(duration)
  });

  const exactRes = await fetchWithTimeout(`${LRCLIB_BASE_URL}/api/get?${params.toString()}`, {}, 5000);
  if (exactRes.ok) {
    const data = await exactRes.json();
    if (data.syncedLyrics) return sendJson(res, 200, { syncedLyrics: data.syncedLyrics });
    if (data.plainLyrics) return sendJson(res, 200, { plainLyrics: data.plainLyrics });
  }

  const searchRes = await fetchWithTimeout(
    `${LRCLIB_BASE_URL}/api/search?q=${encodeURIComponent(`${primaryArtist} ${title}`)}`,
    {},
    5000
  );
  if (searchRes.ok) {
    const list = await searchRes.json();
    if (Array.isArray(list) && list.length > 0) {
      if (list[0].syncedLyrics) return sendJson(res, 200, { syncedLyrics: list[0].syncedLyrics });
      if (list[0].plainLyrics) return sendJson(res, 200, { plainLyrics: list[0].plainLyrics });
    }
  }

  return sendJson(res, 404, {});
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return sendJson(res, 204, {});
  }

  const host = req.headers.host || "localhost";
  const url = new URL(req.url || "/", `https://${host}`);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  try {
    if (pathname === "/manifest.json") {
      return sendJson(res, 200, {
        id: "hifi-lrclib",
        name: "HiFi Lossless + LRCLIB",
        version: APP_VERSION,
        description: "Streaming FLAC dari cluster HiFi-API dengan lirik tersinkronisasi LRCLIB",
        author: "Custom",
        category: "sources",
        flairs: ["lossless", "hi-res"],
        resources: ["search", "stream", "lyrics"]
      });
    }

    if (pathname === "/search") {
      return await handleSearch(url, res);
    }

    if (pathname.startsWith("/stream/")) {
      const trackId = decodeURIComponent(pathname.slice("/stream/".length));
      return await handleStream(trackId, url, res);
    }

    if (pathname === "/stream") {
      const trackId = url.searchParams.get("id") || "";
      return await handleStream(trackId, url, res);
    }

    if (pathname === "/lyrics") {
      return await handleLyrics(url, res);
    }

    if (pathname === "/") {
      return sendJson(res, 200, {
        status: "ok",
        module: "HiFi Lossless + LRCLIB",
        version: APP_VERSION,
        endpoints: [
          "/manifest.json",
          "/search?q=Daft+Punk",
          "/stream/{id}?quality=LOSSLESS",
          "/lyrics?title=Get+Lucky&artist=Daft+Punk"
        ]
      });
    }

    return sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
  } catch (err) {
    return sendJson(res, 502, { error: err?.message || "Terjadi kesalahan pada server." });
  }
}
