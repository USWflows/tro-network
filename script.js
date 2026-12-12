
"use strict";

(() => {

// =====================================================
// TR0 NETWORK 8.1
// UNIFIED EMBEDDED BROWSING ENGINE
// =====================================================

const CONFIG = Object.freeze({

    name: "TR0 NETWORK",
    version: "8.1.0",

    embeddedOnly: true,
    offlineEnabled: true,

    maxTabs: 12,
    maxHistory: 80,
    maxBookmarks: 100,

    timeout: 12000,

    cacheLifetime: 86400000,
    maxCacheEntries: 20,
    maxCacheSize: 150000,

    maxSocketMessages: 50,
    maxReconnectDelay: 30000,

    // Optional authorized WebSocket backend.
    websocketURL: "",

    wikipediaAPI:
        "https://en.wikipedia.org/w/api.php"

});

// =====================================================
// 01. SERVICE WORKER / OFFLINE GATEWAY
// =====================================================

if (
    typeof ServiceWorkerGlobalScope !== "undefined" &&
    self instanceof ServiceWorkerGlobalScope
) {

    const scope = self.registration.scope;

    const prefix =
        "tr0-" + new URL(scope).pathname + "-";

    const cacheName = prefix + CONFIG.version;

    const files = [
        "./",
        "./index.html",
        "./style.css",
        "./script.js"
    ].map(file => new URL(file, scope).href);

    const allowed = new Set(files);

    self.addEventListener("install", event => {

        event.waitUntil(
            caches.open(cacheName)
                .then(cache => cache.addAll(files))
                .then(() => self.skipWaiting())
        );

    });

    self.addEventListener("activate", event => {

        event.waitUntil(

            caches.keys().then(keys =>

                Promise.all(

                    keys.filter(key =>
                        key.startsWith(prefix) &&
                        key !== cacheName
                    ).map(key => caches.delete(key))

                )

            ).then(() => self.clients.claim())

        );

    });

    self.addEventListener("fetch", event => {

        const request = event.request;

        if (request.method !== "GET") return;

        if (!allowed.has(request.url)) return;

        event.respondWith((async () => {

            const cache = await caches.open(cacheName);

            try {

                const response = await fetch(request);

                if (response.ok) {

                    await cache.put(
                        request,
                        response.clone()
                    );

                    return response;

                }

            } catch {}

            const stored = await cache.match(request);

            if (stored) return stored;

            if (request.mode === "navigate") {

                const index = await cache.match(
                    new URL("./index.html", scope).href
                );

                if (index) return index;

            }

            return new Response(
                "TR0 Network: Resource unavailable offline.",
                { status: 503 }
            );

        })());

    });

    return;
}

// =====================================================
// 02. APPLICATION UTILITIES
// =====================================================

const $ = id => document.getElementById(id);

const scriptURL = document.currentScript?.src ||
    new URL("./script.js", location.href).href;

function makeButton(text, callback, label) {

    const button = document.createElement("button");

    button.type = "button";
    button.textContent = text;

    button.addEventListener("click", callback);

    if (label) {
        button.setAttribute("aria-label", label);
    }

    return button;
}

function element(tag, text, className) {

    const node = document.createElement(tag);

    if (text !== undefined) {
        node.textContent = text;
    }

    if (className) {
        node.className = className;
    }

    return node;
}

// =====================================================
// 03. CONNECTION REACTOR
// =====================================================

class Reactor extends EventTarget {

    emit(type, data = {}) {

        this.dispatchEvent(
            new CustomEvent(type, {
                detail: data
            })
        );

    }

    on(type, callback) {

        const listener = event =>
            callback(event.detail);

        this.addEventListener(type, listener);

        return () =>
            this.removeEventListener(type, listener);

    }

}

const reactor = new Reactor();

window.addEventListener("online", () => {

    reactor.emit("network", {
        online: true
    });

});

window.addEventListener("offline", () => {

    reactor.emit("network", {
        online: false
    });

});

// =====================================================
// 04. OFFLINE STORAGE ENGINE
// =====================================================

const PREFIX = "tr0.v8:";

const storage = {

    set(key, value) {

        try {

            localStorage.setItem(
                PREFIX + key,
                JSON.stringify(value)
            );

            return true;

        } catch {

            return false;

        }

    },

    get(key, fallback = null) {

        try {

            return JSON.parse(
                localStorage.getItem(PREFIX + key)
            ) ?? fallback;

        } catch {

            return fallback;

        }

    },

    remove(key) {

        try {

            localStorage.removeItem(PREFIX + key);

        } catch {}

    },

    clear() {

        try {

            for (
                let i = localStorage.length - 1;
                i >= 0;
                i--
            ) {

                const key = localStorage.key(i);

                if (key?.startsWith(PREFIX)) {

                    localStorage.removeItem(key);

                }

            }

        } catch {}

    }

};

// =====================================================
// 05. CACHE ENGINE
// =====================================================

const cache = {

    records() {

        const records = storage.get("cache", []);

        return Array.isArray(records)
            ? records.filter(r => r && typeof r === "object")
            : [];

    },

    put(key, value) {

        const record = {

            key,
            value,
            time: Date.now()

        };

        if (
            JSON.stringify(record).length >
            CONFIG.maxCacheSize
        ) return false;

        const records = [

            record,

            ...this.records().filter(
                item => item.key !== key
            )

        ].slice(0, CONFIG.maxCacheEntries);

        while (records.length) {

            if (storage.set("cache", records)) {

                return true;

            }

            records.pop();

        }

        return false;
    },

    get(key, allowExpired = false) {

        const item = this.records().find(
            record => record.key === key
        );

        if (!item) return null;

        if (
            !allowExpired &&
            Date.now() - item.time >
            CONFIG.cacheLifetime
        ) {

            return null;

        }

        return item.value;

    },

    clear() {

        storage.remove("cache");

    }

};

// =====================================================
// 06. HTTP CONNECTION ENGINE
// =====================================================

async function requestJSON(address) {

    const url = new URL(address);

    if (

        url.protocol !== "https:" ||

        url.hostname !== "en.wikipedia.org" ||

        url.pathname !== "/w/api.php"

    ) {

        throw new Error("Unsupported API endpoint");

    }

    const key = url.href;

    const cached = cache.get(key);

    if (cached !== null) {

        return cached;

    }

    const controller = new AbortController();

    const timer = setTimeout(

        () => controller.abort(),

        CONFIG.timeout

    );

    try {

        const response = await fetch(url.href, {

            credentials: "omit",

            signal: controller.signal

        });

        if (!response.ok) {

            throw new Error("HTTP " + response.status);

        }

        const data = await response.json();

        if (data.error) {

            throw new Error("API error");

        }

        cache.put(key, data);

        reactor.emit("request", {

            successful: true,

            provider: "Wikipedia"

        });

        return data;

    } catch (error) {

        const stored = cache.get(key, true);

        if (stored !== null) {

            return stored;

        }

        throw error;

    } finally {

        clearTimeout(timer);

    }

}

// =====================================================
// 07. URL RECOGNITION ENGINE
// =====================================================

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

        throw new Error("Unsupported URL protocol.");

    }

    if (

        /^https?:\/\//i.test(value) ||

        host ||

        value.startsWith("//")

    ) {

        const url = new URL(

            /^https?:\/\//i.test(value)

                ? value

                : value.startsWith("//")

                    ? "https:" + value

                    : "https://" + value

        );

        if (

            !["https:", "http:"].includes(url.protocol) ||

            !url.hostname ||

            url.username ||

            url.password

        ) {

            throw new Error("Invalid website address.");

        }

        return {

            kind: "web",

            url: url.href

        };

    }

    return {

        kind: "search",

        query: value

    };

}

