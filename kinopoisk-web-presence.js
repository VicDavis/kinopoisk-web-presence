registerParser({
  id: "vicdavis_hd.kinopoisk.ru_Lio",
  domain: "hd.kinopoisk.ru",
  authors: ["Vic Davis"],
  authorsLinks: ["https://github.com/VicDavis"],
  title: "Кинопоиск",
  version: "1.2.1",
  description: "Название, обложка, время и ссылка на фильм. Для сериалов показывает сезон и серию. Пауза до 20 минут, пока вкладка на виду.",
  lastUpdated: "1798305011324",
  mode: "watch",
  watchAutoDetect: "disable",
  category: ["video"],
  urlPatterns: [/.*/],
  fn: async function () {
    if (location.hostname !== "hd.kinopoisk.ru") return;

    const PAUSE_MS = 20 * 60 * 1000;
    const END_MS = 15000;
    const HOLD_MS = 7000; // плеер перерисовывается: столько ждём, прежде чем убрать статус
    const NOW_KEY = "__vicKpWpNow";
    const SEEN_KEY = "__vicKpWpSeen";
    const HIDE_MS = 5000; // столько ждём, не откроют ли другую вкладку Кинопоиска
    const SENT_KEY = "__vicKpWpSent";
    const PLAYER = '[data-tid="ContentPlayerBody"], [data-tid="PlayerView"], [data-tid="FilmPlayerView"], [class*="PlayerSkin_layout"], [class*="PlayerManager_player"]';
    const EXCLUDE = '[data-tid*="Trailer" i], [data-tid*="Preview" i], [data-tid*="Advert" i], [data-tid="AdPlayer"], [data-tid="PromoPlayer"]';
    const NON_MOVIE = '[data-tid="ChannelPlayerMeta"], [data-tid="SportEventPlayerMeta"], [data-tid="HighlightPlayerMeta"]';
    const now = Date.now();
    const params = new URLSearchParams(location.search);
    const scope = typeof shared === "object" && shared ? shared : window;
    const st = scope.__vicKpWp11 || (scope.__vicKpWp11 = {
      tab: Math.random().toString(36).slice(2) + now.toString(36),
      movie: null, sent: false, lastRun: 0, last: null, until: 0,
    });

    function squash(s) {
      return String(s || "").replace(/\s+/g, " ").trim();
    }

    function validId(id) {
      return typeof id === "string" && /^(?:[0-9a-f]{32}|\d{1,15}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id);
    }

    function cardRef(href) {
      if (!href) return null;
      try {
        const url = new URL(href, location.origin);
        const match = url.pathname.match(/^\/(film|series)\/([^/]+)\/?$/);
        if (url.origin === location.origin && match && validId(match[2])) {
          return { kind: match[1], id: match[2].toLowerCase() };
        }
      } catch {}
      return null;
    }

    function filmUrl(ref) {
      return "https://hd.kinopoisk.ru/" + (ref.kind === "series" ? "series" : "film") + "/" + ref.id;
    }

    function coverUrl(raw) {
      if (typeof raw !== "string" || !/^(?:https:)?\/\//i.test(raw)) return "";
      try {
        const u = new URL(raw, "https://hd.kinopoisk.ru/");
        if (u.protocol !== "https:" || u.username || u.password) return "";
        const clean = u.origin + u.pathname;
        return clean.length <= 300 ? clean : "";
      } catch {
        return "";
      }
    }

    // Год и страна относятся к заголовку страницы. В имени из плеера сохраняем числа и запятые.
    function pageTitle(s) {
      const t = squash(s)
        .replace(/^смотреть\s+(?:онлайн\s+)?(?:(?:фильм|сериал|мультфильм|мультсериал|аниме)\s+)?/i, "")
        .replace(/\s+[-\u2013\u2014|]\s+(?:смотреть|онлайн|кинопоиск).*$/i, "")
        .replace(/\s+смотреть онлайн.*$/i, "")
        .replace(/,\s*(?:19|20)\d{2}(?:,\s*[^()]+)?$/, "")
        .replace(/\s*\((?:(?:фильм|сериал|мультфильм|мультсериал|аниме)(?:,.*)?|(?:19|20)\d{2})\)$/i, "")
        .replace(/^\u00ab(.+)\u00bb$/, "$1").trim();
      return /^(?:кинопоиск|онлайн[- ]кинотеатр кинопоиск|видео открыто в мини|ой!|вы не робот)/i.test(t) ? "" : t;
    }

    function sameName(a, b) {
      const key = s => squash(s).toLowerCase().replace(/ё/g, "е").replace(/[\s\u00ab\u00bb"'\-:.,!?\u2013\u2014]/g, "");
      return !!a && !!b && key(a) === key(b);
    }

    function readPage(doc) {
      const og = key => doc.querySelector('meta[property="og:' + key + '"]')?.content || "";
      const canonical = cardRef(doc.querySelector('link[rel="canonical"]')?.href);
      const ogUrl = cardRef(og("url"));
      const heading = doc.querySelector('h1[data-tid="OverviewTitle"], [data-tid="FilmContent"] h1');
      const overview = heading?.querySelector("img[alt]")?.alt || heading?.textContent || "";
      const full = og("title") || doc.title || "";
      const label = squash(full + " " + overview);
      const year = label.match(/(?:,\s*|\()((?:19|20)\d{2})(?=\D|$)/)?.[1] || "";
      return {
        canonical, ogUrl, year, image: coverUrl(og("image")),
        title: pageTitle(full) || pageTitle(overview),
        series: /(?:мульт)?сериал(?:[,)\s]|$)/i.test(label),
      };
    }

    function matchingPage(page, id) {
      const refs = [page.canonical, page.ogUrl].filter(Boolean);
      return refs.length > 0 && refs.every(r => r.id === id);
    }

    // Текстовые узлы разделяем пробелами, чтобы номера из разных надписей не слипались.
    function parseEpisode(meta) {
      if (!meta) return "";
      const el = meta.querySelector('[class*="extraInfo"]') || meta;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const parts = [];
      while (walker.nextNode()) parts.push(walker.currentNode.nodeValue);
      const text = squash(parts.join(" ") || el.textContent);
      const season = text.match(/(\d{1,3})(?:-?й)?\s*сезон/i) || text.match(/сезон\s*[:№]?\s*(\d{1,3})/i);
      const tail = season ? text.replace(season[0], " ") : text;
      const ep = tail.match(/(\d{1,4})(?:-?[яй])?\s*(?:серия|эпизод)/i) || tail.match(/(?:серия|эпизод)\s*[:№]?\s*(\d{1,4})/i);
      if (!ep) return "";
      return season ? "Сезон " + season[1] + ", серия " + ep[1] : "Серия " + ep[1];
    }

    function findPlayer() {
      let best = null;
      let maxScore = -1;
      for (const v of document.querySelectorAll("video")) {
        if (v.ended || !Number.isFinite(v.duration) || v.duration <= 0 || v.closest(EXCLUDE)) continue;
        const film = v.closest('[data-tid="FilmPlayerView"]');
        // Если плеер не узнали, на странице фильма берём длинное видео: трейлеры короче.
        const known = v.closest('[data-tid="ContentPlayerBody"]') || v.closest(PLAYER);
        const root = known || (v.duration >= 600 && cardRef(location.pathname) ? document.body : null);
        if (!root || root.querySelector(NON_MOVIE)) continue;
        if (!film && v.duration < 180) continue;
        // Уже показанный фильм не теряем, когда панель плеера скрывается.
        if (known && !film && st.movie?.video !== v && !params.has("watch") && !root.querySelector('[data-tid="MoviePlayerControlPanel"], [data-tid="Meta"]')) continue;
        // На паузе плеер может заменить video на новый, ещё не игравший. Это тот же фильм.
        if (v.paused && !v.played?.length && (st.until || !st.movie || (st.movie.video !== v && st.movie.video.isConnected))) continue;
        const r = v.getBoundingClientRect();
        const score = (document.pictureInPictureElement === v ? 32 : 0) +
          (film ? 16 : 0) + (!v.paused ? 8 : 0) + Math.min(r.width * r.height / 1e6, 6);
        if (score > maxScore) {
          maxScore = score;
          best = { video: v, root };
        }
      }
      return best;
    }

    // Раскрытие рекомендации не меняет адрес исходной страницы. Отдельно проверяем,
    // какой фильм запущен. Для сериала playingContentId может обозначать отдельную серию.
    function identify(page, name, episode, v) {
      const route = cardRef(location.pathname) || page.canonical || page.ogUrl;
      const raw = params.get("playingContentId");
      const playingId = validId(raw) ? raw.toLowerCase() : "";
      const a = document.querySelector('[data-tid="SelectionCard"] a[aria-expanded="true"][href*="/film/"]');
      const choice = cardRef(a?.href);
      const selectedName = pageTitle(a?.getAttribute("aria-label"));
      const prev = st.movie;
      const key = (route?.id || "") + ":" + playingId;
      let ref = route;
      if (choice && (choice.id === playingId || (sameName(name, selectedName) && !sameName(name, page.title)))) {
        ref = choice;
      } else if (prev?.video === v && prev.key === key && (!name || sameName(name, prev.title))) {
        ref = prev.ref;
      } else if (playingId && playingId !== route?.id) {
        const series = episode || route?.kind === "series" || (page.series && matchingPage(page, route?.id));
        if (!route || (!series && !sameName(name, page.title))) ref = { kind: "film", id: playingId };
      }
      const thumb = choice && ref?.id === choice.id ? a.closest('[data-tid="SelectionCard"]')?.querySelector("img") : null;
      return { ref, key, playingId, selectedName: choice && ref?.id === choice.id ? selectedName : "", thumb: coverUrl(thumb?.currentSrc || thumb?.src) };
    }

    // Запрашиваем только публичную карточку на том же сайте. Поздний ответ от старого
    // фильма не должен менять данные нового. Неудачный запрос повторяем не чаще раза в минуту.
    function requestPage(m) {
      if (m.remote || m.fetching || now < m.retryAt) return;
      m.fetching = true;
      m.retryAt = now + 60000;
      const options = { mode: "same-origin", referrerPolicy: "no-referrer" };
      if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) options.signal = AbortSignal.timeout(8000);
      fetch(filmUrl(m.ref), options)
        .then(r => r.ok && (!r.url || cardRef(r.url)?.id === m.ref.id) ? r.text() : "")
        .then(html => {
          if (!html || st.movie !== m) return;
          const i = html.search(/<\/head\s*>/i);
          const head = i < 0 ? html : html.slice(0, i + 7);
          const data = readPage(new DOMParser().parseFromString(head, "text/html"));
          if ((data.canonical || data.ogUrl) && !matchingPage(data, m.ref.id)) return;
          if (!data.title || (m.playerName && !sameName(m.playerName, data.title))) return;
          m.remote = data;
          st.refresh();
        })
        .catch(() => {})
        .finally(() => { m.fetching = false; });
    }

    // Обложка IMDb. Каталог Cinemeta ищет и по русским названиям, отдаёт номер IMDb и год.
    // Туда уходит только название. Год обязан совпасть, иначе остаётся обложка Кинопоиска.
    function requestPoster(m) {
      if (!m.title || !m.year) return "";
      const kind = m.series ? "series" : "movie";
      const key = kind + ":" + m.year + ":" + m.title;
      const saved = (st.posters ||= {});
      const p = (saved[key] ||= { url: "", tries: 0, retryAt: 0 });
      if (p.url || p.tries >= 3 || now < p.retryAt) return p.url;
      p.tries++;
      p.retryAt = now + 30000;
      const options = { credentials: "omit", referrerPolicy: "no-referrer" };
      if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) options.signal = AbortSignal.timeout(8000);
      fetch("https://v3-cinemeta.strem.io/catalog/" + kind + "/top/search=" + encodeURIComponent(m.title) + ".json", options)
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (!data) return;
          p.tries = 3;
          const list = (data.metas || []).slice(0, 5)
            .map(x => ({ id: String(x?.id || ""), poster: x?.poster, gap: Math.abs(parseInt(x?.releaseInfo, 10) - m.year) }))
            .filter(x => /^tt\d+$/.test(x.id) && x.poster);
          const hit = list.find(x => x.gap === 0) || (list[0]?.gap === 1 ? list[0] : null);
          if (!hit) return;
          p.url = "https://images.metahub.space/poster/medium/" + hit.id + "/img";
          if (st.movie === m) st.refresh();
        })
        .catch(() => {});
      return p.url;
    }

    function getMetadata(m, page, playerName, episode, ctx) {
      if (playerName) m.playerName = playerName;
      if (episode) m.episode = episode;
      const isCurrent = matchingPage(page, m.ref.id) && (!m.playerName || !page.title || sameName(m.playerName, page.title));
      if (!isCurrent) requestPage(m);
      const data = isCurrent ? page : m.remote;
      if (data?.series || episode || m.ref.kind === "series") m.series = true;
      if (data?.year) m.year = data.year;
      m.title = m.playerName || data?.title || ctx.selectedName || m.title;
      const session = navigator.mediaSession?.metadata;
      const art = sameName(session?.title, m.title) ? coverUrl(session.artwork?.[0]?.src) : "";
      m.image = requestPoster(m) || data?.image || art || ctx.thumb || coverUrl(m.video.poster) || m.image;
      m.info = m.episode || (m.series ? "Сериал" : "Фильм") + (m.year ? ", " + m.year : "");
    }

    // Конец видео отличается от паузы. Даже если старый video уже удалён из DOM,
    // даём следующей серии 15 секунд на загрузку, не показывая надпись "На паузе".
    function finish() {
      if (st.until || !st.last || !st.movie) return;
      st.until = Date.now() + END_MS;
      st.endTimer = setTimeout(st.refresh, END_MS);
    }

    function cancelFinish() {
      if (st.until) clearTimeout(st.endTimer);
      st.until = 0;
    }

    // Плеер на миг не распознан (так бывает при паузе): держим последний фильм.
    // Пока его video остаётся на странице, это обычная пауза, иначе ждём HOLD_MS.
    function holdLast() {
      const m = st.movie;
      if (!m || !st.last || st.until || m.video.ended || !(m.video.duration > 0 || !m.video.isConnected)) return null;
      const playing = m.video.isConnected && !m.video.paused;
      if (!m.lostAt) {
        m.lostAt = now;
        setTimeout(st.refresh, HOLD_MS + 50);
      }
      if (now - m.lostAt >= HOLD_MS && (playing || !m.video.isConnected)) return null;
      m.pausedAt = playing ? null : m.pausedAt || now;
      if (m.pausedAt && now - m.pausedAt >= PAUSE_MS) return null;
      m.playing = playing;
      st.last = {
        ...st.last, playing, justStarted: false, pausedAt: m.pausedAt, ts: now,
        time: m.video.isConnected ? m.video.currentTime : st.last.time,
      };
      return st.last;
    }

    function readMovie() {
      if (st.movie?.video.ended) finish();
      const player = findPlayer();
      if (!player) {
        const held = holdLast();
        if (held) return held;
        if (st.until && now < st.until && st.last) {
          return { ...st.last, playing: false, justStarted: false, until: st.until, pausedAt: null, ts: now };
        }
        cancelFinish();
        st.movie = null;
        st.last = null;
        return null;
      }

      const { video, root } = player;
      const meta = root.querySelector('[data-tid="Meta"]');
      const name = squash(meta?.querySelector('[data-tid="Image"] img[alt], img[alt]')?.alt);
      const episode = parseEpisode(meta);
      const page = readPage(document);
      const ctx = identify(page, name, episode, video);
      const ref = ctx.ref;
      if (!ref) return holdLast();
      const time = Number.isFinite(video.currentTime) ? Math.max(0, video.currentTime) : 0;
      const fresh = st.movie?.ref.id !== ref.id || st.movie.video !== video || !!st.until;
      const differentContent = st.movie?.playingId !== ctx.playingId;
      if (fresh) {
        const prev = st.movie?.ref.id === ref.id ? st.movie : null;
        cancelFinish();
        st.last = null;
        st.movie = {
          ref, video, title: prev?.title || "", playerName: prev?.playerName || "",
          image: prev?.image || "", year: prev?.year || "", series: !!prev?.series,
          remote: prev?.remote, episode: "",
          time, moved: now, playing: false, pausedAt: prev?.pausedAt || null, retryAt: 0,
        };
      }
      const m = st.movie;
      m.lostAt = 0;
      const changed = differentContent || Math.abs(m.duration - video.duration) > 2 ||
        (m.src && video.currentSrc && m.src !== video.currentSrc);
      if (changed) m.episode = "";
      m.duration = video.duration;
      m.src = video.currentSrc;
      m.key = ctx.key;
      m.playingId = ctx.playingId;
      if (Math.abs(m.time - time) > 0.1 || video.seeking || (m.nativePaused && !video.paused)) {
        m.time = time;
        m.moved = now;
      }
      m.nativePaused = video.paused;
      const playing = !video.paused && (video.seeking || now - m.moved < 8000);
      if (playing) m.pausedAt = null;
      else if (m.pausedAt === null) m.pausedAt = now;
      if (!playing && now - m.pausedAt >= PAUSE_MS) {
        st.last = null;
        return null;
      }
      getMetadata(m, page, name, episode, ctx);
      if (!m.title) return null;
      const justStarted = playing && !m.playing;
      m.playing = playing;
      st.last = {
        id: ref.id, kind: ref.kind, title: m.title, image: m.image, info: m.info, playing, justStarted,
        pausedAt: m.pausedAt, until: 0, time, duration: video.duration, rate: video.playbackRate || 1,
        tab: st.tab, ts: now,
      };
      return st.last;
    }

    // Web Presence закрепляет статус за одной вкладкой. Все вкладки, которые уже
    // показывали статус, передают один и тот же последний запущенный фильм.
    function readCurrent() {
      try {
        const x = JSON.parse(localStorage.getItem(NOW_KEY));
        if (!x || !validId(x.id) || !["film", "series"].includes(x.kind)) return null;
        if (typeof x.tab !== "string" || !x.tab || typeof x.playing !== "boolean") return null;
        if (typeof x.title !== "string" || !x.title || typeof x.info !== "string") return null;
        if (![x.time, x.duration, x.rate, x.ts, x.until].every(Number.isFinite) || x.ts > now) return null;
        if (x.duration <= 0 || x.time < 0 || x.rate <= 0 || x.rate > 16) return null;
        if (now - x.ts > (x.playing ? 20000 : 180000)) return null;
        if (x.until) {
          if (x.playing || x.until <= now || x.until > now + END_MS) return null;
        } else if (!x.playing && (!Number.isFinite(x.pausedAt) || x.pausedAt > now || now - x.pausedAt >= PAUSE_MS)) {
          return null;
        }
        return x;
      } catch {
        return null;
      }
    }

    // Видит ли пользователь Кинопоиск. Вкладка на виду отмечается при каждом запуске скрипта.
    function siteSeen() {
      let seen = null;
      try { seen = JSON.parse(localStorage.getItem(SEEN_KEY)); } catch {}
      if (!document.hidden) {
        st.hiddenAt = 0;
        try { localStorage.setItem(SEEN_KEY, JSON.stringify({ tab: st.tab, ts: now })); } catch {}
        return true;
      }
      if (seen?.tab === st.tab) {
        try { localStorage.removeItem(SEEN_KEY); } catch {}
        seen = null;
      }
      if (!st.hiddenAt) {
        st.hiddenAt = now;
        setTimeout(st.refresh, HIDE_MS + 50);
      }
      return now - st.hiddenAt < HIDE_MS || now - (seen?.ts || 0) < 15000;
    }

    function release() {
      try {
        if (JSON.parse(localStorage.getItem(NOW_KEY))?.tab === st.tab) localStorage.removeItem(NOW_KEY);
      } catch {}
    }

    function setSent(value) {
      if (st.sent === value) return;
      st.sent = value;
      try {
        if (value) sessionStorage.setItem(SENT_KEY, "1");
        else sessionStorage.removeItem(SENT_KEY);
      } catch {}
    }

    if (!st.bound) {
      st.bound = true;
      try { st.sent = sessionStorage.getItem(SENT_KEY) === "1"; } catch {}
      st.refresh = () => {
        if (typeof __rpcPaused !== "undefined" && __rpcPaused) return;
        if (typeof __hostMatch !== "undefined" && !__hostMatch) return;
        if (!st.hidden && typeof updateTrackData === "function") updateTrackData();
      };
      const onVideo = (e) => {
        if (e.target?.tagName !== "VIDEO" || !e.target.closest(PLAYER)) return;
        if (e.type === "ended" && st.movie?.video === e.target) finish();
        if (e.type !== "timeupdate" || Date.now() - st.lastRun >= 3000) st.refresh();
      };
      for (const type of ["playing", "pause", "ended", "seeked", "ratechange", "timeupdate"]) {
        document.addEventListener(type, onVideo, true);
      }
      window.addEventListener("storage", (e) => {
        if (e.key === NOW_KEY && st.sent) st.refresh();
      });
      document.addEventListener("visibilitychange", () => st.refresh());
      window.addEventListener("pagehide", () => { st.hidden = true; release(); });
      window.addEventListener("pageshow", () => { st.hidden = false; st.refresh(); });
    }
    if (st.hidden) return;
    st.lastRun = now;
    const own = readMovie();
    const current = readCurrent();
    const other = current && current.tab !== st.tab;
    let show = null;
    if (own && (own.justStarted || !other || (own.playing && !current.playing))) {
      show = own;
      try { localStorage.setItem(NOW_KEY, JSON.stringify(own)); } catch {}
    } else {
      if (!own && !other) release();
      if (other && (st.sent || own?.playing)) show = current;
    }
    // Пауза держит статус, пока на виду хоть одна вкладка Кинопоиска. Иначе Web Presence
    // не покажет видео с другого сайта.
    const seen = siteSeen();
    if (show && !show.playing && !show.until && !seen) show = null;
    if (!show) {
      if (st.sent) {
        setSent(false);
        clearActivity();
      }
      return;
    }

    setSent(true);
    // Web Presence читает эти переменные после выполнения скрипта.
    // При isPlaying=false расширение немедленно удаляет статус.
    const isPlaying = true;
    const source = "Кинопоиск";
    const title = show.title;
    const artist = show.playing || show.until ? show.info : "На паузе";
    const image = coverUrl(show.image);
    const link = filmUrl(show);
    const buttons = [];
    const position = show.time + (now - show.ts) * show.rate / 1000;
    const timePassed = show.playing ? Math.floor(Math.min(show.duration, position)) : null;
    const duration = show.playing ? Math.floor(show.duration) : null;
  },
});
