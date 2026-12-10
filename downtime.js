/* ═══════════════════════════════════════════════════════════
   Downtime — living colour-ASCII lakeside.
   Samples the source image in the browser and re-renders it as
   dense coloured monospace characters on a Canvas: contrast-
   normalised, saturation-boosted, bright ink on a dark ground so
   the scene stays recognisable. Whole image is always shown
   (contain-fit). Real-time, same-origin, no Python.
   ═══════════════════════════════════════════════════════════ */

(function () {
    const canvas = document.getElementById('scene');
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });

    const prefersReduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const IMG_SRC = 'image/lakeside.webp';
    const BG = '#070809';
    // Density ramp, darkest → brightest. Index 0 (space) = true black gap.
    const RAMP = " .'`^:;-~=+iltcoxksX#%@&";
    const RLEN = RAMP.length - 1;
    const SAT = 1.3;          // colour saturation boost
    const GAMMA = 0.9;        // <1 lifts midtones (brighter)

    let CELLW = 5, CELLH = 7, FS = 7;
    let W = 0, H = 0, cols = 0, rows = 0, dpr = 1;

    let bR, bG, bB, bL, bChar, bStr, zone;
    const Z_STATIC = 0, Z_WATER = 1, Z_FOLIAGE = 2, Z_BG = 3;

    let img = null, ready = false, paused = false, showPhoto = false, tainted = false;

    const off = document.createElement('canvas');
    const octx = off.getContext('2d', { willReadFrequently: true });
    let mouse = { c: -1, r: -1, power: 0 };
    let region = { dx: 0, dy: 0, dw: 0, dh: 0 }; // contain rect, in cells

    /* ---------- sizing (small cells = detailed) ---------- */
    function chooseCell() {
        const w = window.innerWidth;
        if (w < 560)       { CELLW = 5; CELLH = 7; }
        else if (w < 1000) { CELLW = 5; CELLH = 7; }
        else               { CELLW = 5; CELLH = 7; }
        const MAXCELLS = w < 760 ? 20000 : 46000;
        let est = Math.ceil(window.innerWidth / CELLW) * Math.ceil(window.innerHeight / CELLH);
        while (est > MAXCELLS) {
            CELLW++; CELLH = Math.round(CELLW * 1.4);
            est = Math.ceil(window.innerWidth / CELLW) * Math.ceil(window.innerHeight / CELLH);
        }
        FS = CELLH + 1; // slightly overscan so glyphs fill the cell
    }

    function resize() {
        chooseCell();
        W = window.innerWidth; H = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cols = Math.max(1, Math.floor(W / CELLW));
        rows = Math.max(1, Math.floor(H / CELLH));
        ctx.font = FS + "px 'Space Mono', ui-monospace, monospace";
        ctx.textBaseline = 'top';
        if (ready) sample();
    }

    /* ---------- sample image → cell grid (contain-fit) ---------- */
    function sample() {
        off.width = cols; off.height = rows;
        // contain: fit the whole image inside cols×rows, correcting for the
        // tall character cell so the picture is never stretched.
        const imgA = img.width / img.height;
        let dw = cols, dh = Math.round(dw / imgA * (CELLW / CELLH));
        if (dh > rows) { dh = rows; dw = Math.round(dh * imgA * (CELLH / CELLW)); }
        const dx = Math.floor((cols - dw) / 2), dy = Math.floor((rows - dh) / 2);
        region = { dx: dx, dy: dy, dw: dw, dh: dh };

        octx.clearRect(0, 0, cols, rows);
        octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = 'high';
        octx.drawImage(img, 0, 0, img.width, img.height, dx, dy, dw, dh);
        let data;
        try {
            // Blocked on file:// (tainted canvas). Fall back to showing the photo.
            data = octx.getImageData(0, 0, cols, rows).data;
            tainted = false;
        } catch (e) { tainted = true; return; }

        const n = cols * rows;
        bR = new Uint8ClampedArray(n); bG = new Uint8ClampedArray(n); bB = new Uint8ClampedArray(n);
        bL = new Uint8ClampedArray(n); bChar = new Uint8Array(n); zone = new Uint8Array(n);
        bStr = new Array(n);

        // pass 1: raw luminance + histogram (only real image cells)
        const rawL = new Float32Array(n);
        const hist = new Uint32Array(256); let count = 0;
        for (let i = 0; i < n; i++) {
            const p = i * 4;
            if (data[p + 3] < 8) { zone[i] = Z_BG; rawL[i] = -1; continue; }
            const L = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
            rawL[i] = L; hist[L | 0]++; count++;
        }
        // contrast stretch between the 1.5th and 98.5th percentiles
        let lo = 0, hi = 255, acc = 0;
        const loN = count * 0.015, hiN = count * 0.985;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= loN) { lo = v; break; } }
        acc = 0;
        for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= count - hiN) { hi = v; break; } }
        if (hi - lo < 24) { lo = 0; hi = 255; }
        const span = hi - lo;

        // pass 2: normalise, boost, classify
        for (let r = 0; r < rows; r++) {
            const ny = region.dh ? (r - region.dy) / region.dh : 0;
            for (let c = 0; c < cols; c++) {
                const i = r * cols + c;
                if (zone[i] === Z_BG) continue;
                const p = i * 4;
                let R = data[p], G = data[p + 1], B = data[p + 2];
                const Lr = rawL[i];
                let k = (Lr - lo) / span; if (k < 0) k = 0; else if (k > 1) k = 1;
                k = Math.pow(k, GAMMA);
                const targetL = k * 255;
                const scale = Lr > 1 ? targetL / Lr : 0;
                R *= scale; G *= scale; B *= scale;
                // saturation around the new luminance
                const L2 = R * 0.299 + G * 0.587 + B * 0.114;
                R = L2 + (R - L2) * SAT; G = L2 + (G - L2) * SAT; B = L2 + (B - L2) * SAT;
                if (R < 0) R = 0; else if (R > 255) R = 255;
                if (G < 0) G = 0; else if (G > 255) G = 255;
                if (B < 0) B = 0; else if (B > 255) B = 255;
                const Lf = (R * 0.299 + G * 0.587 + B * 0.114) | 0;
                bR[i] = R; bG[i] = G; bB[i] = B; bL[i] = Lf;
                bChar[i] = charIdx(Lf);
                bStr[i] = 'rgb(' + (R|0) + ',' + (G|0) + ',' + (B|0) + ')';

                if (B > R + 4 && B + 6 > G && Lf > 30 && ny > 0.34 && ny < 0.84) zone[i] = Z_WATER;
                else if (G > R + 6 && G >= B && ny < 0.5) zone[i] = Z_FOLIAGE;
                else zone[i] = Z_STATIC;
            }
        }
    }

    function charIdx(L) {
        let idx = (L / 255 * RLEN + 0.5) | 0;
        if (idx < 0) idx = 0; else if (idx > RLEN) idx = RLEN;
        return idx;
    }
    function idxAt(c, r) {
        if (c < 0) c = 0; else if (c >= cols) c = cols - 1;
        if (r < 0) r = 0; else if (r >= rows) r = rows - 1;
        return r * cols + c;
    }

    function draw(t) {
        if (tainted) { drawPhoto(); tickChrome(t); return; }  // file:// fallback
        if (showPhoto) { drawPhoto(); return; }
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, W, H);
        if (mouse.power > 0) mouse.power *= 0.94;

        for (let r = 0; r < rows; r++) {
            const yPx = r * CELLH;
            for (let c = 0; c < cols; c++) {
                const i = r * cols + c;
                const z = zone[i];
                if (z === Z_BG) continue;
                let chr, str;

                if (z === Z_STATIC) {
                    const ci = bChar[i];
                    if (ci === 0) continue;
                    chr = RAMP[ci]; str = bStr[i];
                } else if (z === Z_WATER) {
                    let shift = Math.sin(r * 0.5 + t * 2.0) * 1.5 + Math.sin(c * 0.13 - t * 1.4) * 1.0;
                    if (mouse.power > 0.02) {
                        const dc = c - mouse.c, dr = r - mouse.r, d = Math.sqrt(dc * dc + dr * dr);
                        shift += Math.sin(d * 0.6 - t * 6) * mouse.power * 3 / (1 + d * 0.15);
                    }
                    const s = idxAt(c + Math.round(shift), r);
                    if (zone[s] === Z_BG) continue;
                    const glint = Math.max(0, Math.sin(c * 0.22 - r * 0.2 + t * 2.3));
                    const mul = 1 + 0.12 * Math.sin(t * 1.2 + r * 0.5 + c * 0.2) + 0.55 * Math.pow(glint, 6);
                    let R = bR[s] * mul, G = bG[s] * mul, B = bB[s] * mul;
                    if (R > 255) R = 255; if (G > 255) G = 255; if (B > 255) B = 255;
                    const L = R * 0.299 + G * 0.587 + B * 0.114;
                    const ci = charIdx(L); if (ci === 0) continue;
                    chr = RAMP[ci]; str = 'rgb(' + (R|0) + ',' + (G|0) + ',' + (B|0) + ')';
                } else { // FOLIAGE
                    const sway = Math.sin(t * 0.8 + r * 0.3 + c * 0.05) * 1.2;
                    const s = idxAt(c + Math.round(sway), r);
                    if (zone[s] === Z_BG) continue;
                    const ci = bChar[s]; if (ci === 0) continue;
                    const mul = 1 + 0.07 * Math.sin(t * 1.5 + c * 0.4);
                    let R = bR[s] * mul, G = bG[s] * mul, B = bB[s] * mul;
                    if (R > 255) R = 255; if (G > 255) G = 255; if (B > 255) B = 255;
                    chr = RAMP[ci]; str = 'rgb(' + (R|0) + ',' + (G|0) + ',' + (B|0) + ')';
                }
                ctx.fillStyle = str;
                ctx.fillText(chr, c * CELLW, yPx);
            }
        }
        tickChrome(t);
    }

    function drawPhoto() {
        ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
        const imgA = img.width / img.height, viewA = W / H;
        let dw = W, dh = W / imgA;
        if (dh > H) { dh = H; dw = H * imgA; }
        ctx.drawImage(img, 0, 0, img.width, img.height, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }

    const timerEl = document.getElementById('scene-timer');
    const swingEl = document.getElementById('scene-swing');
    function tickChrome(t) {
        if (timerEl) {
            const s = Math.floor(t);
            timerEl.textContent = String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
        }
        if (swingEl) {
            const a = Math.sin(t * 0.7) * 1.3;
            swingEl.textContent = 'swing ' + (a >= 0 ? '+' : '') + a.toFixed(1) + '°';
        }
    }

    let start = null, last = 0;
    const FRAME_MS = 1000 / 30;
    function loop(now) {
        requestAnimationFrame(loop);
        if (paused || document.hidden) return;
        if (start === null) start = now;
        if (now - last < FRAME_MS) return;
        last = now;
        draw((now - start) / 1000);
    }

    function wireControls() {
        const pauseBtn = document.getElementById('dt-pause');
        const photoBtn = document.getElementById('dt-photo');
        if (pauseBtn) pauseBtn.addEventListener('click', function () {
            paused = !paused;
            pauseBtn.textContent = paused ? 'play' : 'pause';
            pauseBtn.setAttribute('aria-pressed', String(paused));
        });
        if (photoBtn) photoBtn.addEventListener('click', function () {
            showPhoto = !showPhoto;
            photoBtn.textContent = showPhoto ? 'ascii' : 'photo';
            photoBtn.setAttribute('aria-pressed', String(showPhoto));
            if (prefersReduce || paused) { if (showPhoto) drawPhoto(); else draw((last - start) / 1000 || 0); }
        });
        canvas.addEventListener('pointermove', function (e) {
            mouse.c = (e.clientX / CELLW) | 0; mouse.r = (e.clientY / CELLH) | 0; mouse.power = 1;
        }, { passive: true });
    }

    /* ---------- draggable music widget ---------- */
    function dragPlayer() {
        const el = document.getElementById('dt-player');
        const handle = document.getElementById('dt-player-handle');
        if (!el || !handle) return;

        function clampInto(x, y) {
            const w = el.offsetWidth, h = el.offsetHeight;
            x = Math.max(6, Math.min(window.innerWidth - w - 6, x));
            y = Math.max(70, Math.min(window.innerHeight - h - 6, y));
            return { x: x, y: y };
        }
        function place(x, y) {
            el.style.left = x + 'px'; el.style.top = y + 'px';
            el.style.right = 'auto'; el.style.bottom = 'auto';
        }
        // restore saved position
        try {
            const saved = JSON.parse(localStorage.getItem('dt-player-pos') || 'null');
            if (saved && window.innerWidth > 560) { const p = clampInto(saved.x, saved.y); place(p.x, p.y); }
        } catch (e) {}

        let drag = false, sx = 0, sy = 0, ox = 0, oy = 0;
        handle.addEventListener('pointerdown', function (e) {
            drag = true; el.classList.add('dragging');
            const r = el.getBoundingClientRect();
            place(r.left, r.top);
            sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            e.preventDefault();
        });
        handle.addEventListener('pointermove', function (e) {
            if (!drag) return;
            const p = clampInto(ox + (e.clientX - sx), oy + (e.clientY - sy));
            place(p.x, p.y);
        });
        function end(e) {
            if (!drag) return;
            drag = false; el.classList.remove('dragging');
            try { handle.releasePointerCapture(e.pointerId); } catch (_) {}
            try { localStorage.setItem('dt-player-pos', JSON.stringify({ x: parseInt(el.style.left, 10), y: parseInt(el.style.top, 10) })); } catch (_) {}
        }
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    }

    img = new Image();
    img.onload = function () {
        ready = true;
        wireControls(); dragPlayer();      // wire these FIRST so a sampling
        resize();                          // failure can never disable dragging
        if (prefersReduce) draw(0);
        else requestAnimationFrame(loop);
    };
    img.onerror = function () { canvas.style.display = 'none'; };
    img.src = IMG_SRC;

    let rt;
    window.addEventListener('resize', function () {
        clearTimeout(rt);
        rt = setTimeout(function () { if (ready) { resize(); if (prefersReduce || paused) draw((last - start) / 1000 || 0); } }, 160);
    });
})();