// =====================================================
// 08. YOUTUBE EMBEDDING ENGINE
// =====================================================

function youtubeEmbed(address) {

    const url = new URL(address);

    const host = url.hostname;

    let id = "";

    if (host === "youtu.be") {

        id = url.pathname.split("/")[1];

    } else if ([

        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "www.youtube-nocookie.com"

    ].includes(host)) {

        id = url.searchParams.get("v");

        if (
            /^\/(shorts|embed|live)\//
                .test(url.pathname)
        ) {

            id = url.pathname.split("/")[2];

        }

    }

    if (!id || !/^[\w-]{11}$/.test(id)) {

        return null;

    }

    return (

        "https://www.youtube-nocookie.com/embed/" + id

    );

}

// =====================================================
// 09. TIKTOK EMBEDDING ENGINE
// =====================================================

function tiktokEmbed(address) {

    const url = new URL(address);

    if (![

        "tiktok.com",
        "www.tiktok.com"

    ].includes(url.hostname)) {

        return null;

    }

    const match = url.pathname.match(

        /\/(?:video|player\/v1)\/(\d{10,25})/

    );

    if (!match) return null;

    return (

        "https://www.tiktok.com/player/v1/" +
        match[1]

    );

}

// =====================================================
// 10. MULTIMEDIA EMBEDDING ENGINE
// =====================================================

