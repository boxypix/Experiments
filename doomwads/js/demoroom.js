(() => {
  const STORAGE_KEY = "wadnest.profile";
  const DEFAULT_PROFILE = { name: "Player", avatar: "ava_1" };
  const READY_DELAY_MS = 3000;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function loadProfile() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PROFILE };
      const parsed = JSON.parse(raw);
      return {
        name:
          typeof parsed.name === "string" && parsed.name.trim()
            ? parsed.name.trim().slice(0, 24)
            : DEFAULT_PROFILE.name,
        avatar: /^ava_[1-8]$/.test(parsed.avatar) ? parsed.avatar : DEFAULT_PROFILE.avatar,
      };
    } catch {
      return { ...DEFAULT_PROFILE };
    }
  }

  function saveProfile(profile) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  }

  function avatarSrc(id) {
    return `images/avas/${id}.jpg`;
  }

  const profile = loadProfile();
  let draftAvatar = profile.avatar;

  const els = {
    profileBtn: $("#btn-profile"),
    profileName: $("#profile-name"),
    profileAvatarImg: $("#profile-avatar img"),
    overlayProfile: $("#overlay-profile"),
    fieldName: $("#field-player-name"),
    previewImg: $("#profile-preview img"),
    avatarSelector: $("#avatar-selector"),
    saveProfile: $("#btn-save-profile"),
    roomSelfName: $("#room-self-name"),
    roomSelfAvatarImg: $("#room-self-avatar img"),
    playerSelf: $("#player-self"),
    readyBar: $("#ready-bar"),
    btnReady: $("#btn-im-ready"),
    btnCancelReady: $("#btn-cancel-ready"),
    btnCopyLink: $("#btn-copy-link"),
    fieldGameLink: $("#field-game-link"),
    btnConsole: $("#btn-console"),
    btnCloseConsole: $("#btn-close-console"),
    windowConsole: $("#window-console"),
    consoleLog: $("#console-log"),
    roomLobby: $("#room-lobby"),
    roomStage: $("#room-stage-play"),
    roomCountdown: $("#room-countdown"),
    roomCountdownWrap: $("#room-countdown-wrap"),
    roomGame: $("#room-game"),
    btnFullscreen: $("#btn-fullscreen"),
    windowRoom: $("#window-room"),
    fullscreenTip: $("#fullscreen-tip"),
  };

  let gameStartLocked = false;
  let fullscreenTipTimer = 0;

  /* ——— Console area (reusable for real engine output later) ——— */
  const roomConsole = {
    clear() {
      if (!els.consoleLog) return;
      els.consoleLog.textContent = "";
    },
    write(text) {
      if (!els.consoleLog) return;
      els.consoleLog.textContent += text;
      els.consoleLog.scrollTop = els.consoleLog.scrollHeight;
    },
    writeln(line = "") {
      this.write(`${line}\n`);
    },
    open() {
      if (!els.windowConsole) return;
      els.windowConsole.hidden = false;
    },
    close() {
      if (!els.windowConsole) return;
      els.windowConsole.hidden = true;
    },
  };

  // Demo-only scripted netgame log (swap for real console stream later)
  async function playDemoConsoleScript() {
    const peer =
      $(".ui-room-playerrow[data-player='guest-a'] .ui-room-playerrow__name")
        ?.textContent?.trim()
        .replace(/\s+/g, "") || "Player499";

    const lines = [
      { t: 0, text: "Total players: 2" },
      { t: 400, text: "Selected peer to peer networking mode. (auto)" },
      { t: 900, text: "Exchanging game information." },
      { t: 1400, text: "Exchanging game information" },
      { t: 2000, text: `Found ${peer} (node 1, player 2)` },
      { t: 2600, text: "player 1 of 2 (2 nodes)" },
      { t: 3200, text: "[dp] netgame start consoleplayer=0 players=2" },
      { t: 3600, text: "========================================" },
      { t: 3900, text: "MAP01 - Entryway" },
      {
        t: 4500,
        text: "[zmusic-stub] SoundFont loaded from /soundfonts/uzdoom.sf2 (3299098 bytes)",
      },
      {
        t: 5100,
        text: "OpenAL: AL_EXT_FLOAT32 missing, using F32->S16 fallback for music stream.",
      },
      { t: 5600, text: "phase: running" },
    ];

    roomConsole.clear();
    const start = performance.now();
    for (const line of lines) {
      const wait = line.t - (performance.now() - start);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      roomConsole.writeln(line.text);
    }
  }

  function applyProfileToChrome(p) {
    if (els.profileName) els.profileName.textContent = p.name;
    if (els.profileAvatarImg) {
      els.profileAvatarImg.src = avatarSrc(p.avatar);
      els.profileAvatarImg.dataset.avatar = p.avatar;
    }
    if (els.roomSelfName) els.roomSelfName.textContent = p.name;
    if (els.roomSelfAvatarImg) els.roomSelfAvatarImg.src = avatarSrc(p.avatar);
  }

  function syncProfileForm(p) {
    draftAvatar = p.avatar;
    if (els.fieldName) els.fieldName.value = p.name;
    if (els.previewImg) els.previewImg.src = avatarSrc(p.avatar);
    if (!els.avatarSelector) return;
    $$("[data-avatar]", els.avatarSelector).forEach((btn) => {
      const selected = btn.dataset.avatar === p.avatar;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-selected", selected ? "true" : "false");
    });
  }

  function openOverlay(overlay) {
    overlay.classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeOverlay(overlay) {
    overlay.classList.remove("is-open");
    if (!$$(".ui-overlay.is-open").length) {
      document.body.style.overflow = "";
    }
  }

  function setPlayerState(row, state) {
    if (!row) return;
    row.dataset.state = state;
    const label = $("[data-status-label]", row);
    if (!label) return;
    if (state === "syncing") label.textContent = "Syncing Game Files";
    else label.textContent = "Synced";
  }

  function setProgress(row, pct) {
    const fill = $("[data-bar-fill]", row);
    const text = $("[data-pct]", row);
    const value = Math.max(0, Math.min(100, Math.round(pct)));
    if (fill) fill.style.width = `${value}%`;
    if (text) text.textContent = `${value}%`;
  }

  function animateSync(row, durationMs) {
    return new Promise((resolve) => {
      setPlayerState(row, "syncing");
      setProgress(row, 0);
      const start = performance.now();

      const tick = (now) => {
        const t = Math.min(1, (now - start) / durationMs);
        setProgress(row, t * 100);
        if (t < 1) {
          requestAnimationFrame(tick);
        } else {
          setProgress(row, 100);
          setPlayerState(row, "synced");
          resolve();
        }
      };

      requestAnimationFrame(tick);
    });
  }

  function updatePlayersCount() {
    const label = $("#players-label");
    if (!label) return;
    const visible = $$(".ui-room-playerrow:not(.is-pending)").length;
    label.textContent = `Players (${visible})`;
  }

  let demoConsoleStarted = false;

  function runGuestDemo(row) {
    const joinMs = Number(row.dataset.joinMs) || 0;
    const syncMs = Number(row.dataset.syncMs) || 4000;

    window.setTimeout(() => {
      row.classList.remove("is-pending");
      row.classList.add("is-joining");
      updatePlayersCount();
      setPlayerState(row, "syncing");
      setProgress(row, 0);

      // Kick off doom-style console demo once the first guest appears
      if (!demoConsoleStarted && row.dataset.player === "guest-a") {
        demoConsoleStarted = true;
        playDemoConsoleScript();
      }

      animateSync(row, syncMs).then(() => {
        window.setTimeout(() => {
          setPlayerState(row, "ready");
          maybeStartGame();
        }, READY_DELAY_MS);
      });
    }, joinMs);
  }

  function setSelfReady(ready) {
    if (gameStartLocked) return;
    if (els.readyBar) {
      els.readyBar.classList.toggle("is-ready", ready);
      els.readyBar.dataset.state = ready ? "ready" : "idle";
    }
    setPlayerState(els.playerSelf, ready ? "ready" : "synced");
    if (ready) maybeStartGame();
  }

  function areAllPlayersReady() {
    // Wait until every demo guest has joined, then require all ready
    if ($$(".ui-room-playerrow.is-pending").length) return false;
    const rows = $$(".ui-room-playerrow:not(.is-pending)");
    return rows.length > 0 && rows.every((row) => row.dataset.state === "ready");
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function maybeStartGame() {
    if (gameStartLocked || !areAllPlayersReady()) return;
    gameStartLocked = true;
    await startGameSequence();
  }

  async function startGameSequence() {
    if (els.roomLobby) els.roomLobby.hidden = true;
    if (els.roomStage) els.roomStage.hidden = false;
    if (els.roomGame) els.roomGame.hidden = true;
    if (els.roomCountdownWrap) els.roomCountdownWrap.hidden = false;
    if (els.roomCountdown) els.roomCountdown.textContent = "5";

    if (els.readyBar) {
      els.readyBar.classList.add("is-starting");
      els.readyBar.classList.remove("is-playing");
    }

    for (let n = 5; n >= 1; n -= 1) {
      if (els.roomCountdown) els.roomCountdown.textContent = String(n);
      await waitMs(1000);
    }

    if (els.roomCountdownWrap) els.roomCountdownWrap.hidden = true;
    if (els.roomGame) els.roomGame.hidden = false;

    if (els.readyBar) {
      els.readyBar.classList.remove("is-starting", "is-ready");
      els.readyBar.classList.add("is-playing");
      els.readyBar.dataset.state = "playing";
    }
  }

  async function enterGameFullscreen() {
    const target = els.roomGame || els.roomStage || els.windowRoom;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      }
    } catch {
      /* ignore */
    }
  }

  // Profile
  if (els.profileBtn) {
    els.profileBtn.addEventListener("click", () => {
      syncProfileForm(profile);
      openOverlay(els.overlayProfile);
    });
  }

  $$("[data-close-overlay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-close-overlay");
      const overlay = id ? document.getElementById(id) : null;
      if (overlay) closeOverlay(overlay);
    });
  });

  if (els.overlayProfile) {
    els.overlayProfile.addEventListener("click", (e) => {
      if (e.target === els.overlayProfile) closeOverlay(els.overlayProfile);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.overlayProfile?.classList.contains("is-open")) {
      closeOverlay(els.overlayProfile);
    }
  });

  if (els.avatarSelector) {
    els.avatarSelector.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-avatar]");
      if (!btn) return;
      draftAvatar = btn.dataset.avatar;
      els.previewImg.src = avatarSrc(draftAvatar);
      $$("[data-avatar]", els.avatarSelector).forEach((el) => {
        const selected = el === btn;
        el.classList.toggle("is-selected", selected);
        el.setAttribute("aria-selected", selected ? "true" : "false");
      });
    });
  }

  if (els.saveProfile) {
    els.saveProfile.addEventListener("click", () => {
      const name = els.fieldName.value.trim() || DEFAULT_PROFILE.name;
      profile.name = name.slice(0, 24);
      profile.avatar = draftAvatar;
      saveProfile(profile);
      applyProfileToChrome(profile);
      closeOverlay(els.overlayProfile);
    });
  }

  if (els.fieldName) {
    els.fieldName.addEventListener("keydown", (e) => {
      if (e.key === "Enter") els.saveProfile?.click();
    });
  }

  // Ready toggle
  if (els.btnReady) {
    els.btnReady.addEventListener("click", () => setSelfReady(true));
  }
  if (els.btnCancelReady) {
    els.btnCancelReady.addEventListener("click", () => setSelfReady(false));
  }
  if (els.btnFullscreen) {
    els.btnFullscreen.addEventListener("click", () => enterGameFullscreen());
  }

  function hideFullscreenTip(immediate) {
    if (fullscreenTipTimer) {
      window.clearTimeout(fullscreenTipTimer);
      fullscreenTipTimer = 0;
    }
    if (!els.fullscreenTip) return;
    if (immediate) {
      els.fullscreenTip.classList.remove("is-leaving");
      els.fullscreenTip.hidden = true;
      return;
    }
    els.fullscreenTip.classList.add("is-leaving");
    window.setTimeout(() => {
      if (!els.fullscreenTip) return;
      els.fullscreenTip.hidden = true;
      els.fullscreenTip.classList.remove("is-leaving");
    }, 450);
  }

  function showFullscreenTip() {
    if (!els.fullscreenTip) return;
    if (fullscreenTipTimer) window.clearTimeout(fullscreenTipTimer);
    els.fullscreenTip.classList.remove("is-leaving");
    els.fullscreenTip.hidden = false;
    // reflow so enter state is clean before the leave animation
    void els.fullscreenTip.offsetWidth;
    fullscreenTipTimer = window.setTimeout(() => {
      hideFullscreenTip(false);
      fullscreenTipTimer = 0;
    }, 3000);
  }

  document.addEventListener("fullscreenchange", () => {
    const on = Boolean(document.fullscreenElement);
    if (els.btnFullscreen) {
      els.btnFullscreen.innerHTML = on
        ? `<span class="ui-icon ui-icon--close" aria-hidden="true"></span> Exit Fullscreen`
        : `<span class="ui-icon ui-icon--fullscreen" aria-hidden="true"></span> Enter Fullscreen`;
    }
    if (on) showFullscreenTip();
    else hideFullscreenTip(true);
  });

  if (els.btnConsole) {
    els.btnConsole.addEventListener("click", () => roomConsole.open());
  }
  if (els.btnCloseConsole) {
    els.btnCloseConsole.addEventListener("click", () => roomConsole.close());
  }

  // Copy invite link
  if (els.fieldGameLink) {
    els.fieldGameLink.value = window.location.href;
  }

  if (els.btnCopyLink && els.fieldGameLink) {
    els.btnCopyLink.addEventListener("click", async () => {
      const link = window.location.href;
      els.fieldGameLink.value = link;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(link);
          els.btnCopyLink.textContent = "Copied!";
          window.setTimeout(() => {
            els.btnCopyLink.textContent = "Copy invite link";
          }, 1600);
        } else {
          els.fieldGameLink.select();
        }
      } catch {
        els.fieldGameLink.select();
      }
    });
  }

  // Shared Ready! pulse clock — one timeline for every label
  const READY_PULSE_MS = 1400;
  const tickReadyPulse = (now) => {
    const t = (now % READY_PULSE_MS) / READY_PULSE_MS;
    const wave = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
    document.documentElement.style.setProperty(
      "--ready-pulse-opacity",
      String(1 - wave * 0.65)
    );
    document.documentElement.style.setProperty(
      "--ready-pulse-glow",
      String(wave * 12)
    );
    requestAnimationFrame(tickReadyPulse);
  };
  requestAnimationFrame(tickReadyPulse);

  // Guests join staggered, then sync → ready
  $$(".ui-room-playerrow[data-join-ms]").forEach(runGuestDemo);
  updatePlayersCount();

  applyProfileToChrome(profile);

  // Room background: base + random flash overlays (2–6s gap, 1s fade in/out)
  const roomFlash = $("#room-bg-flash");
  if (roomFlash) {
    const FLASH_ASSETS = [
      "images/bgs/bg_room2.png",
      "images/bgs/bg_room3.png",
      "images/bgs/bg_room4.png",
    ];
    let lastFlashSrc = roomFlash.getAttribute("src");

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const pickFlashSrc = () => {
      if (FLASH_ASSETS.length === 1) return FLASH_ASSETS[0];
      let next = FLASH_ASSETS[Math.floor(Math.random() * FLASH_ASSETS.length)];
      while (next === lastFlashSrc) {
        next = FLASH_ASSETS[Math.floor(Math.random() * FLASH_ASSETS.length)];
      }
      lastFlashSrc = next;
      return next;
    };

    const preload = (src) =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = src;
      });

    const runFlashLoop = async () => {
      let first = true;
      while (true) {
        if (!first) {
          await wait(2000 + Math.random() * 4000);
        }
        first = false;

        const src = pickFlashSrc();
        await preload(src);
        roomFlash.src = src;

        roomFlash.classList.remove("is-flashing");
        void roomFlash.offsetWidth;
        roomFlash.classList.add("is-flashing");

        await new Promise((resolve) => {
          const done = () => {
            roomFlash.removeEventListener("animationend", done);
            resolve();
          };
          roomFlash.addEventListener("animationend", done);
        });

        roomFlash.classList.remove("is-flashing");
      }
    };

    runFlashLoop();
  }
})();
