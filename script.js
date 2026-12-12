
"use strict";

const $ = id => document.getElementById(id);

const MAX_TABS = 12;
const MAX_HISTORY = 80;

// LOCAL STORAGE ENGINE

function read(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
        return fallback;
    }
}

function save(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {}
}

// URL RECOGNITION ENGINE

function normalize(raw) {

    const value = String(raw ?? "").trim();

    if (!value) {
        return { kind: "home" };
    }

    if (value.length > 4096) {
        throw new Error("Address is too long.");
    }

    const scheme = /^[a-z][a-z\d+.-]*:/i.test(value);

    const host =
        /^(?:localhost|(?:[\w-]+\.)+[\w-]+|\[[a-f\d:]+\])(?::\d+)?(?:[/?#]|$)/i
            .test(value);

    if (
        scheme &&
        !/^https?:\/\//i.test(value) &&
        !host
    ) {
        throw new Error(
            "Only HTTP and HTTPS addresses are supported."
        );
    }

    if (
        /^https?:\/\//i.test(value) ||
        host ||
        value.startsWith("//")
    ) {

        const u = new URL(
            /^https?:\/\//i.test(value)
                ? value
                : value.startsWith("//")
                    ? "https:" + value
                    : "https://" + value
        );

        if (
            !["https:", "http:"].includes(u.protocol) ||
            !u.hostname ||
            u.username ||
            u.password
        ) {
            throw new Error(
                "Use a valid website address without credentials."
            );
        }

        return {
            kind: "web",
            url: u.href
        };
    }

    return {
        kind: "search",
        query: value
    };
}

// OFFICIAL EMBEDDING ENGINE

function embedURL(address) {

    const u = new URL(address);
    const host = u.hostname.toLowerCase();

    let id = "";

    if (host === "youtu.be") {
        id = u.pathname.split("/")[1];
    }

    if (
        ["youtube.com", "www.youtube.com", "m.youtube.com"]
            .includes(host)
    ) {

        if (u.pathname === "/watch") {
            id = u.searchParams.get("v");
        }

        else if (/^\/(shorts|live|embed)\//.test(u.pathname)) {
            id = u.pathname.split("/")[2];
        }
    }

    if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {

        return {
            url: "https://www.youtube-nocookie.com/embed/" + id,
            official: true
        };
    }

    return {
        url: u.href,
        official: false
    };
}

// SESSION VALIDATION

function validateEntry(entry) {

    try {

        if (entry?.kind === "home") {
            return { kind: "home" };
        }

        if (
            entry?.kind === "search" &&
            typeof entry.query === "string" &&
            entry.query.length <= 4096
        ) {
            return {
                kind: "search",
                query: entry.query
            };
        }

        if (
            entry?.kind === "web" &&
            typeof entry.url === "string"
        ) {

            const e = normalize(entry.url);

            if (e.kind === "web") {
                return e;
            }
        }

    } catch {}

    return null;
}

// TAB MANAGEMENT

let nextId = 1;

const initial = read("tr0.sessions.v6", null);

let tabs = Array.isArray(initial?.tabs)
    ? initial.tabs.slice(0, MAX_TABS).map(t => {

        const history = Array.isArray(t?.history)
            ? t.history
                .map(validateEntry)
                .filter(Boolean)
                .slice(-MAX_HISTORY)
            : [];

        return {
            id: nextId++,
            history: history.length
                ? history
                : [{ kind: "home" }],

            index: Math.max(
                0,
                Math.min(
                    Number.isInteger(t?.index)
                        ? t.index
                        : history.length - 1,
                    history.length - 1
                )
            ),

            frame: null,
            frameAddress: null,
            status: ""
        };

    })
    : [];

function newTab() {

    return {
        id: nextId++,
        history: [{ kind: "home" }],
        index: 0,
        frame: null,
        frameAddress: null,
        status: ""
    };
}

if (!tabs.length) {
    tabs.push(newTab());
}

let active = tabs[
    Math.max(
        0,
        Math.min(
            Number.isInteger(initial?.active)
                ? initial.active
                : 0,
            tabs.length - 1
        )
    )
].id;

// BOOKMARK STORAGE

let bookmarks = read("tr0.bookmarks.v6", []);

bookmarks = Array.isArray(bookmarks)
    ? bookmarks
        .map(url => validateEntry({ kind: "web", url }))
        .filter(Boolean)
        .map(e => e.url)
        .slice(0, 100)
    : [];

function current() {
    return tabs.find(t => t.id === active);
}

function entry(t = current()) {
    return t.history[t.index];
}

function persist() {

    save("tr0.sessions.v6", {
        active: tabs.findIndex(t => t.id === active),
        tabs: tabs.map(({ history, index }) => ({
            history,
            index
        }))
    });
}

// NOTIFICATION SYSTEM

let toastTimer;

function toast(message) {

    $("toast").textContent = message;
    $("toast").hidden = false;

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
        $("toast").hidden = true;
    }, 3500);
}

