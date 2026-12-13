/**
 * CinemaOS - HDHub + HubCloud (Nuvio QuickJS plugin).
 *
 * The HDHub Stremio addon returns HubCloud / HubDrive pages for many titles and direct
 * links for others. The old Nuvio plugin discarded the HubCloud pages; this version
 * resolves them to the direct FSL / PixelDrain / Download File links, matching the
 * current CinemaOS native HDhub4u and 4KHDHub scrapers.
 *
 * No timers exist in the Nuvio QuickJS host. Requests use the host fetch timeout and
 * are kept in small batches so the provider stays within its 60 second budget.
 */
var BASE = 'https://hdhub.thevolecitor.qzz.io/eyJ0b3Jib3giOiJ1bnNldCIsInF1YWxpdGllcyI6IjIxNjBwLDEwODBwLDcyMHAiLCJzb3J0IjoiZGVzYyJ9';
var TMDB_PROXIES = ['https://cinemaos.in/api/tmdb', 'https://cinemaos.tech/api/tmdb'];
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
var SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
var MAX_RELEASES = 4;
var MAX_DIRECT = 14;
var MAX_RESULTS = 12;
var hubCache = {};

function hostOf(url) {
  var m = String(url || '').match(/^https?:\/\/([^\/]+)/i);
  return m ? m[1].toLowerCase() : '';
}

