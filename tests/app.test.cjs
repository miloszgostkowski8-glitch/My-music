"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(projectRoot, "index.html"), "utf8");
const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
const serviceWorkerSource = fs.readFileSync(
  path.join(projectRoot, "service-worker.js"),
  "utf8",
);

assert.ok(inlineScript, "index.html must contain its application script");

class FakeElement {
  constructor(id = "") {
    this.id = id;
    this.value = "";
    this.files = [];
    this.textContent = "";
    this.children = [];
    this.className = "";
    this.title = "";
    this.style = { setProperty() {} };
    this.classList = {
      values: new Set(),
      add: (...names) => names.forEach(name => this.classList.values.add(name)),
      remove: (...names) => names.forEach(name => this.classList.values.delete(name)),
      toggle: (name, force) => {
        const shouldAdd = force === undefined
          ? !this.classList.values.has(name)
          : Boolean(force);
        if (shouldAdd) this.classList.values.add(name);
        else this.classList.values.delete(name);
        return shouldAdd;
      },
    };
    this._innerHTML = "";
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    if (this._innerHTML === "") this.children = [];
  }

  append(...items) {
    this.children.push(...items);
  }

  appendChild(item) {
    this.children.push(item);
    return item;
  }

  setAttribute(name, value) {
    this[name] = String(value);
  }
}