function title(e) {

    if (e.kind === "home") return "Home";
    if (e.kind === "search") return e.query;

    return new URL(e.url).hostname;
}

// NAVIGATION ENGINE

function navigate(e) {

    const t = current();

    if (JSON.stringify(entry(t)) !== JSON.stringify(e)) {

        t.history = t.history.slice(0, t.index + 1);
        t.history.push(e);

        if (t.history.length > MAX_HISTORY) {
            t.history.shift();
        }

        t.index = t.history.length - 1;
    }

    render();
}

function submit(raw) {

    try {
        navigate(normalize(raw));
    } catch (e) {
        toast(e.message || "Invalid address.");
    }
}

function addTab() {

    if (tabs.length >= MAX_TABS) {
        return toast("Maximum of 12 tabs reached.");
    }

    const t = newTab();

    tabs.push(t);

    active = t.id;

    render();

    $("address").focus();
}

function destroyFrame(t) {

    if (t.frame) {
        t.frame.remove();
    }

    t.frame = null;
    t.frameAddress = null;
    t.status = "";
}

function closeTab(id) {

    const i = tabs.findIndex(t => t.id === id);

    if (i < 0) return;

    destroyFrame(tabs[i]);

    tabs.splice(i, 1);

    if (!tabs.length) {
        tabs.push(newTab());
    }

    if (active === id) {
        active = tabs[Math.min(i, tabs.length - 1)].id;
    }

    render();
}

function button(text, fn, label) {

    const b = document.createElement("button");

    b.type = "button";
    b.textContent = text;

    b.addEventListener("click", fn);

    if (label) {
        b.setAttribute("aria-label", label);
    }

    return b;
}

function renderTabs() {

    const root = $("tabs");

    root.replaceChildren();

    for (const t of tabs) {

        const wrap = document.createElement("div");

        wrap.className =
            "tab" + (t.id === active ? " active" : "");

        const select = button(
            title(entry(t)),
            () => {
                active = t.id;
                render();
            },
            "Switch to " + title(entry(t))
        );

        select.className = "select";

        select.setAttribute(
            "aria-pressed",
            String(t.id === active)
        );

        const close = button(
            "×",
            () => closeTab(t.id),
            "Close " + title(entry(t))
        );

        close.className = "close";

        wrap.append(select, close);
        root.append(wrap);
    }

    const add = button("+", addTab, "New tab");

    add.className = "add";

    root.append(add);
}

// WEBSITE VIEWER ENGINE

function showFrame(t, e) {

    const target = embedURL(e.url);

    if (t.frameAddress !== target.url || !t.frame) {

        destroyFrame(t);

        const f = document.createElement("iframe");

        f.title = "Website: " + new URL(e.url).hostname;

        f.referrerPolicy = "strict-origin-when-cross-origin";

        // Protect the portal from unwanted top-level navigation.

        const own = new URL(target.url).origin === location.origin;

        f.setAttribute(
            "sandbox",
            "allow-scripts " +
            "allow-forms " +
            "allow-popups " +
            "allow-popups-to-escape-sandbox " +
            "allow-presentation" +
            (own ? "" : " allow-same-origin")
        );

        f.setAttribute(
            "allow",
            "fullscreen; picture-in-picture; encrypted-media"
        );

        f.allowFullscreen = true;

        t.frame = f;
        t.frameAddress = target.url;
        t.status = "Requesting page…";

        f.addEventListener("load", () => {

            if (t.frame !== f) return;

            t.status = "Frame responded · display not verified";

            if (
                current() === t &&
                entry(t).kind === "web"
            ) {
                $("viewStatus").textContent = t.status;
            }
        });

        f.src = target.url;

        $("frames").append(f);
    }

    for (const tab of tabs) {

        if (tab.frame) {
            tab.frame.hidden = tab.id !== active;
        }
    }

    $("viewHost").textContent =
        new URL(e.url).hostname +
        (target.official
            ? " / official player"
            : " / direct frame");

    $("viewStatus").textContent = t.status;
}

// EXTERNAL WEBSITE FALLBACK

function openOriginal() {

    const e = entry();

    if (e.kind === "web") {

        window.open(
            e.url,
            "_blank",
            "noopener,noreferrer"
        );

    } else if (e.kind === "search") {

        window.open(
            "https://www.google.com/search?q=" +
                encodeURIComponent(e.query),
            "_blank",
            "noopener,noreferrer"
        );
    }
}

// QUICK ACCESS