function mediaEmbed(address) {

    const url = new URL(address);

    const host = url.hostname;

    // VIMEO

    if ([

        "vimeo.com",
        "www.vimeo.com",
        "player.vimeo.com"

    ].includes(host)) {

        const match = url.pathname.match(

            /^\/(?:video\/)?(\d+)\/?$/

        );

        if (match) {

            const player = new URL(

                "https://player.vimeo.com/video/" +
                match[1]

            );

            const hash = url.searchParams.get("h");

            if (hash) {

                player.searchParams.set("h", hash);

            }

            return player.href;

        }

    }

    // SPOTIFY

    if (host === "open.spotify.com") {

        const match = url.pathname.match(

            /^\/(?:embed\/)?(track|album|playlist|episode|show|artist)\/([a-zA-Z0-9]+)/

        );

        if (match) {

            return (

                "https://open.spotify.com/embed/" +

                match[1] + "/" + match[2]

            );

        }

    }

    // SOUNDCLOUD

    if ([

        "soundcloud.com",
        "www.soundcloud.com"

    ].includes(host)) {

        if (

            url.pathname.split("/")
                .filter(Boolean).length >= 2

        ) {

            const player = new URL(

                "https://w.soundcloud.com/player/"

            );

            player.searchParams.set(

                "url",

                url.href

            );

            player.searchParams.set(

                "auto_play",

                "false"

            );

            return player.href;

        }

    }

    // GOOGLE MAPS SHARED EMBED LINKS

    if (

        host === "www.google.com" &&

        url.pathname === "/maps/embed" &&

        url.searchParams.has("pb")

    ) {

        return url.href;

    }

    // GOOGLE DOCS PUBLISHED DOCUMENTS

    if (

        host === "docs.google.com" &&

        /^\/document\/d\/e\/[\w-]+\/pub\/?$/
            .test(url.pathname)

    ) {

        url.searchParams.set("embedded", "true");

        return url.href;

    }

    // GOOGLE SLIDES PUBLISHED PRESENTATIONS

    if (

        host === "docs.google.com" &&

        /^\/presentation\/d\/e\/[\w-]+\/embed\/?$/
            .test(url.pathname)

    ) {

        return url.href;

    }

    // GOOGLE FORMS

    if (

        host === "docs.google.com" &&

        /^\/forms\/d\/e\/[\w-]+\/viewform\/?$/
            .test(url.pathname)

    ) {

        url.searchParams.set("embedded", "true");

        return url.href;

    }

    return null;

}

// =====================================================
// 11. EMBED ROUTING ENGINE
// =====================================================

function resolveEmbed(address) {

    const url = new URL(address);

    if (url.protocol !== "https:") {

        return {

            mode: "unsupported",

            message:
                "HTTPS is required for this portal."

        };

    }

    const official =

        youtubeEmbed(address) ||

        tiktokEmbed(address) ||

        mediaEmbed(address);

    if (official) {

        return {

            mode: "iframe",

            url: official,

            official: true

        };

    }

    const host = url.hostname.replace(/^www\./, "");

    if (host === "google.com") {

        return {

            mode: "search",

            query: url.searchParams.get("q") || ""

        };

    }

    if (

        host === "en.wikipedia.org" &&

        url.pathname.startsWith("/wiki/")

    ) {

        let title;

        try {

            title = decodeURIComponent(
                url.pathname.slice(6)
            );

        } catch {

            title = url.pathname.slice(6);

        }

        return {

            mode: "reader",

            title

        };

    }

    const restricted = new Set([

        "tiktok.com",
        "youtube.com",
        "m.youtube.com",
        "youtu.be",
        "instagram.com",
        "facebook.com"

    ]);

    if (restricted.has(host)) {

        return {

            mode: "unsupported",

            message:

                "This website does not support full-site embedding. " +

                "Try a supported individual content or video URL."

        };

    }

    return {

        mode: "iframe",

        url: url.href,

        official: false

    };

}

// =====================================================
// 12. WIKIPEDIA API ENGINE
// =====================================================

function wikiAPI(parameters) {

    const url = new URL(CONFIG.wikipediaAPI);

    url.search = new URLSearchParams({

        format: "json",

        origin: "*",

        ...parameters

    });

    return requestJSON(url.href);

}

async function wikiSearch(query) {

    const data = await wikiAPI({

        action: "query",

        list: "search",

        srsearch: query,

        srlimit: "15"

    });

    return (data.query?.search || []).map(result => {

        const parsed = new DOMParser().parseFromString(

            String(result.snippet || ""),

            "text/html"

        );

        return {

            title: result.title,

            snippet: parsed.body.textContent,

            url:

                "https://en.wikipedia.org/wiki/" +

                encodeURIComponent(result.title)

        };

    });

}

async function wikiArticle(title) {

    const data = await wikiAPI({

        action: "query",

        prop: "extracts",

        explaintext: "1",

        exintro: "1",

        redirects: "1",

        titles: title

    });

    const page = Object.values(

        data.query?.pages || {}

    )[0];

    return {

        title: page?.title || title,

        text:

            page?.extract ||

            "Article summary unavailable."

    };

}

// =====================================================
// 13. SEARCH ENGINE
// =====================================================