function createFakeIndexedDB() {
  const records = new Map();
  const failures = { put: false, get: false, delete: false };
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    close() {},
    transaction() {
      const transaction = {};
      const store = {
        put(value, key) {
          queueMicrotask(() => {
            if (failures.put) {
              failures.put = false;
              transaction.error = new Error("simulated put failure");
              transaction.onerror?.();
              transaction.onabort?.();
              return;
            }
            records.set(key, value);
            transaction.oncomplete?.();
          });
        },
        get(key) {
          const request = {};
          queueMicrotask(() => {
            if (failures.get) {
              failures.get = false;
              request.error = new Error("simulated get failure");
              transaction.error = request.error;
              request.onerror?.();
              transaction.onerror?.();
              transaction.onabort?.();
              return;
            }
            request.result = records.get(key);
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        },
        delete(key) {
          queueMicrotask(() => {
            if (failures.delete) {
              failures.delete = false;
              transaction.error = new Error("simulated delete failure");
              transaction.onerror?.();
              transaction.onabort?.();
              return;
            }
            records.delete(key);
            transaction.oncomplete?.();
          });
        },
      };
      transaction.objectStore = () => store;
      return transaction;
    },
  };

  return {
    records,
    failures,
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };
}

function createAppHarness(initialStorage = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const alerts = [];
  const audioInstances = [];
  const fetchCalls = [];
  const openedWindows = [];
  const elements = new Map();
  const indexedDB = createFakeIndexedDB();
  const controls = {
    failNextStorageWrite: false,
    confirmResult: true,
    fetchImpl: null,
    fetchCalls,
    openedWindows,
  };

  const localStorage = {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      if (controls.failNextStorageWrite && key === "mymusic") {
        controls.failNextStorageWrite = false;
        throw new Error("simulated localStorage failure");
      }
      storage.set(key, String(value));
    },
    removeItem(key) { storage.delete(key); },
  };

  const document = {
    body: new FakeElement("body"),
    documentElement: new FakeElement("html"),
    head: new FakeElement("head"),
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new FakeElement(id));
      return elements.get(id);
    },
    createElement(tagName) {
      const element = new FakeElement();
      element.tagName = tagName.toUpperCase();
      return element;
    },
  };

  for (const id of [
    "countdownTimer", "splashScreen", "themeGrid", "themeOverlay", "songUrl",
    "mp3File", "onlineInput", "onlineResults", "youtubeApiKeyInput", "youtubeApiKeyStatus",
    "searchInput", "songList", "totalCount", "favCount",
    "allFilter", "favFilter", "playerScreen", "nowPlaying", "playerArtist",
    "recordTitle", "record", "mediaFrame", "playPauseButton",
  ]) {
    document.getElementById(id);
  }

  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.paused = true;
      audioInstances.push(this);
    }
    play() {
      this.paused = false;
      this.onplay?.();
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.onpause?.();
    }
  }

  const windowListeners = new Map();
  const context = vm.createContext({
    alert: message => alerts.push(String(message)),
    confirm: () => controls.confirmResult,
    console,
    document,
    fetch: async (url, options) => {
      fetchCalls.push({ url: String(url), options });
      if (controls.fetchImpl) return controls.fetchImpl(url, options);
      return {
        ok: true,
        json: async () => ({ title: "Testowy utwór", author_name: "Testowy wykonawca" }),
      };
    },
    indexedDB,
    localStorage,
    location: { origin: "http://localhost:5179" },
    navigator: { serviceWorker: { register: async () => ({}) } },
    setInterval: () => 1,
    setTimeout: () => 1,
    window: {
      indexedDB,
      addEventListener: (name, callback) => windowListeners.set(name, callback),
      open: (...args) => openedWindows.push(args),
    },
    URL,
    URLSearchParams,
    Audio: FakeAudio,
  });

  vm.runInContext(inlineScript, context, { filename: "index.html inline script" });

  return {
    context,
    elements,
    alerts,
    audioInstances,
    indexedDB,
    storage,
    controls,
    fetchCalls,
    openedWindows,
    async ready() {
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

function setSongs(context, songs) {
  context.__testSongs = songs;
  vm.runInContext("songs = __testSongs", context);
  delete context.__testSongs;
}

function makeFile(name = "sample.mp3") {
  const file = new Blob(["fake mp3 bytes"], { type: "audio/mpeg" });
  Object.defineProperty(file, "name", { value: name });
  return file;
}

function createServiceWorkerHarness(fetchImpl = async () => {
  throw new Error("offline");
}) {
  const handlers = new Map();
  const cacheEntries = new Map();
  const addedFiles = [];
  const deletedCaches = [];
  let skipWaitingCalled = false;
  let claimCalled = false;

  const cache = {
    async addAll(files) {
      addedFiles.push(...files);
      for (const file of files) cacheEntries.set(file, new Response(`cached:${file}`));
    },
    async put(key, response) {
      cacheEntries.set(typeof key === "string" ? key : key.url, response);
    },
  };

  const caches = {
    async open() { return cache; },
    async match(key) {
      return cacheEntries.get(typeof key === "string" ? key : key.url);
    },
    async keys() { return ["my-music-v4", "unrelated-cache"]; },
    async delete(key) { deletedCaches.push(key); return true; },
  };

  const self = {
    location: new URL("https://example.test/My-music/service-worker.js"),
    clients: { claim: async () => { claimCalled = true; } },
    addEventListener(name, callback) { handlers.set(name, callback); },
    skipWaiting: async () => { skipWaitingCalled = true; },
  };

  vm.runInNewContext(serviceWorkerSource, {
    caches,
    fetch: fetchImpl,
    self,
    URL,
  }, { filename: "service-worker.js" });

  return {
    handlers,
    caches,
    cacheEntries,
    addedFiles,
    deletedCaches,
    get skipWaitingCalled() { return skipWaitingCalled; },
    get claimCalled() { return claimCalled; },
  };
}

test("IndexedDB audio supports write, read and delete", async () => {
  const app = createAppHarness();
  await app.ready();
  const file = makeFile();

  await app.context.saveAudio("audio-1", file);
  assert.equal(await app.context.getAudio("audio-1"), file);
  await app.context.deleteAudio("audio-1");
  assert.equal(await app.context.getAudio("audio-1"), undefined);
});

test("MP3 save failure leaves no library item", async () => {
  const app = createAppHarness();
  await app.ready();
  app.indexedDB.failures.put = true;
  app.elements.get("mp3File").files = [makeFile()];

  await app.context.addMP3();

  assert.equal(vm.runInContext("songs.length", app.context), 0);
  assert.equal(app.indexedDB.records.size, 0);
  assert.ok(app.alerts.some(message => message.includes("Nie udało się zapisać pliku audio")));
});

test("MP3 can be added and the player toggles pause and resume", async () => {
  const app = createAppHarness();
  await app.ready();
  app.elements.get("mp3File").files = [makeFile()];

  await app.context.addMP3();
  const id = vm.runInContext("songs[0].id", app.context);
  assert.equal(JSON.parse(app.storage.get("mymusic")).length, 1);

  await app.context.playSong(id);
  assert.equal(app.audioInstances.length, 1);
  assert.equal(app.audioInstances[0].paused, false);

  app.context.togglePlayback();
  assert.equal(app.audioInstances[0].paused, true);
  app.context.togglePlayback();
  assert.equal(app.audioInstances[0].paused, false);
  app.context.closePlayer();
});

test("MP3 is rolled back when library metadata cannot be saved", async () => {
  const app = createAppHarness();
  await app.ready();
  app.controls.failNextStorageWrite = true;
  app.elements.get("mp3File").files = [makeFile()];

  await app.context.addMP3();

  assert.equal(vm.runInContext("songs.length", app.context), 0);
  assert.equal(app.indexedDB.records.size, 0);
  assert.equal(app.storage.has("mymusic"), false);
});

test("failed MP3 removal keeps the song and its audio", async () => {
  const app = createAppHarness();
  await app.ready();
  const file = makeFile();
  const song = { id: "audio-2", title: "Keep me", type: "mp3", favorite: false };
  await app.context.saveAudio(song.id, file);
  setSongs(app.context, [song]);
  app.context.saveSongs();
  app.indexedDB.failures.delete = true;

  await app.context.removeSong(song.id);

  assert.equal(vm.runInContext("songs.length", app.context), 1);
  assert.equal(await app.context.getAudio(song.id), file);
  assert.equal(JSON.parse(app.storage.get("mymusic")).length, 1);
  assert.ok(app.alerts.some(message => message.includes("bezpiecznie usunąć")));
});

test("MP3 removal restores audio if metadata persistence fails", async () => {
  const app = createAppHarness();
  await app.ready();
  const file = makeFile();
  const song = { id: "audio-3", title: "Restore me", type: "mp3", favorite: false };
  await app.context.saveAudio(song.id, file);
  setSongs(app.context, [song]);
  app.context.saveSongs();
  app.controls.failNextStorageWrite = true;

  await app.context.removeSong(song.id);

  assert.equal(vm.runInContext("songs.length", app.context), 1);
  assert.equal(await app.context.getAudio(song.id), file);
  assert.equal(JSON.parse(app.storage.get("mymusic")).length, 1);
});

test("successful MP3 removal clears metadata and IndexedDB", async () => {
  const app = createAppHarness();
  await app.ready();
  const song = { id: "audio-4", title: "Remove me", type: "mp3", favorite: false };
  await app.context.saveAudio(song.id, makeFile());
  setSongs(app.context, [song]);
  app.context.saveSongs();

  await app.context.removeSong(song.id);

  assert.equal(vm.runInContext("songs.length", app.context), 0);
  assert.equal(await app.context.getAudio(song.id), undefined);
  assert.deepEqual(JSON.parse(app.storage.get("mymusic")), []);
});

test("YouTube links add once and favorites persist", async () => {
  const app = createAppHarness();
  await app.ready();
  const input = app.elements.get("songUrl");
  input.value = "https://www.youtube.com/watch?v=AbCdEf12345";

  await app.context.addFromLink();
  assert.equal(vm.runInContext("songs.length", app.context), 1);
  assert.equal(JSON.parse(app.storage.get("mymusic"))[0].title, "Testowy utwór");

  const id = vm.runInContext("songs[0].id", app.context);
  app.context.toggleFavorite(id);
  assert.equal(JSON.parse(app.storage.get("mymusic"))[0].favorite, true);

  input.value = "https://www.youtube.com/watch?v=AbCdEf12345";
  await app.context.addFromLink();
  assert.equal(vm.runInContext("songs.length", app.context), 1);
});

test("YouTube API key is stored locally and can be removed", async () => {
  const app = createAppHarness();
  await app.ready();
  app.elements.get("youtubeApiKeyInput").value = "restricted-test-key";

  assert.equal(app.context.saveYouTubeApiKey(), true);
  assert.equal(app.storage.get("mymusic-youtube-api-key"), "restricted-test-key");
  assert.equal(app.elements.get("youtubeApiKeyInput").value, "");
  assert.match(app.elements.get("youtubeApiKeyStatus").textContent, /zapisany lokalnie/i);

  app.context.clearYouTubeApiKey();
  assert.equal(app.storage.has("mymusic-youtube-api-key"), false);
});

test("online YouTube search stays in the app and plays a selected result in its player", async () => {
  const app = createAppHarness();
  await app.ready();
  app.context.localStorage.setItem("mymusic-youtube-api-key", "restricted-test-key");
  app.controls.fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      items: [{
        id: { videoId: "AbCdEf12345" },
        snippet: {
          title: "Found in app",
          channelTitle: "Sample artist",
          thumbnails: { medium: { url: "https://i.ytimg.com/vi/AbCdEf12345/mqdefault.jpg" } },
        },
      }],
    }),
  });
  app.elements.get("onlineInput").value = "Sample song";

  await app.context.onlineSearch();

  assert.equal(app.fetchCalls.length, 1);
  const request = app.fetchCalls[0];
  const requestUrl = new URL(request.url);
  assert.equal(requestUrl.hostname, "www.googleapis.com");
  assert.equal(requestUrl.pathname, "/youtube/v3/search");
  assert.equal(requestUrl.searchParams.get("q"), "Sample song");
  assert.equal(requestUrl.searchParams.get("videoEmbeddable"), "true");
  assert.equal(request.options.headers["X-Goog-Api-Key"], "restricted-test-key");
  assert.equal(app.openedWindows.length, 0);

  const row = app.elements.get("onlineResults").children[0];
  assert.equal(row.children[1].children[0].textContent, "Found in app");
  await row.children[2].children[0].onclick();
  const savedSong = JSON.parse(app.storage.get("mymusic"))[0];
  assert.equal(savedSong.videoId, "AbCdEf12345");
  assert.equal(vm.runInContext("currentSongId", app.context), savedSong.id);
  assert.match(app.elements.get("mediaFrame").innerHTML, /youtube-nocookie\.com\/embed\/AbCdEf12345/);
  assert.equal(app.openedWindows.length, 0);
});