const quick = [
    ["Example", "https://example.com/"],
    ["Wikipedia", "https://en.wikipedia.org/"],
    ["MDN", "https://developer.mozilla.org/"],
    ["YouTube", "https://www.youtube.com/"]
];

for (const [name, url] of quick) {

    $("quick").append(
        button(name, () => navigate({
            kind: "web",
            url
        }))
    );
}

// BOOKMARK INTERFACE

function renderBookmarks() {

    const root = $("bookmarks");

    root.replaceChildren();

    if (!bookmarks.length) {

        const p = document.createElement("p");

        p.className = "empty";
        p.textContent =
            "Save a website using the star in the toolbar.";

        root.append(p);
    }

    for (const url of bookmarks) {

        const item = document.createElement("div");

        item.className = "saveditem";

        const open = button(
            new URL(url).hostname,
            () => navigate({ kind: "web", url })
        );

        open.title = url;

        item.append(
            open,
            button("×", () => {

                bookmarks = bookmarks.filter(u => u !== url);

                save("tr0.bookmarks.v6", bookmarks);

                renderBookmarks();
                updateStar();

            }, "Remove bookmark")
        );

        root.append(item);
    }
}

function updateStar() {

    const e = entry();

    $("bookmark").disabled = e.kind !== "web";

    $("bookmark").textContent =
        e.kind === "web" && bookmarks.includes(e.url)
            ? "★"
            : "☆";
}

// SEARCH ENGINE

let searchController = null;
let searchKey = "";

async function renderSearch(e) {

    const key = e.query;

    if (searchKey === key) return;

    searchKey = key;

    searchController?.abort();

    const controller = new AbortController();

    searchController = controller;

    $("searchTitle").textContent = key;

    const root = $("providers");

    root.replaceChildren();

    const providers = [
        ["Google", "https://www.google.com/search?q="],
        ["Bing", "https://www.bing.com/search?q="],
        ["DuckDuckGo", "https://duckduckgo.com/?q="]
    ];

    for (const [name, base] of providers) {

        root.append(
            button(name + " ↗", () => {

                window.open(
                    base + encodeURIComponent(key),
                    "_blank",
                    "noopener,noreferrer"
                );
            })
        );
    }

    const results = $("results");

    results.textContent = "Loading Wikipedia results…";

    const timeout = setTimeout(() => {
        controller.abort();
    }, 9000);

    try {

        const api = new URL(
            "https://en.wikipedia.org/w/api.php"
        );

        api.search = new URLSearchParams({
            action: "query",
            list: "search",
            srsearch: key,
            srlimit: "10",
            format: "json",
            origin: "*"
        });

        const response = await fetch(api, {
            signal: controller.signal,
            credentials: "omit"
        });

        if (!response.ok) {
            throw Error("Search unavailable");
        }

        const data = await response.json();

        if (searchController !== controller) return;

        results.replaceChildren();

        const hits = data.query?.search ?? [];

        if (!hits.length) {

            results.textContent =
                "No Wikipedia matches. Try a search provider above.";
        }

        for (const hit of hits) {

            const card = document.createElement("article");

            card.className = "result";

            const url =
                "https://en.wikipedia.org/?curid=" +
                encodeURIComponent(String(hit.pageid));

            card.append(
                button(hit.title, () => navigate({
                    kind: "web",
                    url
                }))
            );

            const p = document.createElement("p");

            const doc = new DOMParser().parseFromString(
                String(hit.snippet ?? ""),
                "text/html"
            );

            p.textContent = doc.body.textContent;

            card.append(p);
            results.append(card);
        }

    } catch {

        if (searchController === controller) {

            results.textContent =
                "Wikipedia search unavailable. " +
                "You can still use a provider above.";
        }

    } finally {

        clearTimeout(timeout);
    }
}

// MASTER RENDERING SYSTEM

function render() {

    const t = current();
    const e = entry(t);

    renderTabs();

    $("address").value =
        e.kind === "web"
            ? e.url
            : e.kind === "search"
                ? e.query
                : "";

    $("back").disabled = t.index === 0;

    $("forward").disabled =
        t.index === t.history.length - 1;

    $("reload").disabled = e.kind === "home";
    $("external").disabled = e.kind === "home";

    $("homePage").hidden = e.kind !== "home";
    $("searchPage").hidden = e.kind !== "search";
    $("viewer").hidden = e.kind !== "web";

    if (e.kind === "web") {

        showFrame(t, e);

    } else if (t.frame) {

        t.frame.hidden = true;
    }

    if (e.kind === "search") {

        renderSearch(e);

    } else {

        searchController?.abort();

        searchController = null;
        searchKey = "";
    }

    updateStar();
    renderBookmarks();
    persist();
}

// RELOAD SYSTEM

function reload() {

    const t = current();
    const e = entry(t);

    if (e.kind === "web") {

        destroyFrame(t);
        render();

    } else if (e.kind === "search") {

        searchKey = "";
        renderSearch(e);
    }
}