function showSearch(root, query = "") {

    const form = element("form", undefined, "searchbox");

    const input = document.createElement("input");

    input.placeholder = "Search Wikipedia";

    input.value = query;

    input.required = true;

    const submit = element("button", "SEARCH");

    submit.type = "submit";

    const description = element(

        "p",

        "Internal search powered by Wikipedia."

    );

    const results = element("div");

    results.setAttribute("aria-live", "polite");

    let requestId = 0;

    async function run() {

        const id = ++requestId;

        const q = input.value.trim();

        if (!q) return;

        results.textContent = "Searching...";

        try {

            const hits = await wikiSearch(q);

            if (id !== requestId) return;

            results.replaceChildren();

            if (!hits.length) {

                results.textContent = "No results found.";

            }

            for (const hit of hits) {

                const item = element(

                    "article",

                    undefined,

                    "result"

                );

                item.append(

                    makeButton(hit.title, () => {

                        navigate({

                            kind: "web",

                            url: hit.url

                        });

                    }),

                    element("p", hit.snippet)

                );

                results.append(item);

            }

        } catch {

            if (id !== requestId) return;

            results.textContent =

                "Search unavailable. Try a previously cached search.";

        }

    }

    form.onsubmit = event => {

        event.preventDefault();

        run();

    };

    form.append(input, submit);

    root.replaceChildren(

        description,

        form,

        results

    );

    if (query) run();

}

// =====================================================
// 14. INTERNAL ARTICLE READER
// =====================================================

async function showReader(root, title) {

    root.textContent = "Loading article summary...";

    try {

        const article = await wikiArticle(title);

        const heading = element("h1", article.title);

        const source = element(

            "p",

            "Wikipedia article summary • CC BY-SA"

        );

        const attribution = element(

            "small",

            "Source: https://en.wikipedia.org/wiki/" +

            encodeURIComponent(article.title)

        );

        const content = element("div", article.text);

        content.style.cssText = `

            white-space: pre-wrap;

            line-height: 1.8;

            padding: 20px 0;

            max-width: 1000px;

        `;

        root.replaceChildren(

            heading,

            source,

            attribution,

            content

        );

    } catch {

        root.textContent =

            "Article unavailable or not cached.";

    }

}

// =====================================================
// 15. WEBSOCKET ENGINE
// =====================================================

class SocketEngine {

    socket = null;

    retry = null;

    attempts = 0;

    stopped = true;

    connect() {

        if (!CONFIG.websocketURL) return;

        if (!navigator.onLine) return;

        if (

            this.socket &&

            this.socket.readyState < 2

        ) return;

        clearTimeout(this.retry);

        const url = new URL(CONFIG.websocketURL);

        if (url.protocol !== "wss:") {

            throw new Error("Secure WSS connection required.");

        }

        this.stopped = false;

        const socket = new WebSocket(url);

        this.socket = socket;

        socket.onopen = () => {

            if (this.socket !== socket) return;

            this.attempts = 0;

            reactor.emit("socket", {

                connected: true

            });

        };

        socket.onmessage = event => {

            if (this.socket !== socket) return;

            if (

                typeof event.data !== "string" ||

                event.data.length > 4096

            ) return;

            let data;

            try {

                data = JSON.parse(event.data);

            } catch {

                return;

            }

            // Cache public server status messages only.

            if (

                data?.type !== "status" ||

                data.public !== true ||

                typeof data.message !== "string"

            ) return;

            const saved = storage.get("socket-cache", []);

            const history = Array.isArray(saved)

                ? saved

                : [];

            history.push({

                message: data.message.slice(0, 500),

                time: Date.now()

            });

            storage.set(

                "socket-cache",

                history.slice(-CONFIG.maxSocketMessages)

            );

            reactor.emit("socket-message", data);

        };

        socket.onerror = () => {

            reactor.emit("socket-error");

        };

        socket.onclose = () => {

            if (this.socket !== socket) return;

            this.socket = null;

            reactor.emit("socket", {

                connected: false

            });

            if (

                this.stopped ||

                !navigator.onLine

            ) return;

            const delay = Math.min(

                1000 * 2 ** Math.min(this.attempts++, 10),

                CONFIG.maxReconnectDelay

            );

            clearTimeout(this.retry);

            this.retry = setTimeout(

                () => this.connect(),

                delay

            );

        };

    }

    disconnect() {

        this.stopped = true;

        clearTimeout(this.retry);

        this.socket?.close();

    }

    history() {

        return storage.get("socket-cache", []);

    }

}

const socket = new SocketEngine();

// =====================================================
// 16. SESSION VALIDATION
// =====================================================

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

            const normalized = normalize(entry.url);

            if (normalized.kind === "web") {

                return normalized;

            }

        }

    } catch {}

    return null;

}

// =====================================================
// 17. BROWSER TAB ENGINE
// =====================================================

let nextId = 1;

function createTab() {

    return {

        id: nextId++,

        history: [{ kind: "home" }],

        index: 0,

        frame: null,

        frameAddress: null,

        status: ""

    };

}