test("online YouTube search explains when no API key is configured", async () => {
  const app = createAppHarness();
  await app.ready();
  app.elements.get("onlineInput").value = "Sample song";

  await app.context.onlineSearch();

  assert.equal(app.fetchCalls.length, 0);
  assert.equal(app.openedWindows.length, 0);
  assert.match(app.elements.get("onlineResults").children[0].textContent, /klucz YouTube Data API/i);
});

test("online YouTube search displays API errors without leaving the app", async () => {
  const app = createAppHarness();
  await app.ready();
  app.context.localStorage.setItem("mymusic-youtube-api-key", "restricted-test-key");
  app.controls.fetchImpl = async () => ({
    ok: false,
    status: 403,
    json: async () => ({ error: { message: "API key is not authorized" } }),
  });
  app.elements.get("onlineInput").value = "Sample song";

  await app.context.onlineSearch();

  assert.match(app.elements.get("onlineResults").children[0].textContent, /API key is not authorized/);
  assert.equal(app.openedWindows.length, 0);
});

test("existing library and theme preferences are loaded without replacing the legacy keys", async () => {
  const savedSongs = JSON.stringify([{ id: "legacy-1", title: "Saved", type: "youtube", favorite: true }]);
  const app = createAppHarness({ mymusic: savedSongs, "mymusic-theme": "gta6" });
  await app.ready();

  assert.equal(vm.runInContext("songs.length", app.context), 1);
  assert.equal(vm.runInContext("songs[0].id", app.context), "legacy-1");
  assert.equal(app.storage.get("mymusic"), savedSongs);
  assert.equal(app.storage.get("mymusic-theme"), "gta6");
  assert.equal(vm.runInContext("Object.keys(themes).length", app.context), 100);
  assert.equal(vm.runInContext('themes.gta6.name', app.context), "GTA 6 • LIMITED EDITION");
});