// INPUT EVENTS

$("addressForm").addEventListener("submit", ev => {

    ev.preventDefault();

    submit($("address").value);
});

$("homeForm").addEventListener("submit", ev => {

    ev.preventDefault();

    submit($("homeInput").value);

    $("homeInput").value = "";
});

// NAVIGATION EVENTS

$("back").onclick = () => {

    const t = current();

    if (t.index > 0) {

        t.index--;
        render();
    }
};

$("forward").onclick = () => {

    const t = current();

    if (t.index < t.history.length - 1) {

        t.index++;
        render();
    }
};

$("reload").onclick = reload;
$("retry").onclick = reload;

$("home").onclick =
$("brand").onclick = () => navigate({ kind: "home" });

$("external").onclick =
$("fallback").onclick = openOriginal;

// BOOKMARK EVENTS

$("bookmark").onclick = () => {

    const e = entry();

    if (e.kind !== "web") return;

    if (bookmarks.includes(e.url)) {

        bookmarks = bookmarks.filter(u => u !== e.url);

        toast("Bookmark removed");

    } else {

        if (bookmarks.length >= 100) {
            return toast("Bookmark limit reached");
        }

        bookmarks.push(e.url);

        toast("Bookmark saved");
    }

    save("tr0.bookmarks.v6", bookmarks);

    renderBookmarks();
    updateStar();
};

$("clearBookmarks").onclick = () => {

    if (
        bookmarks.length &&
        confirm("Clear all bookmarks?")
    ) {

        bookmarks = [];

        save("tr0.bookmarks.v6", bookmarks);

        renderBookmarks();
        updateStar();
    }
};

// EMBEDDING HELP

$("help").onclick = () => {

    const p = $("helpPanel");

    p.hidden = !p.hidden;

    $("help").setAttribute(
        "aria-expanded",
        String(!p.hidden)
    );
};

// FULLSCREEN ENGINE

$("fullscreen").onclick = async () => {

    try {

        if (document.fullscreenElement) {

            await document.exitFullscreen();

        } else {

            await document.documentElement.requestFullscreen();
        }

    } catch {

        toast("Fullscreen is unavailable in this browser.");
    }
};

// KEYBOARD SHORTCUTS

window.addEventListener("keydown", e => {

    if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "l"
    ) {

        e.preventDefault();

        $("address").focus();
        $("address").select();
    }

    if (e.altKey && e.key === "ArrowLeft") {

        e.preventDefault();

        $("back").click();
    }

    if (e.altKey && e.key === "ArrowRight") {

        e.preventDefault();

        $("forward").click();
    }
});

// REAL-TIME CLOCK

const clockFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
});

function clock() {

    $("clock").textContent =
        clockFormat.format(new Date()) + " ET";
}

clock();

setInterval(clock, 1000);

// OPTIMIZED PARTICLE ENGINE

const canvas = $("kineticCanvas");
const ctx = canvas.getContext("2d");

let particles = [];
let w = 0;
let h = 0;
let raf = 0;

const reduced = matchMedia(
    "(prefers-reduced-motion: reduce)"
);

function resize() {

    const d = Math.min(devicePixelRatio || 1, 2);

    w = innerWidth;
    h = innerHeight;

    canvas.width = w * d;
    canvas.height = h * d;

    ctx.setTransform(d, 0, 0, d, 0, 0);

    particles = Array.from(
        {
            length: Math.min(
                85,
                Math.floor(w * h / 12500)
            )
        },
        () => ({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: (Math.random() - 0.5) * 0.45,
            vy: (Math.random() - 0.5) * 0.45
        })
    );
}

function animate() {

    raf = requestAnimationFrame(animate);

    if (
        document.hidden ||
        reduced.matches ||
        entry().kind !== "home"
    ) return;

    ctx.clearRect(0, 0, w, h);

    for (const p of particles) {

        p.x = (p.x + p.vx + w) % w;
        p.y = (p.y + p.vy + h) % h;

        ctx.fillStyle = "#00f2ff66";

        ctx.fillRect(p.x, p.y, 1.5, 1.5);
    }

    for (let i = 0; i < particles.length; i++) {

        for (
            let j = i + 1;
            j < particles.length;
            j++
        ) {

            const a = particles[i];
            const b = particles[j];

            const d = Math.hypot(
                a.x - b.x,
                a.y - b.y
            );

            if (d < 105) {

                ctx.strokeStyle =
                    `rgba(0,242,255,${0.13 * (1 - d / 105)})`;

                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.stroke();
            }
        }
    }
}

if (ctx) {

    resize();

    addEventListener("resize", resize);

    animate();
}

// INITIALIZE TR0 NETWORK

render();