const initial = storage.get("sessions", null);

let tabs = Array.isArray(initial?.tabs)

    ? initial.tabs.slice(0, CONFIG.maxTabs).map(saved => {

        const tab = createTab();

        const history = Array.isArray(saved?.history)

            ? saved.history

                .map(validateEntry)

                .filter(Boolean)

                .slice(-CONFIG.maxHistory)

            : [];

        if (history.length) {

            tab.history = history;

        }

        tab.index = Math.max(

            0,

            Math.min(

                Number.isInteger(saved?.index)

                    ? saved.index

                    : tab.history.length - 1,

                tab.history.length - 1

            )

        );

        return tab;

    })

    : [];

if (!tabs.length) {

    tabs.push(createTab());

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

function current() {

    return tabs.find(tab => tab.id === active);

}

function entry(tab = current()) {

    return tab.history[tab.index];

}

function persist() {

    storage.set("sessions", {

        active: tabs.findIndex(tab => tab.id === active),

        tabs: tabs.map(({ history, index }) => ({

            history,

            index

        }))

    });

}

function title(page) {

    if (page.kind === "home") return "Home";

    if (page.kind === "search") return page.query;

    return new URL(page.url).hostname;

}

function destroyFrame(tab) {

    tab.frame?.remove();

    tab.frame = null;

    tab.frameAddress = null;

    tab.status = "";

}

function addTab() {

    if (tabs.length >= CONFIG.maxTabs) {

        return toast("Maximum number of tabs reached.");

    }

    const tab = createTab();

    tabs.push(tab);

    active = tab.id;

    render();

    $("address").focus();

}

function closeTab(id) {

    const index = tabs.findIndex(tab => tab.id === id);

    if (index < 0) return;

    destroyFrame(tabs[index]);

    tabs.splice(index, 1);

    if (!tabs.length) {

        tabs.push(createTab());

    }

    if (active === id) {

        active = tabs[Math.min(index, tabs.length - 1)].id;

    }

    render();

}

function renderTabs() {

    const root = $("tabs");

    root.replaceChildren();

    for (const tab of tabs) {

        const wrapper = element(

            "div",

            undefined,

            "tab" + (tab.id === active ? " active" : "")

        );

        const select = makeButton(

            title(entry(tab)),

            () => {

                active = tab.id;

                render();

            }

        );

        select.className = "select";

        select.setAttribute(

            "aria-pressed",

            String(tab.id === active)

        );

        const close = makeButton(

            "×",

            () => closeTab(tab.id),

            "Close tab"

        );

        close.className = "close";

        wrapper.append(select, close);

        root.append(wrapper);

    }

    const add = makeButton("+", addTab, "New tab");

    add.className = "add";

    root.append(add);

}

// =====================================================
// 18. NOTIFICATION ENGINE
// =====================================================

let toastTimer;

function toast(message) {

    $("toast").textContent = message;

    $("toast").hidden = false;

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {

        $("toast").hidden = true;

    }, 3500);

}

// =====================================================
// 19. NAVIGATION ENGINE
// =====================================================

function navigate(page) {

    const validated = validateEntry(page);

    if (!validated) {

        return toast("Invalid navigation request.");

    }

    const tab = current();

    if (

        JSON.stringify(entry(tab)) !==

        JSON.stringify(validated)

    ) {

        tab.history = tab.history.slice(

            0,

            tab.index + 1

        );

        tab.history.push(validated);

        if (

            tab.history.length > CONFIG.maxHistory

        ) {

            tab.history.shift();

        }

        tab.index = tab.history.length - 1;

    }

    render();

}

function submit(raw) {

    try {

        navigate(normalize(raw));

    } catch (error) {

        toast(error.message || "Invalid address.");

    }

}

// =====================================================
// 20. EMBEDDED VIEWPORT
// =====================================================

let gatewayPanel = null;

function clearPanel() {

    gatewayPanel?.remove();

    gatewayPanel = null;

}

function createPanel() {

    clearPanel();

    gatewayPanel = element("div");

    gatewayPanel.style.cssText = `

        position: absolute;

        inset: 0;

        overflow: auto;

        background: #080e16;

        color: #e9f6ff;

        padding: clamp(15px, 4vw, 45px);

        z-index: 5;

    `;

    $("frames").append(gatewayPanel);

    return gatewayPanel;

}

function hideFrames() {

    for (const tab of tabs) {

        if (tab.frame) {

            tab.frame.hidden = true;

        }

    }

}