test("playlist edits, favorites, queue and data survive app reload", async () => {
  const app = createAppHarness();
  await app.ready();
  setSongs(app.context, [
    { id: "song-b", title: "Beta", type: "youtube" },
    { id: "song-a", title: "Alpha", type: "youtube" },
  ]);
  app.context.saveSongs();

  assert.equal(app.context.createPlaylist(" Mix "), true);
  const playlistId = vm.runInContext("playlists[0].id", app.context);
  app.context.addSongToPlaylist("song-b", playlistId);
  app.context.addSongToPlaylist("song-a", playlistId);
  app.context.togglePlaylistFavorite(playlistId);
  app.context.sortPlaylist(playlistId);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("playlists[0].songIds", app.context))), ["song-a", "song-b"]);
  app.context.movePlaylistSong(playlistId, 0, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("playlists[0].songIds", app.context))), ["song-b", "song-a"]);
  app.context.playPlaylist(playlistId);
  assert.deepEqual(JSON.parse(app.storage.get("mymusic-queue")), ["song-b", "song-a"]);

  const reloaded = createAppHarness(Object.fromEntries(app.storage));
  await reloaded.ready();
  assert.equal(vm.runInContext("playlists.length", reloaded.context), 1);
  assert.equal(vm.runInContext("playlists[0].favorite", reloaded.context), true);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("playlists[0].songIds", reloaded.context))), ["song-b", "song-a"]);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("queueSongIds", reloaded.context))), ["song-b", "song-a"]);

  reloaded.context.removeSongFromPlaylist(playlistId, "song-b");
  reloaded.context.deletePlaylist(playlistId);
  assert.deepEqual(JSON.parse(reloaded.storage.get("mymusic-playlists")), []);
});

