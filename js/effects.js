// Тема, счётчик, 3D-эффекты и лестница Пенроуза
(function () {
    "use strict";
    var root = document.documentElement;
    var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // тема: выбор запоминается в браузере посетителя
    var toggle = document.querySelector('.theme-toggle');
    function setTheme(dark) {
        if (dark) root.setAttribute('data-theme', 'dark');
        else root.removeAttribute('data-theme');
        toggle.setAttribute('aria-pressed', dark);
    }
    setTheme(root.getAttribute('data-theme') === 'dark');
    toggle.addEventListener('click', function () {
        var dark = !root.hasAttribute('data-theme');
        setTheme(dark);
        try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch (e) {}
    });

    // карточки со словами
    Array.prototype.forEach.call(document.querySelectorAll('.flip'), function (card) {
        var faces = card.querySelectorAll('.flip-front, .flip-back');
        function show(open) {
            card.setAttribute('aria-pressed', open);
            faces[0].setAttribute('aria-hidden', open);
            faces[1].setAttribute('aria-hidden', !open);
        }
        show(false);
        card.addEventListener('click', function () { show(card.getAttribute('aria-pressed') !== 'true'); });
    });

    // лестница Пенроуза: замыкается за счёт точки зрения
    (function () {
        var svg = document.getElementById('penrose');
        var NS = 'http://www.w3.org/2000/svg';
        var sides = [[1, 0, 5], [0, 1, 5], [-1, 0, 3], [0, -1, 3]];
        var cells = [], x = 0, y = 0;
        sides.forEach(function (s) {
            for (var i = 0; i < s[2]; i++) { cells.push([x, y]); x += s[0]; y += s[1]; }
        });
        var rise = 2 / cells.length, depth = 1.1;
        function point(px, py, pz) { return [(px - py) * 0.866, (px + py) * 0.5 - pz]; }
        var seen = [];
        function face(name, pts) {
            var el = document.createElementNS(NS, 'polygon');
            el.setAttribute('class', name);
            var flat = pts.map(function (p) { return point(p[0], p[1], p[2]); });
            seen = seen.concat(flat);
            el.setAttribute('points', flat.join(' '));
            svg.appendChild(el);
        }
        function box(c, i) {
            var a = c[0], b = c[1], z = i * rise, low = z - depth;
            face('left', [[a, b + 1, z], [a + 1, b + 1, z], [a + 1, b + 1, low], [a, b + 1, low]]);
            face('right', [[a + 1, b, z], [a + 1, b + 1, z], [a + 1, b + 1, low], [a + 1, b, low]]);
            face('top', [[a, b, z], [a + 1, b, z], [a + 1, b + 1, z], [a, b + 1, z]]);
        }
        // порядок рисования: от дальних ступеней к ближним
        cells.map(function (c, i) { return i; })
            .sort(function (i, j) { return (cells[i][0] + cells[i][1]) - (cells[j][0] + cells[j][1]); })
            .forEach(function (i) { box(cells[i], i); });

        var path = cells.map(function (c, i) { return point(c[0] + 0.5, c[1] + 0.5, i * rise + 0.28); });
        var ball = document.createElementNS(NS, 'circle');
        ball.setAttribute('r', '0.27');
        svg.appendChild(ball);
        // кадр по размеру фигуры, с запасом на прыжки шарика
        var xs = seen.map(function (p) { return p[0]; }), ys = seen.map(function (p) { return p[1]; });
        var left = Math.min.apply(null, xs) - 0.3, top = Math.min.apply(null, ys) - 0.9;
        svg.setAttribute('viewBox', [left, top, Math.max.apply(null, xs) + 0.3 - left, Math.max.apply(null, ys) + 0.3 - top].join(' '));
        function place(t) {
            var i = Math.floor(t) % path.length, f = t - Math.floor(t);
            var p = path[i], q = path[(i + 1) % path.length];
            ball.setAttribute('cx', p[0] + (q[0] - p[0]) * f);
            ball.setAttribute('cy', p[1] + (q[1] - p[1]) * f - Math.sin(f * Math.PI) * 0.45);
        }
        place(0);
        if (!calm) requestAnimationFrame(function step(now) {
            place(now / 420);
            requestAnimationFrame(step);
        });
    })();

    if (calm) return; // дальше только движение

    // счётчик до среднего балла
    var score = document.querySelector('.score');
    var target = parseInt(score.textContent, 10), start = null;
    score.textContent = '0';
    requestAnimationFrame(function count(now) {
        if (start === null) start = now;
        var k = Math.min((now - start) / 1600, 1);
        score.textContent = Math.round(target * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(count);
    });

    // ступени вырастают при прокрутке
    var stairs = document.querySelector('.skill-home-solid');
    if (window.IntersectionObserver) {
        root.classList.add('fx');
        var seen = new IntersectionObserver(function (entries) {
            if (!entries[0].isIntersecting) return;
            stairs.classList.add('in');
            seen.disconnect();
        }, { threshold: 0.25 });
        seen.observe(stairs);
    }

    // наклон за мышью (только там, где есть мышь)
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    var current = null;
    function reset() {
        if (!current) return;
        current.classList.remove('tilting');
        current.style.transform = '';
        current = null;
    }
    document.addEventListener('pointermove', function (e) {
        var el = e.target.closest && e.target.closest('.home-profile-image, .offer-list li, .review .card');
        if (el !== current) reset();
        if (!el) return;
        current = el;
        var r = el.getBoundingClientRect();
        var px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        el.classList.add('tilting');
        el.style.setProperty('--mx', px * 100 + '%');
        el.style.setProperty('--my', py * 100 + '%');
        el.style.transform = 'perspective(900px) rotateX(' + (0.5 - py) * 8 + 'deg) rotateY(' + (px - 0.5) * 8 + 'deg)';
    });
    document.documentElement.addEventListener('pointerleave', reset);
})();
