const mangayomiSources = [
  {
    "name": "SBXH9 만화 (실험)",
    "id": 2841905963,
    "baseUrl": "https://toki39.com",
    "lang": "ko",
    "typeSource": "single",
    "iconUrl": "https://toki39.com/favicon.ico",
    "dateFormat": "",
    "dateFormatLocale": "ko_KR",
    "isNsfw": true,
    "hasCloudflare": true,
    "sourceCodeUrl": "https://raw.githubusercontent.com/andy0405-bot/mangayomi-sbxh/main/source.js",
    "apiUrl": "",
    "version": "0.1.9",
    "isManga": true,
    "itemType": 0,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "0.1.9 웹뷰 · 목록이 멈추면 이 소스에서 sb진단 검색"
  }
];

class DefaultExtension extends MProvider {
  get base() {
    const configured = this.source && this.source.baseUrl;
    return !configured || /^https?:\/\/sbxh9\.com\/?$/i.test(configured)
      ? "https://toki39.com" : configured.replace(/\/$/, "");
  }
  // Keep existing library keys, but never request the retired host.
  isOldLink(url) { return /^https?:\/\/sbxh9\.com\/manhwa\//i.test(url); }
  absolute(href) {
    if (!href) return "";
    if (this.isOldLink(href)) return this.base + this.path(href);
    if (/^https?:\/\//i.test(href)) return href;
    if (href.indexOf("//") === 0) return "https:" + href;
    return this.base + (href.charAt(0) === "/" ? href : "/" + href);
  }
  path(url) {
    return url.replace(/^https?:\/\/[^/]+/i, "") || "/";
  }
  async doc(path, mark = () => {}) {
    const target = this.absolute(path);
    if (!target.startsWith(this.base + "/")) throw new Error("웹뷰 주소가 사이트와 달라.");
    const script = "(" + documentScript + ")(" + JSON.stringify(target) + ")";
    mark("W1 백그라운드 웹뷰 응답 대기");
    const result = await evaluateJavascriptViaWebview(target, {}, [script], 30);
    mark("W2 웹뷰 반환값 확인");
    if (!result) throw new Error("웹뷰에서 페이지 응답을 받지 못했어.");
    mark("W3 웹뷰 JSON 해석");
    const data = JSON.parse(result);
    mark("W4 웹뷰 페이지 확인");
    if (data.error) throw new Error(data.error);
    if (Array.isArray(data.cards) && path.startsWith("/manhwa/updates")) return data;
    if (!data.html) throw new Error("웹뷰에서 읽을 내용이 없어.");
    mark("W5 웹뷰 HTML 해석");
    return new Document(data.html);
  }
  text(el) { return el ? String(el.text || "").trim() : ""; }
  attr(el, key) { return el ? String(el.attr(key) || "") : ""; }
  async listing(page, byEpisode) {
    const key = "sb-diag-019-" + (byEpisode ? "latest" : "popular");
    const started = Date.now();
    let stage = "L0 목록 시작", timer, finished = false;
    const mark = label => {
      if (finished) return;
      stage = label;
      const record = new Date(started).toISOString() + " p" + page + " " + label;
      try { new SharedPreferences().setString(key, record); } catch (_) {}
    };
    mark(stage);
    try {
      const job = this.readList(page, byEpisode, mark);
      let result;
      if (typeof setTimeout === "function" && typeof clearTimeout === "function") {
        const limit = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("45초 응답 대기 초과")), 45000);
        });
        result = await Promise.race([job, limit]);
      } else result = await job;
      mark("L4 반환 " + result.list.length + "개");
      return result;
    } catch (err) {
      const where = stage;
      mark(where + " · 실패");
      const message = String(err).split("\n")[0].replace(/https?:\/\/\S+/gi,"[주소]").slice(0,120);
      throw new Error("[SB 019 " + where + "] " + message);
    } finally {
      finished = true;
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  async readList(page, byEpisode, mark) {
    const doc = await this.doc("/manhwa/updates" + (page === 1 ? "" : "?page=" + page), mark);
    mark("L1 페이지 확인");
    const {cards,active,hasNextPage} = doc;
    if (!Array.isArray(cards)) throw new Error("웹뷰 목록 형식이 달라.");
    if (page > 1 && active !== page) return {list: [], hasNextPage: false};
    const list = [], seen = new Set(), times = {};
    mark("L2 작품 카드 " + cards.length + "개");
    for (const {episode,series:link,name,iso,label,cover} of cards) {
      const series = link || episode.replace(/^(\/manhwa\/[^/]+)\/[^/]+$/, "$1");
      if (!/^\/manhwa\/[^/?#]+\/?$/.test(series) || !name) continue;
      if (episode && /^\d\d\/\d\d \d\d:\d\d$/.test(label) && Number.isFinite(Date.parse(iso))) {
        times[episode] = [String(Date.parse(iso)), label];
      }
      const key = byEpisode ? episode || series : series;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({name, link: this.absolute(series),
        imageUrl: this.absolute(cover)});
    }
    if (page === 1 && !list.length) throw new Error("목록에 유효한 작품이 없어.");
    mark("L3 업로드 시각 저장");
    if (Object.keys(times).length) {
      new SharedPreferences().setString("updates-v1-" + ((page - 1) % 10), JSON.stringify(times));
    }
    return {list, hasNextPage: !!list.length && hasNextPage};
  }
  getPopular(page) { return this.listing(page, false); }
  getLatestUpdates(page) { return this.listing(page, true); }

  recentUploadTimes() {
    // One snapshot per recently browsed listing page, scoped by the app to this source.
    const prefs = new SharedPreferences(), times = {};
    for (let i = 0; i < 10; i++) {
      const saved = prefs.getString("updates-v1-" + i, "");
      if (saved) {
        try { Object.assign(times, JSON.parse(saved)); } catch (_) { /* Old cache entry */ }
      }
    }
    return times;
  }
  async search(query, page, filters) {
    if (page > 1) return {list:[],hasNextPage:false};
    if (String(query).trim().toLowerCase() === "sb진단") {
      const prefs = new SharedPreferences();
      const read = suffix => prefs.getString("sb-diag-019-" + suffix, "") || "기록 없음";
      throw new Error("[SB 019 · UTC] 인기 " + read("popular") + " / 최신 " + read("latest"));
    }
    // Search HTML was not part of the supplied snapshots; do not claim supported.
    // Best-effort use of verified search form parameters.
    var d = await this.doc("/search?q=" + encodeURIComponent(query || "") + "&field=title&match=contains");
    var links = d.select('a[href^="/manhwa/"]');
    var list = [], seen = {};
    for (var i=0; i<links.length; i++) {
      var a=links[i], href=this.attr(a,"href");
      if (!/^\/manhwa\/[^/]+$/.test(href)) continue;
      var name=this.text(a);
      if (!name || name === "만화" || name === "전편보기" || seen[href]) continue;
      seen[href]=true;
      list.push({name:name,link:this.absolute(href)});
    }
    return {list:list,hasNextPage:false};
  }
  async allChapterRows(path, firstDocument) {
    let doc = firstDocument, page = 1;
    const rows = [], seen = new Set(), unavailable = new Set();
    const countText = this.text(doc.selectFirst(".ep-section-count")).replace(/,/g, "");
    const countMatch = /(\d+)/.exec(countText);
    const expected = countMatch ? Number(countMatch[1]) : null;
    while (true) {
      const pager = doc.select(".episode-pager")[0];
      if (pager && Number(this.text(pager.selectFirst(".is-active"))) !== page) {
        throw new Error("회차 페이지 응답 불일치: 요청 " + page + "페이지.");
      }
      const before = rows.length + unavailable.size;
      for (const item of doc.select("li.ep-row-v2")) {
        if (item.select("a.ep-row-v2-link").length || !item.select(".ep-row-v2-link.is-disabled").length) continue;
        const ref = this.attr(item, "data-episode-ref");
        if (!ref) throw new Error("열람 불가 회차의 식별자를 확인하지 못했어.");
        unavailable.add(ref);
      }
      for (const row of doc.select("li.ep-row-v2 a.ep-row-v2-link")) {
        const href = this.attr(row, "href");
        const address = this.absolute(href);
        if (!href || this.path(address).split("?")[0].indexOf(path + "/") !== 0) continue;
        if (seen.has(address)) continue;
        seen.add(address);
        rows.push(row);
      }
      if (rows.length + unavailable.size === before && (page > 1 || expected > 0)) {
        throw new Error("회차 목록 진행이 멈췄어 (" + page + "페이지, " + rows.length + "회차). 다시 시도해 줘.");
      }
      let next = null;
      if (pager) {
        for (const link of pager.select("a[href]")) {
          const href = this.attr(link, "href");
          const target = this.path(this.absolute(href));
          const match = /[?&]epage=(\d+)(?:&|$)/.exec(target);
          if (target.split("?")[0] !== path || !match) continue;
          const candidate = Number(match[1]);
          if (candidate > page && (!next || candidate < next.page)) next = {page: candidate, href};
        }
      }
      if (!next) {
        if (expected !== null && rows.length + unavailable.size !== expected) {
          throw new Error("전체 회차 수 불일치: " + rows.length + "개, 열람 불가 " + unavailable.size + "개 / 총 " + expected + ". 목록 변경 또는 누락을 확인해 줘.");
        }
        return rows;
      }
      if (next.page !== page + 1) throw new Error("연속된 다음 회차 페이지 링크를 찾지 못했어.");
      page = next.page;
      try {
        doc = await this.doc(next.href);
      } catch (error) {
        throw new Error("회차 " + page + "페이지를 가져오지 못했어 (" + rows.length + "회차 수신). " + String(error));
      }
    }
  }

  async getDetail(url) {
    var path=this.path(url);
    const libraryLink = href => {
      const current = this.absolute(href);
      return this.isOldLink(url) && current.startsWith(this.base + "/manhwa/")
        ? url.slice(0, url.indexOf("/manhwa/")) + this.path(current) : current;
    };
    // Follow series page rather than episode page.
    var bits=path.split("/").filter(Boolean);
    if (bits.length > 2 && bits[0] === "manhwa") path="/"+bits.slice(0,2).join("/");
    var d=await this.doc(path);
    var title=this.text(d.selectFirst("h1.hero-v2-title"));
    var cover=d.selectFirst('meta[property="og:image"]');
    var intro=d.select(".hero-v2-description")[0] || d.selectFirst(".hero-v2-synopsis");
    var author=d.selectFirst(".hero-v2-author");
    var genreEls=d.select(".hero-v2-tags a, .hero-v2-genres a, .hero-v2-genre a");
    var genres=[];
    for (var i=0;i<genreEls.length;i++) { var g=this.text(genreEls[i]); if(g) genres.push(g.replace(/^#/,"")); }
    var rows=await this.allChapterRows(path, d);
    const times = this.recentUploadTimes();
    var chapters=[],seen={};
    for(var j=0;j<rows.length;j++) {
      var row=rows[j],href=this.attr(row,"href");
      if(!href || seen[href]) continue;
      seen[href]=true;
      var name=this.text(row.selectFirst(".ep-row-v2-title strong")) || this.text(row.selectFirst(".ep-row-v2-title"));
      const chapter = {name:name||("회차 "+(j+1)),url:libraryLink(href)};
      const upload = times[href];
      if (upload) {
        chapter.dateUpload = upload[0];
        chapter.scanlator = "업로드 " + upload[1];
      } else {
        const day = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(this.text(row.selectFirst(".ep-row-v2-date")));
        if (day) {
          const stamp = Date.parse("20"+day[1]+"-"+day[2]+"-"+day[3]+"T00:00:00+09:00");
          if (Number.isFinite(stamp)) chapter.dateUpload = String(stamp);
        }
      }
      chapters.push(chapter);
    }
    if(!title) throw new Error("상세 페이지 제목 선택자를 찾지 못함 (구조 변경 또는 차단)");
    return {name:title,link:libraryLink(path),imageUrl:this.absolute(this.attr(cover,"content")),
      author:this.text(author),description:this.text(intro),genre:genres,
      status: d.select(".pill-status.ongoing").length ? 0 : 5, chapters:chapters};
  }
  async getPageList(url) {
    const chapter = this.absolute(url);
    if (!chapter.startsWith(this.base + "/manhwa/")) throw new Error("회차 주소가 사이트와 달라.");
    const asPages = urls => urls.map(url => ({url, headers: {Referer: this.base + "/"}}));
    // Use the site's normal reader. No private APIs, session export or script modification.
    const script = "(" + readerScript + ")(" + JSON.stringify(chapter) + ")";
    const result = await evaluateJavascriptViaWebview(chapter, {}, [script], 95);
    if (!result) throw new Error("앱 WebView에서 회차 이미지 목록을 받지 못했어.");
    const data = JSON.parse(result);
    if (data.error) throw new Error(data.error);
    if (!Array.isArray(data.urls) || !data.urls.length ||
        data.urls.some(address => typeof address !== "string" || !/^https?:\/\//i.test(address)) ||
        new Set(data.urls).size !== data.urls.length) {
      throw new Error("WebView가 유효한 회차 이미지 목록을 반환하지 않았어.");
    }
    return asPages(data.urls);
  }
  getFilterList() { return []; }
  getSourcePreferences() { return []; }
}


// Wait for the app channel without issuing a second page request.
const responseBridge = String.raw`let completed = false;
  function send(value) {
    if (completed) return;
    completed = true;
    const payload = JSON.stringify(value);
    const deadline = Date.now() + 5000;
    let sent = false, timer;
    function flush() {
      if (sent) return;
      const bridge = window.flutter_inappwebview;
      if (bridge && typeof bridge.callHandler === "function") {
        sent = true;
        if (timer !== undefined) clearTimeout(timer);
        if (window.removeEventListener) window.removeEventListener("flutterInAppWebViewPlatformReady", flush);
        bridge.callHandler("setResponse", payload);
        return;
      }
      if (Date.now() < deadline) {
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(flush, 100);
      } else if (window.removeEventListener) {
        window.removeEventListener("flutterInAppWebViewPlatformReady", flush);
      }
    }
    if (window.addEventListener) window.addEventListener("flutterInAppWebViewPlatformReady", flush);
    flush();
  }`;

const accessCheck = String.raw`function blocked() {
  const nav = window.performance && typeof window.performance.getEntriesByType === "function" && window.performance.getEntriesByType("navigation")[0];
  return !!((nav && nav.responseStatus >= 400) ||
    /Just a moment|Access denied|Forbidden|로그인 필요|접근 거부|Too Many Requests|^403|^429/i.test(document.title) ||
    document.querySelector("#challenge-form, #challenge-running") ||
    (document.querySelector("form input[type=password]") && !document.querySelector("li.upd-card, .vw-imgs, .hero-v2-title, a[href^='/manhwa/']")));
}`;

const documentScript = String.raw`function readDocument(target) {
  ${accessCheck}
  ${responseBridge}
  const url = new URL(target);
  if (location.origin !== url.origin || location.pathname !== url.pathname || location.search !== url.search) {
    return send({error:"웹뷰 주소가 변경됐어. 로그인 또는 사이트 주소를 확인해 줘."});
  }
  if (blocked()) {
    return send({error:"웹뷰에서 인증 또는 접근 제한이 확인됐어."});
  }
  if (url.pathname === "/manhwa/updates") {
    const until = Date.now() + 6000;
    function readCards() {
      try { parseCards(); } catch (err) { send({error:"목록 읽기 실패 " + err.name}); }
    }
    function parseCards() {
      if (location.href.split("#")[0] !== url.href.split("#")[0] || blocked()) {
        return send({error:"웹뷰에서 접근 제한 또는 주소 변경을 확인했어."});
      }
      const cards = document.querySelectorAll("li.upd-card");
      if (!cards.length) {
        if (Date.now() < until) return setTimeout(readCards, 250);
        return send({error:"웹뷰에 작품 카드가 없어. 사이트 표시 상태를 확인해 줘."});
      }
      const pager = document.querySelector(".upd-pager");
      const text = n => n ? n.textContent.trim() : "";
      const attr = (n,k) => n && n.getAttribute(k) || "";
      const path = a => {
        const href = attr(a,"href");
        if (!href) return "";
        try {
          const u = new URL(href,url.href);
          return u.origin === url.origin ? u.pathname : "";
        } catch (_) { return ""; }
      };
      const items = Array.from(cards, card => {
        const q = selector => card.querySelector(selector);
        const time = q("time.upd-thumb-time"), img = q(".upd-thumb img");
        const cover = attr(img,"data-src") || attr(img,"src");
        return {episode:path(q("a.upd-card-main")),series:path(q("a.upd-allbtn")),
          name:text(q(".upd-title")),iso:attr(time,"datetime") || attr(time,"title"),
          label:text(time),cover:/^data:/i.test(cover) ? "" : cover};
      });
      send({cards:items,active:Number(text(pager && pager.querySelector(".is-active"))),
        hasNextPage:!!(pager && pager.querySelector('button[aria-label="끝 페이지"]:not([disabled])'))});
    }
    return readCards();
  }
  const root = document.documentElement.cloneNode(true);
  root.querySelectorAll("script,style,iframe,noscript,input,textarea,meta:not([property='og:image'])").forEach(n => n.remove());
  send({html:root.outerHTML});
}`;

const readerScript = String.raw`function readRenderedChapter(chapter) {
  ${accessCheck}
  ${responseBridge}
  const deadline = Date.now() + 80000;
  const urls = new Map();
  let expected = 0;
  let started = false;
  function collect() {
    const target = new URL(chapter);
    if (location.origin !== target.origin || location.pathname !== target.pathname || location.search !== target.search) {
      send({error: "회차 URL이 다른 페이지로 이동했어."});
      return;
    }
    if (blocked()) {
      send({error:"웹뷰에서 인증 또는 접근 제한이 확인됐어."});
      return;
    }
    const viewer = document.querySelector(".vw-imgs");
    if (viewer) {
      expected = Number(viewer.getAttribute("data-viewer-image-count"));
      const images = Array.from(viewer.querySelectorAll("img.viewer-ratio-img"));
      const numbered = [];
      for (const img of images) {
        const match = /^page\s+(\d+)$/i.exec(img.alt.trim());
        if (!match) continue;
        const n = Number(match[1]);
        if (n < 1 || n > expected) continue;
        numbered.push(n);
        // A lazy img can have a valid address before the browser decodes the pixels.
        for (const raw of [img.getAttribute("data-src"), img.currentSrc, img.getAttribute("src")]) {
          if (!raw || !raw.trim() || /^[?#]/.test(raw.trim())) continue;
          try {
            const address = new URL(raw, document.baseURI);
            if (/^https?:$/.test(address.protocol)) {
              urls.set(n, address.href);
              break;
            }
          } catch (_) { /* Try the next DOM attribute. */ }
        }
      }
      if (expected > 0 && urls.size === expected) {
        const pages = Array.from({length: expected}, (_, i) => urls.get(i + 1));
        if (pages.every(Boolean)) {
          send({urls: pages});
          return;
        }
      }
      if (!started) {
        viewer.scrollIntoView({block: "start"});
        started = true;
      } else if (numbered.length) {
        let next = 1;
        while (urls.has(next)) next++;
        // An unmounted gap may lie above the current viewport. Walk back to it.
        const direction = next < Math.min(...numbered) ? -1 : 1;
        if (!numbered.includes(next)) {
          window.scrollBy(0, direction * Math.max(1, Math.round(window.innerHeight * 0.8)));
        } else {
          const waiting = images.find(img => img.alt.trim().toLowerCase() === "page " + next);
          if (waiting) waiting.scrollIntoView({block: "center"});
        }
      }
    }
    if (Date.now() >= deadline) {
      send({error: "앱 WebView에서 확인한 회차 이미지 " + urls.size + "/" +
        (expected || "?") + "장. 일반 웹뷰에서 회차 표시 상태를 확인해 줘."});
      return;
    }
    setTimeout(collect, 200);
  }
  collect();
}`;
