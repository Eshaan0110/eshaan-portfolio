/* ═══════════════════════════════════════════════════════════
   Downtime — lightweight controller for the pre-rendered
   coloured-ASCII lakeside video.

   The scene is a seamless-looping video (video/downtime.webm, mp4
   fallback) generated offline by tools/make_downtime_video.py. There
   is NO real-time rendering here — the browser only decodes + plays,
   so the page stays smooth. This file just wires the controls:
     • pause   → play/pause the video
     • photo   → cross-fade to the source photograph
     • drag    → move the floating music player (remembers position)
     • chrome  → tick the status line (timer + swing readout)
   Respects prefers-reduced-motion (holds on the poster frame).
   ═══════════════════════════════════════════════════════════ */

(function () {
    const video = document.getElementById('scene-video');
    const photo = document.getElementById('scene-photo');
    const prefersReduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ---------- reduced motion: hold on the poster ---------- */
    if (video && prefersReduce) {
        video.removeAttribute('autoplay');
        video.addEventListener('loadeddata', function () { try { video.pause(); } catch (e) {} });
    }

    /* ---------- controls ---------- */
    const pauseBtn = document.getElementById('dt-pause');
    const photoBtn = document.getElementById('dt-photo');
    let showingPhoto = false;

    if (pauseBtn && video) {
        pauseBtn.addEventListener('click', function () {
            if (video.paused) { video.play().catch(function () {}); pauseBtn.textContent = 'pause'; pauseBtn.setAttribute('aria-pressed', 'false'); }
            else { video.pause(); pauseBtn.textContent = 'play'; pauseBtn.setAttribute('aria-pressed', 'true'); }
        });
    }
    if (photoBtn && photo) {
        photoBtn.addEventListener('click', function () {
            showingPhoto = !showingPhoto;
            photo.classList.toggle('show', showingPhoto);
            photoBtn.textContent = showingPhoto ? 'ascii' : 'photo';
            photoBtn.setAttribute('aria-pressed', String(showingPhoto));
        });
    }

    /* ---------- status line: timer + swing readout ---------- */
    const timerEl = document.getElementById('scene-timer');
    const swingEl = document.getElementById('scene-swing');
    function tick() {
        const t = video && !isNaN(video.currentTime) ? video.currentTime : (Date.now() / 1000) % 1200;
        if (timerEl) {
            const s = Math.floor(t);
            timerEl.textContent = String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
        }
        if (swingEl) {
            const a = Math.sin(t * 0.7) * 1.3;
            swingEl.textContent = 'swing ' + (a >= 0 ? '+' : '') + a.toFixed(1) + '°';
        }
    }
    setInterval(tick, 500); tick();

    /* ---------- draggable floating player ---------- */
    (function dragPlayer() {
        const el = document.getElementById('dt-player');
        const handle = document.getElementById('dt-player-handle');
        if (!el || !handle) return;
        function clampInto(x, y) {
            const w = el.offsetWidth, h = el.offsetHeight;
            return { x: Math.max(6, Math.min(window.innerWidth - w - 6, x)), y: Math.max(70, Math.min(window.innerHeight - h - 6, y)) };
        }
        function place(x, y) { el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto'; }
        try { const s = JSON.parse(localStorage.getItem('dt-player-pos') || 'null'); if (s && window.innerWidth > 560) { const p = clampInto(s.x, s.y); place(p.x, p.y); } } catch (e) {}
        let drag = false, sx = 0, sy = 0, ox = 0, oy = 0;
        handle.addEventListener('pointerdown', function (e) {
            drag = true; el.classList.add('dragging');
            const r = el.getBoundingClientRect(); place(r.left, r.top);
            sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            e.preventDefault();
        });
        handle.addEventListener('pointermove', function (e) {
            if (!drag) return;
            const p = clampInto(ox + (e.clientX - sx), oy + (e.clientY - sy)); place(p.x, p.y);
        });
        function end(e) {
            if (!drag) return; drag = false; el.classList.remove('dragging');
            try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
            try { localStorage.setItem('dt-player-pos', JSON.stringify({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) })); } catch (_) {}
        }
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    })();

    /* ---------- music player (fixed playlist via hidden YouTube) ---------- */
    (function musicPlayer() {
        // Fixed set. To change: edit title/artist (t/a), YouTube id (v),
        // cover-art URL (c). Nothing copyrighted is hosted — audio streams
        // from YouTube; covers are hotlinked from Apple's CDN.
        const TRACKS = [
            { t: 'K.',               a: 'Cigarettes After Sex', v: 'L4sbDxR22z4', c: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/b3/5e/0f/b35e0fbe-2370-fc48-0f0c-977525e93bf2/720841214601_Cover.jpg/300x300bb.jpg' },
            { t: 'Apocalypse',       a: 'Cigarettes After Sex', v: 'sElE_BfQ67s', c: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/b3/5e/0f/b35e0fbe-2370-fc48-0f0c-977525e93bf2/720841214601_Cover.jpg/300x300bb.jpg' },
            { t: 'The Night We Met', a: 'Lord Huron',           v: 'KtlgYxa6BMU', c: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/55/41/4a/55414a18-861a-79d1-e575-5bf8cf205dbe/886445056839_Cover.jpg/300x300bb.jpg' },
            { t: 'Sanctuary',        a: 'Joji',                 v: 'YWN81V7ojOE', c: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/91/7c/2b/917c2ba3-c97c-2807-2c18-b7794ebe5310/190296846489.jpg/300x300bb.jpg' },
            { t: 'Nervous',          a: 'The Neighbourhood',    v: 'XTDH7gSqwiQ', c: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/fc/d0/89/fcd0899c-2236-a726-9ce2-ebb110e2204d/886447414545.jpg/300x300bb.jpg' }
        ];

        const cover = document.getElementById('dt-cover');
        const trackEl = document.getElementById('dt-track');
        const artistEl = document.getElementById('dt-artist');
        const playBtn = document.getElementById('dt-play');
        const prevBtn = document.getElementById('dt-prev');
        const nextBtn = document.getElementById('dt-next');
        const bar = document.getElementById('dt-bar');
        const fill = document.getElementById('dt-bar-fill');
        const curEl = document.getElementById('dt-cur');
        const durEl = document.getElementById('dt-dur');
        const host = document.getElementById('yt-host');
        if (!playBtn || !host) return;

        let player = null, idx = 0, ready = false, poll = null, errs = 0;

        const PLAY = '▶', PAUSE = '❚❚';
        function fmt(s) { s = Math.max(0, s | 0); return (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); }
        function icon(playing) { playBtn.textContent = playing ? PAUSE : PLAY; playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play'); }

        function setMeta(i) {
            const t = TRACKS[i];
            trackEl.textContent = t.t; artistEl.textContent = t.a;
            cover.src = t.c;
            cover.onerror = function () { cover.onerror = null; cover.src = 'https://i.ytimg.com/vi/' + t.v + '/hqdefault.jpg'; };
        }
        function go(i, play) {
            idx = (i % TRACKS.length + TRACKS.length) % TRACKS.length;
            setMeta(idx);
            fill.style.width = '0%'; curEl.textContent = '0:00'; durEl.textContent = '0:00';
            if (ready && player) { if (play) { unmute(); player.loadVideoById(TRACKS[idx].v); } else { player.cueVideoById(TRACKS[idx].v); } }
        }
        function unmute() {
            try { player.unMute(); player.setVolume(100); } catch (e) {}
        }
        function toggle() {
            if (!ready || !player) return;
            if (player.getPlayerState() === 1) { player.pauseVideo(); }
            else { unmute(); player.playVideo(); }
        }
        function progress() {
            if (!ready || !player || !player.getDuration) return;
            const d = player.getDuration(), c = player.getCurrentTime();
            if (d) { fill.style.width = (c / d * 100) + '%'; curEl.textContent = fmt(c); durEl.textContent = fmt(d); }
        }

        playBtn.addEventListener('click', toggle);
        prevBtn.addEventListener('click', function () { go(idx - 1, true); });
        nextBtn.addEventListener('click', function () { go(idx + 1, true); });
        bar.addEventListener('click', function (e) {
            if (!ready || !player) return;
            const r = bar.getBoundingClientRect(), p = (e.clientX - r.left) / r.width, d = player.getDuration();
            if (d) player.seekTo(d * p, true);
        });

        setMeta(0);

        window.onYouTubeIframeAPIReady = function () {
            player = new YT.Player('yt-host', {
                height: '120', width: '200', videoId: TRACKS[0].v,
                playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, fs: 0, iv_load_policy: 3 },
                events: {
                    onReady: function () { ready = true; },
                    onStateChange: function (e) {
                        if (e.data === YT.PlayerState.PLAYING) {
                            errs = 0;
                            if (!poll) poll = setInterval(progress, 500);
                        }
                        if (e.data === YT.PlayerState.ENDED) go(idx + 1, true);
                        icon(e.data === YT.PlayerState.PLAYING);
                    },
                    onError: function () { if (errs++ < TRACKS.length) go(idx + 1, true); }
                }
            });
        };
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
    })();
})();