function stripTags(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlUnescape(value) {
  return String(value || '')
    .replace(/&#(\d+);/g, function (m, n) { try { return String.fromCodePoint(parseInt(n, 10)); } catch (e) { return m; } })
    .replace(/&amp;/g, '&')
    .replace(/&#x26;/g, '&')
    .replace(/&quot;/g, '"');
}

function b64decode(value) {
  try {
    var s = String(value || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return atob(s);
  } catch (e) {
    return null;
  }
}

function rot13(value) {
  return String(value || '').replace(/[a-zA-Z]/g, function (ch) {
    var code = ch.charCodeAt(0);
    var base = code >= 97 ? 97 : 65;
    return String.fromCharCode(((code - base + 13) % 26) + base);
  });
}

function normTitle(value) {
  return String(value || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function qualityNumber(value) {
  var text = String(value || '');
  if (/2160p|\b4k\b|\buhd\b/i.test(text)) return 2160;
  var m = text.match(/(\d{3,4})p/i);
  return m ? parseInt(m[1], 10) : 0;
}

function qualityLabel(value) {
  var n = typeof value === 'number' ? value : qualityNumber(value);
  if (n >= 2160) return '2160p';
  if (n > 0) return String(n) + 'p';
  return 'HD';
}

function qualityRank(value) {
  var n = typeof value === 'number' ? value : qualityNumber(value);
  if (n === 1080) return 0;
  if (n === 720) return 1;
  if (n >= 2160) return 2;
  if (n === 480) return 4;
  return 3;
}

function sizeOf(value) {
  var m = String(value || '').match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  return m ? m[1] + ' ' + m[2].toUpperCase() : '';
}

function containerType(url) {
  return /\.mp4(\?|&|$)/i.test(String(url || '')) ? 'mp4' : 'mkv';
}

function safeUrl(value) {
  return String(value || '').replace(/ /g, '%20').replace(/\[/g, '%5B').replace(/\]/g, '%5D');
}

function serverRank(value) {
  var text = String(value || '');
  if (/10Gbps/i.test(text)) return 0;
  if (/FSLv2/i.test(text)) return 1;
  if (/FSL/i.test(text)) return 2;
  if (/Pixel/i.test(text)) return 3;
  if (/Download File/i.test(text)) return 4;
  return 5;
}

function cleanTitle(value) {
  return stripTags(value)
    .replace(/\.(mkv|mp4|avi|webm|m4v)$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function tmdbInfo(type, id) {
  for (var i = 0; i < TMDB_PROXIES.length; i++) {
    try {
      var base = TMDB_PROXIES[i];
      var ref = base.replace(/\/api\/tmdb$/, '') + '/' + (type === 'movie' ? 'movie' : 'tv') + '/' + id;
      var res = await fetch(base + '?requestID=' + (type === 'movie' ? 'movieData' : 'tvData') + '&id=' + id + '&language=en-US', {
        headers: {
          Accept: '*/*',
          'Accept-Language': 'en-IN,en;q=0.9',
          'User-Agent': SAFARI_UA,
          Referer: ref,
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty'
        }
      });
      if (!res.ok) continue;
      var d = await res.json();
      return {
        title: (d && (d.title || d.name)) || '',
        year: String((d && (d.release_date || d.first_air_date)) || '').slice(0, 4),
        imdbId: (d && ((d.external_ids && d.external_ids.imdb_id) || d.imdb_id)) || ''
      };
    } catch (e) {}
  }
  return { title: '', year: '', imdbId: '' };
}

var animeCache = {};
async function isAnimeTmdb(id) {
  if (animeCache[id] !== undefined) return animeCache[id];
  var value = false;
  try {
    var res = await fetch('https://arm.haglund.dev/api/v2/themoviedb?id=' + id);
    if (res.ok) {
      var json = await res.json();
      value = Array.isArray(json) && json.length > 0;
    }
  } catch (e) {}
  animeCache[id] = value;
  return value;
}

async function headVideo(url, headers) {
  try {
    var h = { 'User-Agent': UA };
    var extra = headers || {};
    Object.keys(extra).forEach(function (key) { h[key] = extra[key]; });
    h.Range = 'bytes=0-63';
    var res = await fetch(url, { headers: h, redirect: 'follow' });
    var ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    if (!res.ok || /text\/html|application\/json/i.test(ct)) return false;
    if (res.status === 200) return false;
    var bytes = new Uint8Array(await res.arrayBuffer());
    var mkv = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    var mp4 = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
    return mkv || mp4 || /^video\//i.test(ct);
  } catch (e) {
    return false;
  }
}

async function hlsOk(url, headers) {
  try {
    var h = { 'User-Agent': UA };
    var extra = headers || {};
    Object.keys(extra).forEach(function (key) { h[key] = extra[key]; });
    var res = await fetch(url, { headers: h, redirect: 'follow' });
    if (!res.ok) return false;
    var text = await res.text();
    return text.indexOf('#EXTM3U') >= 0;
  } catch (e) {
    return false;
  }
}

async function fetchPage(url, referer) {
  var h = { 'User-Agent': SAFARI_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };
  if (referer) h.Referer = referer;
  var res = await fetch(url, { headers: h, redirect: 'follow' });
  if (!res.ok) return null;
  return await res.text();
}

async function unwrapGreenMotors(url) {
  if (!/greenmotors\./i.test(url)) return url;
  var html = await fetchPage(url);
  if (!html) return null;
  var payload = (html.match(/s\(\s*['"]o['"]\s*,\s*['"]([^'"]+)['"]/) || [])[1];
  if (!payload) return null;
  var step1 = b64decode(payload);
  if (!step1) return null;
  var step2 = b64decode(step1);
  if (!step2) return null;
  var json = b64decode(rot13(step2));
  if (!json) return null;
  var object = null;
  try { object = JSON.parse(json); } catch (e) { return null; }
  var target = b64decode(object && object.o);
  return target && /^http/i.test(target) ? target : null;
}

async function followRedirect(url) {
  try {
    var res = await fetch(url, {
      headers: { 'User-Agent': SAFARI_UA, Range: 'bytes=0-0' },
      redirect: 'follow'
    });
    var finalUrl = String(res.url || url);
    var match = finalUrl.match(/[?&]link=(https?[^&]+)/);
    var picked = match ? decodeURIComponent(match[1]) : finalUrl;
    if (res.ok && /googleusercontent|\.mkv|\.mp4|workers\.dev/i.test(picked)) return picked;
  } catch (e) {}
  return null;
}

async function parseServers(html) {
  var size = (html.match(/id=["']size["'][^>]*>([^<]+)/i) || [])[1];
  if (!size) {
    var fileSize = html.match(/File Size[^<]*<[^>]*>([^<]+)/i);
    if (fileSize) size = sizeOf(fileSize[1]);
  }
  var file = (html.match(/<title>([^<]+)<\/title>/i) || [])[1];
  var direct = [];
  var redirects = [];
  var anchor = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var match;
  while ((match = anchor.exec(html))) {
    var tag = match[0];
    if (!/class=["'][^"']*btn/i.test(tag)) continue;
    var href = htmlUnescape(match[1]);
    var label = stripTags(match[2]);
    if (!/^https?:/i.test(href)) continue;
    var lower = href.toLowerCase();
    if (lower.indexOf('/tg/go') >= 0 || lower.indexOf('t.me/') >= 0 || lower.indexOf('/admin') >= 0 || lower.indexOf('google.com/search') >= 0) continue;
    if (lower.indexOf('r2.cloudflarestorage.com') >= 0) {
      direct.push({ url: href, server: 'FSLv2', size: size, file: file });
    } else if (lower.indexOf('pixeldrain') >= 0) {
      var id = (href.match(/\/(?:u|api\/file)\/([A-Za-z0-9]+)/) || [])[1];
      if (id) {
        var origin = (href.match(/^https?:\/\/[^/]+/) || [''])[0];
        direct.push({ url: origin + '/api/file/' + id + '?download', server: 'PixelDrain', size: size, file: file });
      }
    } else if (lower.indexOf('workers.dev') >= 0 && /\.(mkv|mp4|m4v|webm)(\?|$)/i.test(href)) {
      direct.push({ url: href, server: 'Download File', size: size, file: file });
    } else if (/FSL/i.test(label) && /\.(mkv|mp4)(\?|$)/i.test(href)) {
      direct.push({ url: href, server: 'FSL', size: size, file: file });
    } else if (/10Gbps|Pixel/i.test(label) || lower.indexOf('pixel.hubcloud') >= 0 || /\/\/gpdl\d*\./i.test(lower)) {
      redirects.push({ url: href, server: /Pixel/i.test(label) ? 'PixelServer' : '10Gbps' });
    }
  }
  var resolved = [];
  var maxRedirects = Math.min(redirects.length, 2);
  for (var i = 0; i < maxRedirects; i++) {
    var resolvedUrl = await followRedirect(redirects[i].url);
    if (resolvedUrl) resolved.push({ url: resolvedUrl, server: redirects[i].server, size: size, file: file });
  }
  return direct.concat(resolved);
}

async function hubcloud(url) {
  var html = await fetchPage(url);
  if (!html) return [];
  var gate = (html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/i) || [])[1];
  if (!gate) gate = (html.match(/href=["'](https?:\/\/[^"']*hubcloud\.php[^"']*)["']/i) || [])[1];
  if (!gate) return [];
  var referer = 'https://' + hostOf(url) + '/';
  var serverHtml = await fetchPage(htmlUnescape(gate), referer);
  return serverHtml ? await parseServers(serverHtml) : [];
}

async function vcloud(url) {
  var html = await fetchPage(url);
  if (!html) return [];
  var encoded = (html.match(/atob\(\s*atob\(\s*['"]([^'"]+)['"]/i) || [])[1];
  if (encoded) {
    var step1 = b64decode(encoded);
    var step2 = step1 ? b64decode(step1) : null;
    if (step2 && /^http/i.test(step2)) {
      var serverHtml = await fetchPage(step2, url);
      if (serverHtml) return await parseServers(serverHtml);
    }
  }
  return await parseServers(html);
}

async function fastdl(url) {
  var html = await fetchPage(url);
  if (!html) return [];
  var reurl = (html.match(/reurl\s*=\s*["']([^"']+)["']/i) || [])[1];
  if (!reurl) return [];
  var match = reurl.match(/[?&]link=(https?.+)$/);
  var link = match ? decodeURIComponent(match[1]) : reurl;
  return link ? [{ url: link, server: 'G-Direct', size: '', file: '' }] : [];
}

async function resolveHub(rawUrl, depth) {
  if (!rawUrl || depth > 3) return [];
  var url = await unwrapGreenMotors(rawUrl);
  if (!url) return [];
  var cached = hubCache[url];
  if (cached && Date.now() - cached.at < 300000) return cached.links;
  var host = hostOf(url);
  var links = [];
  try {
    if (host.indexOf('hubcloud') >= 0) {
      links = await hubcloud(url);
    } else if (host.indexOf('vcloud') >= 0) {
      links = await vcloud(url);
    } else if (host.indexOf('hubdrive') >= 0 || host.indexOf('hblinks') >= 0) {
      var html = await fetchPage(url);
      if (html) {
        var next = (html.match(/href=["'](https?:\/\/[^"']*(?:hubcloud|vcloud)[^"']*)["']/i) || [])[1];
        if (next) links = await resolveHub(htmlUnescape(next), depth + 1);
      }
    } else if (host.indexOf('fastdl') >= 0) {
      links = await fastdl(url);
    }
  } catch (e) {
    links = [];
  }
  if (links.length) hubCache[url] = { at: Date.now(), links: links };
  return links;
}

function resultFromLink(link, release) {
  var qualityNumberValue = qualityNumber(link.file || release.label || release.quality);
  if (!qualityNumberValue && release.quality) qualityNumberValue = qualityNumber(release.quality);
  var quality = qualityLabel(qualityNumberValue);
  var title = cleanTitle(link.file || release.label || 'HDHub link');
  var size = link.size || release.size || '';
  return {
    name: 'HDHub · ' + (link.server || 'HubCloud') + (quality !== 'HD' ? ' · ' + quality : ''),
    title: title,
    url: safeUrl(link.url),
    server: link.server || 'HubCloud',
    quality: quality,
    size: size,
    provider: 'HDHub',
    type: containerType(link.url),
    headers: { 'User-Agent': UA }
  };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var id = String(tmdbId || '').trim();
    if (/^(kitsu|anilist|mal|myanimelist|anidb):/i.test(id)) return [];
    if (!/^\d+$/.test(id)) return [];
    var type = mediaType === 'movie' ? 'movie' : 'tv';
    if (type === 'tv' && await isAnimeTmdb(id)) return [];

    var info = await tmdbInfo(type, id);
    if (!info.imdbId) return [];
    var seasonNumber = Number(season) || 1;
    var episodeNumber = Number(episode) || 1;
    var path = type === 'movie' ? 'movie/' + info.imdbId : 'series/' + info.imdbId + '%3A' + seasonNumber + '%3A' + episodeNumber;
    var res = await fetch(BASE + '/stream/' + path + '.json', {
      headers: { 'User-Agent': UA, Accept: 'application/json' }
    });
    if (!res.ok) return [];
    var json = await res.json();
    var streams = (json && json.streams) || [];
    var hubReleases = [];
    var directCandidates = [];

    streams.forEach(function (stream) {
      if (!stream || !stream.url || stream.externalUrl) return;
      var desc = String(stream.description || stream.title || '');
      var lines = desc.split('\n');
      var quality = qualityNumber(stream.name + ' ' + desc);
      var sizeMatch = desc.match(/💾\s*([\d.]+\s*[GMK]B)/);
      var hostMatch = (lines[0] || '').match(/^\[([^\]]+)\]/);
      var host = (hostMatch ? hostMatch[1] : ((lines[lines.length - 1] || '').split('|')[0] || 'HDHub')).trim();
      var file = ((lines[0] || '').replace(/^(\[[^\]]*\]\s*)+/, '') || stream.name || '').trim();
      var behavior = stream.behaviorHints && stream.behaviorHints.proxyHeaders && stream.behaviorHints.proxyHeaders.request;
      if (/download only/i.test(host + ' ' + file)) return;
      var candidate = {
        url: stream.url,
        quality: quality,
        label: file,
        size: sizeMatch ? sizeMatch[1] : '',
        host: host,
        headers: behavior || {}
      };
      if (/hubcloud|hubdrive|hblinks|vcloud|greenmotors|fastdl/i.test(stream.url)) {
        hubReleases.push(candidate);
      } else if (/\.(mkv|mp4|m4v|webm)(\?|$)|\.m3u8(\?|$)/i.test(stream.url)) {
        directCandidates.push(candidate);
      }
    });

    var results = [];
    hubReleases.sort(function (a, b) { return qualityRank(a.quality) - qualityRank(b.quality); });
    var chosenReleases = hubReleases.slice(0, MAX_RELEASES);
    var resolved = await Promise.all(chosenReleases.map(async function (release) {
      try {
        return { release: release, links: await resolveHub(release.url, 0) };
      } catch (e) {
        return { release: release, links: [] };
      }
    }));
    resolved.forEach(function (entry) {
      (entry.links || []).forEach(function (link) {
        if (!link || !link.url) return;
        results.push(resultFromLink(link, entry.release));
      });
    });

    directCandidates.sort(function (a, b) { return qualityRank(a.quality) - qualityRank(b.quality); });
    var direct = directCandidates.slice(0, MAX_DIRECT);
    var checks = await Promise.all(direct.map(async function (candidate) {
      var ok = /\.m3u8(\?|$)/i.test(candidate.url)
        ? await hlsOk(candidate.url, candidate.headers)
        : await headVideo(candidate.url, candidate.headers);
      return { candidate: candidate, ok: ok };
    }));
    checks.forEach(function (entry) {
      if (!entry.ok) return;
      var candidate = entry.candidate;
      results.push({
        name: 'HDHub · ' + candidate.host + (candidate.quality ? ' · ' + qualityLabel(candidate.quality) : ''),
        title: 'HDHub · ' + candidate.host + ' · ' + candidate.label,
        url: safeUrl(candidate.url),
        server: candidate.host,
        quality: qualityLabel(candidate.quality),
        size: candidate.size,
        provider: 'HDHub',
        type: /\.mp4(\?|&|$)/i.test(candidate.url) ? 'mp4' : 'mkv',
        headers: candidate.headers
      });
    });

    var seen = {};
    results = results.filter(function (item) {
      if (!item || !item.url || seen[item.url]) return false;
      seen[item.url] = true;
      return true;
    });
    results.sort(function (a, b) {
      return qualityRank(a.quality) - qualityRank(b.quality) || serverRank(a.server) - serverRank(b.server);
    });
    return results.slice(0, MAX_RESULTS);
  } catch (err) {
    console.error('hdhub error: ' + (err && err.message ? err.message : err));
    return [];
  }
}

module.exports = { getStreams: getStreams };