function showFrame(tab, page) {

    clearPanel();

    hideFrames();

    let route;

    try {

        route = resolveEmbed(page.url);

    } catch {

        route = {

            mode: "unsupported",

            message: "Invalid website address."

        };

    }

    $("viewHost").textContent =

        new URL(page.url).hostname;

    // INTERNAL SEARCH GATEWAY

    if (route.mode === "search") {

        destroyFrame(tab);

        $("viewStatus").textContent = "Internal search";

        showSearch(createPanel(), route.query);

        return;

    }

    // INTERNAL ARTICLE GATEWAY

    if (route.mode === "reader") {

        destroyFrame(tab);

        $("viewStatus").textContent = "Article reader";

        showReader(createPanel(), route.title);

        return;

    }

    // UNSUPPORTED WEBSITE

    if (route.mode === "unsupported") {

        destroyFrame(tab);

        $("viewStatus").textContent = "Embed unavailable";

        const root = createPanel();

        root.append(

            element("h1", "Website embedding unavailable"),

            element("p", route.message),

            makeButton("Return home", () => {

                navigate({ kind: "home" });

            })

        );

        return;

    }

    // STANDARD WEBSITE OR OFFICIAL MEDIA PLAYER

    if (

        tab.frameAddress !== route.url ||

        !tab.frame

    ) {

        destroyFrame(tab);

        const frame = document.createElement("iframe");

        frame.title =

            "Embedded website: " +

            new URL(page.url).hostname;

        frame.referrerPolicy =

            "strict-origin-when-cross-origin";

        // Keep third-party content isolated from the portal.

        const officialExternal =

            route.official &&

            new URL(route.url).origin !== location.origin;

        frame.setAttribute(

            "sandbox",

            "allow-scripts allow-forms allow-presentation" +

            (officialExternal ? " allow-same-origin" : "")

        );

        frame.setAttribute(

            "allow",

            "fullscreen; picture-in-picture; encrypted-media"

        );

        frame.allowFullscreen = true;

        tab.frame = frame;

        tab.frameAddress = route.url;

        tab.status = "Requesting website...";

        frame.addEventListener("load", () => {

            if (tab.frame !== frame) return;

            // A load event does not prove the page rendered.

            tab.status =

                "Frame responded • Display unverified";

            if (

                current() === tab &&

                entry(tab).kind === "web"

            ) {

                $("viewStatus").textContent = tab.status;

            }

        });

        frame.src = route.url;

        $("frames").append(frame);

    }

    tab.frame.hidden = false;

    $("viewHost").textContent =

        new URL(page.url).hostname +

        (route.official

            ? " / Official embed"

            : " / Direct iframe");

    $("viewStatus").textContent = tab.status;

}

// =====================================================
// 21. BOOKMARK ENGINE
// =====================================================

let bookmarks = storage.get("bookmarks", []);

bookmarks = Array.isArray(bookmarks)

    ? bookmarks

        .map(url => validateEntry({ kind: "web", url }))

        .filter(Boolean)

        .map(page => page.url)

        .slice(0, CONFIG.maxBookmarks)

    : [];

function updateStar() {

    const page = entry();

    $("bookmark").disabled = page.kind !== "web";

    $("bookmark").textContent =

        page.kind === "web" &&

        bookmarks.includes(page.url)

            ? "★"

            : "☆";

}

function renderBookmarks() {

    const root = $("bookmarks");

    root.replaceChildren();

    if (!bookmarks.length) {

        root.append(

            element(

                "p",

                "Save a website using the star in the toolbar.",

                "empty"

            )

        );

    }

    for (const url of bookmarks) {

        const item = element(

            "div",

            undefined,

            "saveditem"

        );

        const open = makeButton(

            new URL(url).hostname,

            () => navigate({ kind: "web", url })

        );

        open.title = url;

        item.append(

            open,

            makeButton("×", () => {

                bookmarks = bookmarks.filter(

                    value => value !== url

                );

                storage.set("bookmarks", bookmarks);

                renderBookmarks();

                updateStar();

            })

        );

        root.append(item);

    }

}

// =====================================================
// 22. QUICK ACCESS ENGINE
// =====================================================

const quickSites = [

    ["Example", "https://example.com/"],

    ["Wikipedia", "https://en.wikipedia.org/wiki/Main_Page"],

    ["Google Search", "https://google.com/"],

    ["MDN", "https://developer.mozilla.org/"]

];

$("quick").replaceChildren();

for (const [name, url] of quickSites) {

    $("quick").append(

        makeButton(name, () => {

            navigate({

                kind: "web",

                url

            });

        })

    );

}

// =====================================================
// 23. MASTER RENDER ENGINE
// =====================================================

let searchKey = null;