test("Spotify uses its official embed controller and keeps playback metadata", async () => {
  const app = createAppHarness();
  await app.ready();
  const calls = [];
  const listeners = new Map();
  app.context.window.SpotifyIframeApi = {
    createController(element, options, ready) {
      assert.equal(element.id, "spotifyEmbed");
      assert.equal(options.uri, "spotify:track:1234567890123456789012");
      const controller = {
        addListener: (name, callback) => listeners.set(name, callback),
        play: () => { calls.push("play"); },
        pause: () => { calls.push("pause"); },
        togglePlay: () => { calls.push("toggle"); },
        seek: position => calls.push(`seek:${position}`),
        destroy() {},
      };
      ready(controller);
    },
  };
  setSongs(app.context, [{
    id: "spotify-1",
    title: "Spotify track",
    artist: "Artist",
    type: "spotify",
    spotify: { type: "track", id: "1234567890123456789012" },
  }]);

  await app.context.playSong("spotify-1");
  await app.ready();
  listeners.get("playback_started")();
  listeners.get("playback_update")({ data: { position: 10000, duration: 180000, isPaused: false } });
  app.context.pausePlayback();
  app.context.togglePlayback();
  app.context.seekCurrent(30);

  assert.deepEqual(calls, ["play", "pause", "toggle", "seek:30"]);
  assert.equal(JSON.parse(app.storage.get("mymusic-stats")).totalPlays, 1);
  assert.equal(app.storage.get("mymusic-last-track"), "spotify-1");
  assert.equal(app.elements.get("durationTime").textContent, "3:00");
});

test("YouTube iframe enables API control and sends pause/play commands", async () => {
  const app = createAppHarness();
  await app.ready();
  const states = { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0 };
  const commands = [];
  app.context.window.YT = {
    PlayerState: states,
    Player: class {
      constructor(_id, options) {
        this.options = options;
        options.events.onReady({ target: this });
      }
      playVideo() {
        commands.push("playVideo");
        this.options.events.onStateChange({ data: states.PLAYING });
      }
      pauseVideo() {
        commands.push("pauseVideo");
        this.options.events.onStateChange({ data: states.PAUSED });
      }
      setVolume() {}
      getCurrentTime() { return 0; }
      getDuration() { return 120; }
      destroy() {}
    },
  };
  setSongs(app.context, [{
    id: "youtube-1",
    title: "Video",
    artist: "Channel",
    type: "youtube",
    videoId: "AbCdEf12345",
  }]);

  await app.context.playSong("youtube-1");
  const iframeHtml = app.elements.get("mediaFrame").innerHTML;
  const src = iframeHtml.match(/src="([^"]+)"/)?.[1];
  assert.ok(src, "YouTube iframe should have a source URL");
  const iframeUrl = new URL(src);
  assert.equal(iframeUrl.hostname, "www.youtube-nocookie.com");
  assert.equal(iframeUrl.pathname, "/embed/AbCdEf12345");
  assert.equal(iframeUrl.searchParams.get("enablejsapi"), "1");
  assert.equal(iframeUrl.searchParams.get("origin"), "http://localhost:5179");

  await app.ready();
  app.context.togglePlayback();
  app.context.togglePlayback();
  assert.deepEqual(commands, ["playVideo", "pauseVideo"]);
});

test("service worker precache references existing project files", () => {
  const match = serviceWorkerSource.match(/const FILES = \[([\s\S]*?)\];/);
  assert.ok(match, "service worker should declare precache files");
  const files = [...match[1].matchAll(/"([^"]+)"/g)].map(entry => entry[1]);
  assert.deepEqual(files, ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png"]);
  for (const file of files.filter(item => item !== "./")) {
    assert.ok(fs.existsSync(path.join(projectRoot, file)), `${file} should exist`);
  }
  assert.doesNotMatch(serviceWorkerSource, /icon\.svg/);
});

test("service worker installs cache and provides offline navigation fallback", async () => {
  const serviceWorker = createServiceWorkerHarness();
  const installWaits = [];
  serviceWorker.handlers.get("install")({ waitUntil: promise => installWaits.push(promise) });
  await Promise.all(installWaits);
  assert.equal(serviceWorker.skipWaitingCalled, true);
  assert.deepEqual(serviceWorker.addedFiles, ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png"]);

  const cachedPage = new Response("offline copy");
  serviceWorker.cacheEntries.set("./index.html", cachedPage);
  const waits = [];
  let responsePromise;
  serviceWorker.handlers.get("fetch")({
    request: { method: "GET", mode: "navigate", url: "https://example.test/My-music/" },
    respondWith: promise => { responsePromise = promise; },
    waitUntil: promise => waits.push(promise),
  });
  const response = await responsePromise;
  assert.equal(await response.text(), "offline copy");
});

test("core application and manifest JavaScript parse cleanly", () => {
  assert.doesNotThrow(() => new vm.Script(inlineScript, { filename: "index.html inline script" }));
  assert.doesNotThrow(() => new vm.Script(serviceWorkerSource, { filename: "service-worker.js" }));
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(projectRoot, "manifest.json"), "utf8")));
});