function render() {

    const tab = current();

    const page = entry(tab);

    renderTabs();

    $("address").value =

        page.kind === "web"

            ? page.url

            : page.kind === "search"

                ? page.query

                : "";

    $("back").disabled = tab.index === 0;

    $("forward").disabled =

        tab.index === tab.history.length - 1;

    $("reload").disabled = page.kind === "home";

    $("homePage").hidden = page.kind !== "home";

    $("searchPage").hidden = page.kind !== "search";

    $("viewer").hidden = page.kind !== "web";

    hideFrames();

    clearPanel();

    if (page.kind === "web") {

        searchKey = null;

        showFrame(tab, page);

    } else if (page.kind === "search") {

        $("searchTitle").textContent = page.query;

        $("providers").replaceChildren();

        if (searchKey !== page.query) {

            searchKey = page.query;

            showSearch($("results"), page.query);

        }

    } else {

        searchKey = null;

    }

    updateStar();

    renderBookmarks();

    persist();

}

// =====================================================
// 24. RELOAD ENGINE
// =====================================================

function reload() {

    const tab = current();

    const page = entry(tab);

    if (page.kind === "web") {

        destroyFrame(tab);

    }

    searchKey = null;

    render();

}

// =====================================================
// 25. INPUT AND NAVIGATION EVENTS
// =====================================================

$("addressForm").onsubmit = event => {

    event.preventDefault();

    submit($("address").value);

};

$("homeForm").onsubmit = event => {

    event.preventDefault();

    submit($("homeInput").value);

    $("homeInput").value = "";

};

$("back").onclick = () => {

    const tab = current();

    if (tab.index > 0) {

        tab.index--;

        render();

    }

};

$("forward").onclick = () => {

    const tab = current();

    if (tab.index < tab.history.length - 1) {

        tab.index++;

        render();

    }

};

$("reload").onclick = reload;

$("retry").onclick = reload;

$("home").onclick =

$("brand").onclick = () => {

    navigate({ kind: "home" });

};

// =====================================================
// 26. EMBEDDED-ONLY MODE
// =====================================================

if (CONFIG.embeddedOnly) {

    if ($("external")) {

        $("external").hidden = true;

    }

    const footnote = document.querySelector(".footnote");

    if (footnote) {

        footnote.hidden = true;

    }

}

if ($("helpPanel")) {

    $("helpPanel").textContent =

        "TR0 Network supports official embeds and compatible websites. " +

        "Some websites prohibit iframe access. " +

        "Offline storage cannot remove those restrictions.";

}

const homeFooter = document.querySelector(".home footer span");

if (homeFooter) {

    homeFooter.textContent =

        "PHASE VIII / EMBEDDED GATEWAY";

}

// =====================================================
// 27. BOOKMARK EVENTS
// =====================================================

$("bookmark").onclick = () => {

    const page = entry();

    if (page.kind !== "web") return;

    if (bookmarks.includes(page.url)) {

        bookmarks = bookmarks.filter(

            url => url !== page.url

        );

        toast("Bookmark removed");

    } else {

        if (bookmarks.length >= CONFIG.maxBookmarks) {

            return toast("Bookmark limit reached");

        }

        bookmarks.push(page.url);

        toast("Bookmark saved");

    }

    storage.set("bookmarks", bookmarks);

    renderBookmarks();

    updateStar();

};

$("clearBookmarks").onclick = () => {

    if (

        bookmarks.length &&

        confirm("Clear all bookmarks?")

    ) {

        bookmarks = [];

        storage.set("bookmarks", bookmarks);

        renderBookmarks();

        updateStar();

    }

};

// =====================================================
// 28. VIEWPORT CONTROLS
// =====================================================

$("help").onclick = () => {

    const panel = $("helpPanel");

    panel.hidden = !panel.hidden;

    $("help").setAttribute(

        "aria-expanded",

        String(!panel.hidden)

    );

};

$("fullscreen").onclick = async () => {

    try {

        if (document.fullscreenElement) {

            await document.exitFullscreen();

        } else {

            await document.documentElement.requestFullscreen();

        }

    } catch {

        toast("Fullscreen unavailable.");

    }

};

// =====================================================
// 29. KEYBOARD ENGINE
// =====================================================

window.addEventListener("keydown", event => {

    if (

        (event.ctrlKey || event.metaKey) &&

        event.key.toLowerCase() === "l"

    ) {

        event.preventDefault();

        $("address").focus();

        $("address").select();

    }

    if (

        event.altKey &&

        event.key === "ArrowLeft"

    ) {

        event.preventDefault();

        $("back").click();

    }

    if (

        event.altKey &&

        event.key === "ArrowRight"

    ) {

        event.preventDefault();

        $("forward").click();

    }

});

// =====================================================
// 30. NETWORK DIAGNOSTICS
// =====================================================

function updateNetworkStatus() {

    const status = document.querySelector(

        ".topright .live"

    );

    if (!status) return;

    status.textContent = navigator.onLine

        ? "NETWORK AVAILABLE"

        : "OFFLINE MODE";

    status.style.color = navigator.onLine

        ? "#00f2ff"

        : "#ffb347";

}

reactor.on("network", state => {

    updateNetworkStatus();

    if (CONFIG.websocketURL) {

        if (state.online) {

            socket.connect();

        } else {

            socket.disconnect();

        }

    }

    toast(

        state.online

            ? "Network available"

            : "Offline gateway active"

    );

});

// =====================================================
// 31. REAL-TIME CLOCK
// =====================================================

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

// =====================================================
// 32. OPTIMIZED PARTICLE ENGINE
// =====================================================

const canvas = $("kineticCanvas");

const ctx = canvas?.getContext("2d");

let particles = [];

let width = 0;

let height = 0;

let animationID = 0;

const reducedMotion = matchMedia(

    "(prefers-reduced-motion: reduce)"

);

function resizeParticles() {

    if (!ctx) return;

    const ratio = Math.min(

        devicePixelRatio || 1,

        2

    );

    width = Math.max(1, innerWidth);

    height = Math.max(1, innerHeight);

    canvas.width = width * ratio;

    canvas.height = height * ratio;

    ctx.setTransform(

        ratio, 0,

        0, ratio,

        0, 0

    );

    particles = Array.from({

        length: Math.min(

            85,

            Math.floor(width * height / 12500)

        )

    }, () => ({

        x: Math.random() * width,

        y: Math.random() * height,

        vx: (Math.random() - 0.5) * 0.45,

        vy: (Math.random() - 0.5) * 0.45

    }));

}

function animateParticles() {

    animationID = requestAnimationFrame(

        animateParticles

    );

    if (

        document.hidden ||

        reducedMotion.matches ||

        entry().kind !== "home"

    ) return;

    ctx.clearRect(0, 0, width, height);

    ctx.fillStyle = "#00f2ff66";

    for (const particle of particles) {

        particle.x =

            (particle.x + particle.vx + width) % width;

        particle.y =

            (particle.y + particle.vy + height) % height;

        ctx.fillRect(

            particle.x,

            particle.y,

            1.5,

            1.5

        );

    }

    for (let i = 0; i < particles.length; i++) {

        for (let j = i + 1; j < particles.length; j++) {

            const a = particles[i];

            const b = particles[j];

            const distance = Math.hypot(

                a.x - b.x,

                a.y - b.y

            );

            if (distance < 105) {

                ctx.strokeStyle =

                    `rgba(0,242,255,${0.13 * (1 - distance / 105)})`;

                ctx.beginPath();

                ctx.moveTo(a.x, a.y);

                ctx.lineTo(b.x, b.y);

                ctx.stroke();

            }

        }

    }

}

// =====================================================
// 33. OFFLINE BACKEND INITIALIZATION
// =====================================================

async function installOfflineGateway() {

    if (

        !CONFIG.offlineEnabled ||

        !("serviceWorker" in navigator) ||

        !window.isSecureContext

    ) return;

    try {

        // This same script also acts as the service worker.

        const registration =

            await navigator.serviceWorker.register(

                scriptURL

            );

        console.info(

            "TR0 Offline Gateway registered",

            registration.scope

        );

        reactor.emit("gateway", {

            registered: true

        });

    } catch (error) {

        console.warn(

            "Offline gateway unavailable:",

            error

        );

    }

}

// =====================================================
// 34. DEVELOPER CONTROL INTERFACE
// =====================================================

window.TR0 = {

    version: CONFIG.version,

    config: CONFIG,

    reactor,

    socket,

    navigate(address) {

        submit(address);

    },

    clearCache() {

        cache.clear();

        storage.remove("socket-cache");

        toast("Data cache cleared");

    },

    diagnostics() {

        return {

            version: CONFIG.version,

            online: navigator.onLine,

            secureContext: window.isSecureContext,

            serviceWorker:

                "serviceWorker" in navigator,

            offlineControlled:

                Boolean(navigator.serviceWorker?.controller),

            websocketConfigured:

                Boolean(CONFIG.websocketURL),

            websocketConnected:

                socket.socket?.readyState === 1,

            tabs: tabs.length,

            bookmarks: bookmarks.length,

            cachedRecords: cache.records().length,

            cachedSocketMessages: socket.history().length,

            embeddedOnly: CONFIG.embeddedOnly

        };

    }

};

// =====================================================
// 35. MASTER STARTUP ENGINE
// =====================================================

function initialize() {

    document.title = "TR0 NETWORK // PHASE VIII";

    console.info(

        "===================================="

    );

    console.info(

        "TR0 NETWORK " + CONFIG.version

    );

    console.info(

        "Unified browsing engine starting"

    );

    console.info(

        "===================================="

    );

    updateNetworkStatus();

    render();

    if (ctx) {

        resizeParticles();

        window.addEventListener(

            "resize",

            resizeParticles

        );

        animateParticles();

    }

    if (CONFIG.websocketURL) {

        socket.connect();

    }

    installOfflineGateway();

    console.info(

        "TR0 Network initialized",

        window.TR0.diagnostics()

    );

}

initialize();

})();
