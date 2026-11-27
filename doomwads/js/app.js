(() => {
  const STORAGE_KEY = "wadnest.profile";
  const DEFAULT_PROFILE = { name: "Player", avatar: "ava_1" };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function loadProfile() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PROFILE };
      const parsed = JSON.parse(raw);
      return {
        name: typeof parsed.name === "string" && parsed.name.trim()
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

  const MODE_IMAGES = {
    coop: "images/ui_grid_pics_coop.png",
    deathmatch: "images/ui_grid_pics_dm.png",
    single: "images/ui_grid_pics_signle.png",
  };

  const MODE_LABELS = {
    coop: "Co-op — Play Together",
    deathmatch: "Deathmatch — Fight Friends",
    single: "Single-player — Play Solo",
  };

  const PRESET_HINTS = {
    doom2: "Game files are downloaded once and saved on your device. 1 file · 14 MB download",
    freedoom: "Game files are downloaded once and saved on your device. 1 file · 8 MB download",
    heretic: "Game files are downloaded once and saved on your device. 1 file · 8 MB download",
  };

  const els = {
    logo: $("#btn-logo"),
    profileBtn: $("#btn-profile"),
    profileName: $("#profile-name"),
    profileAvatarImg: $("#profile-avatar img"),
    overlayProfile: $("#overlay-profile"),
    overlayAddwad: $("#overlay-addwad"),
    overlayCreategame: $("#overlay-creategame"),
    fieldName: $("#field-player-name"),
    previewImg: $("#profile-preview img"),
    avatarSelector: $("#avatar-selector"),
    saveProfile: $("#btn-save-profile"),
    addWad: $("#btn-add-wad"),
    pasteUrl: $("#btn-paste-url"),
    fieldWadUrl: $("#field-wad-url"),
    saveWad: $("#btn-save-wad"),
    mainPage: $("#main-page"),
    createModePic: $("#creategame-mode-pic"),
    createAvatarImg: $("#creategame-avatar img"),
    createName: $("#field-creategame-name"),
    createRoom: $("#btn-create-room"),
    presetHint: $("#creategame-preset-hint"),
  };

  function applyProfileToChrome(p) {
    els.profileName.textContent = p.name;
    els.profileAvatarImg.src = avatarSrc(p.avatar);
    els.profileAvatarImg.dataset.avatar = p.avatar;
  }

  function syncProfileForm(p) {
    draftAvatar = p.avatar;
    els.fieldName.value = p.name;
    els.previewImg.src = avatarSrc(p.avatar);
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
    closeAllDropdowns();
  }

  function closeAllOverlays() {
    $$(".ui-overlay.is-open").forEach(closeOverlay);
  }

  function closeAllDropdowns(except) {
    $$(".ui-dropdown.is-open").forEach((dropdown) => {
      if (except && dropdown === except) return;
      dropdown.classList.remove("is-open");
      const trigger = dropdown.querySelector(".ui-field--control");
      const menu =
        dropdown.querySelector(".ui-dropdownmenu") ||
        document.querySelector(`.ui-dropdownmenu[data-dropdown-host="${dropdown.dataset.dropdown}"]`);
      if (trigger) trigger.setAttribute("aria-expanded", "false");
      if (menu) {
        menu.hidden = true;
        menu.style.display = "none";
        menu.style.left = "";
        menu.style.top = "";
        menu.style.width = "";
        // Return menu to its dropdown host
        if (menu.parentElement !== dropdown) {
          dropdown.appendChild(menu);
        }
      }
    });
  }

  function positionDropdownMenu(dropdown) {
    const trigger = dropdown.querySelector(".ui-field--control");
    let menu = dropdown.querySelector(".ui-dropdownmenu");
    if (!trigger) return;

    // Portal to body so z-order is above overlays/blur/overflow
    if (!menu) {
      menu = document.querySelector(
        `.ui-dropdownmenu[data-dropdown-host="${dropdown.dataset.dropdown}"]`
      );
    }
    if (!menu) return;

    if (dropdown.dataset.dropdown) {
      menu.dataset.dropdownHost = dropdown.dataset.dropdown;
    }
    if (menu.parentElement !== document.body) {
      document.body.appendChild(menu);
    }

    const rect = trigger.getBoundingClientRect();
    const gap = 4;

    menu.hidden = false;
    menu.style.display = "block";
    menu.style.position = "fixed";
    menu.style.zIndex = "9999";
    menu.style.boxSizing = "border-box";
    menu.style.width = `${rect.width}px`;
    menu.style.left = `${rect.left}px`;
    menu.style.right = "auto";
    menu.style.top = `${rect.bottom + gap}px`;

    // Flip up only if it would go off-screen
    const menuHeight = menu.getBoundingClientRect().height;
    const spaceBelow = window.innerHeight - rect.bottom - gap;
    if (menuHeight > spaceBelow && rect.top > spaceBelow) {
      menu.style.top = `${rect.top - menuHeight - gap}px`;
    }
  }

  function setDropdownValue(dropdown, optionBtn) {
    const label = dropdown.querySelector("[data-dropdown-label]");
    const options = $$(".ui-dropdownmenu__option", dropdown);
    options.forEach((opt) => {
      const selected = opt === optionBtn;
      opt.setAttribute("aria-selected", selected ? "true" : "false");
      opt.classList.toggle("is-active", selected);
    });

    if (label) {
      const html = optionBtn.getAttribute("data-label-html");
      if (html) label.innerHTML = html;
      else label.textContent = optionBtn.textContent.trim();
    }

    const name = dropdown.dataset.dropdown;
    const value = optionBtn.dataset.value;

    if (name === "mode") {
      const image = optionBtn.dataset.image || MODE_IMAGES[value];
      if (els.createModePic && image) els.createModePic.src = image;
    }

    if (name === "preset" && els.presetHint) {
      els.presetHint.textContent = PRESET_HINTS[value] || PRESET_HINTS.doom2;
    }
  }

  function selectDropdownByValue(name, value) {
    const dropdown = $(`.ui-dropdown[data-dropdown="${name}"]`);
    if (!dropdown) return;
    const option = $(`.ui-dropdownmenu__option[data-value="${value}"]`, dropdown);
    if (option) setDropdownValue(dropdown, option);
  }

  function syncCreateGameFromProfile() {
    if (els.createName) els.createName.value = profile.name;
    if (els.createAvatarImg) {
      els.createAvatarImg.src = avatarSrc(profile.avatar);
    }
  }

  function openCreateGame(mode = "coop") {
    syncCreateGameFromProfile();
    selectDropdownByValue("mode", MODE_LABELS[mode] ? mode : "coop");
    openOverlay(els.overlayCreategame);
  }

  // Logo → home (close overlays, scroll top)
  els.logo.addEventListener("click", () => {
    closeAllOverlays();
    window.scrollTo({ top: 0, behavior: "smooth" });
    els.mainPage?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  // Profile block → window_profile
  els.profileBtn.addEventListener("click", () => {
    syncProfileForm(profile);
    openOverlay(els.overlayProfile);
    els.fieldName.focus();
    els.fieldName.select();
  });

  // Add WAD → window_addwad
  els.addWad.addEventListener("click", () => {
    els.fieldWadUrl.value = "";
    openOverlay(els.overlayAddwad);
    els.fieldWadUrl.focus();
  });

  // Close buttons + backdrop click
  $$("[data-close-overlay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-close-overlay");
      closeOverlay(document.getElementById(id));
    });
  });

  $$(".ui-overlay").forEach((overlay) => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeOverlay(overlay);
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($$(".ui-dropdown.is-open").length) {
      closeAllDropdowns();
      return;
    }
    closeAllOverlays();
  });

  // Avatar pick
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

  // Save profile → cache
  els.saveProfile.addEventListener("click", () => {
    const name = els.fieldName.value.trim() || DEFAULT_PROFILE.name;
    profile.name = name.slice(0, 24);
    profile.avatar = draftAvatar;
    saveProfile(profile);
    applyProfileToChrome(profile);
    syncCreateGameFromProfile();
    closeOverlay(els.overlayProfile);
  });

  // Create game from cards
  $$("[data-open-creategame]").forEach((el) => {
    const open = () => openCreateGame(el.dataset.mode || "coop");
    el.addEventListener("click", open);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });

  function commitPlayerNameFromField(input) {
    if (!input) return;
    const name = input.value.trim() || DEFAULT_PROFILE.name;
    const next = name.slice(0, 24);
    input.value = next;
    if (profile.name === next) return;
    profile.name = next;
    saveProfile(profile);
    applyProfileToChrome(profile);
    if (els.fieldName && els.fieldName !== input) els.fieldName.value = next;
    if (els.createName && els.createName !== input) els.createName.value = next;
  }

  if (els.createName) {
    els.createName.addEventListener("blur", () => {
      commitPlayerNameFromField(els.createName);
    });
  }

  if (els.createRoom) {
    els.createRoom.addEventListener("click", () => {
      commitPlayerNameFromField(els.createName);
      closeOverlay(els.overlayCreategame);
      window.open("demoroom.html", "_blank", "noopener,noreferrer");
    });
  }

  function bindDropdownMenuGuards(menu) {
    if (menu.dataset.scrollGuard === "1") return;
    menu.dataset.scrollGuard = "1";

    // Keep wheel/trackpad scroll inside the menu — don't chain to page/window
    menu.addEventListener(
      "wheel",
      (e) => {
        e.stopPropagation();
        const { scrollTop, scrollHeight, clientHeight } = menu;
        const atTop = scrollTop <= 0;
        const atBottom = scrollTop + clientHeight >= scrollHeight - 1;
        if ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    menu.addEventListener(
      "touchmove",
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );
  }

  // Dropdown menus (fixed so they don't expand page/window scroll)
  $$(".ui-dropdown").forEach((dropdown) => {
    const trigger = dropdown.querySelector(".ui-field--control");
    const menu = dropdown.querySelector(".ui-dropdownmenu");
    if (!trigger || !menu) return;

    bindDropdownMenuGuards(menu);

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !dropdown.classList.contains("is-open");
      closeAllDropdowns();
      if (willOpen) {
        dropdown.classList.add("is-open");
        trigger.setAttribute("aria-expanded", "true");
        positionDropdownMenu(dropdown);
      }
    });

    // Options may be portaled to body — bind via event delegation on menu
    menu.addEventListener("click", (e) => {
      const option = e.target.closest(".ui-dropdownmenu__option");
      if (!option) return;
      e.stopPropagation();
      setDropdownValue(dropdown, option);
      closeAllDropdowns();
    });
  });

  document.addEventListener("click", (e) => {
    if (e.target.closest(".ui-dropdownmenu")) return;
    if (e.target.closest(".ui-dropdown .ui-field--control")) return;
    closeAllDropdowns();
  });
  window.addEventListener("resize", () => closeAllDropdowns());
  // Close when underlying page scrolls — never when scrolling the menu itself
  window.addEventListener(
    "scroll",
    (e) => {
      if (!$$(".ui-dropdown.is-open").length) return;
      const t = e.target;
      if (t && t.closest && t.closest(".ui-dropdownmenu")) return;
      if (t && t.classList && t.classList.contains("ui-dropdownmenu")) return;
      closeAllDropdowns();
    },
    true
  );

  els.fieldName.addEventListener("keydown", (e) => {
    if (e.key === "Enter") els.saveProfile.click();
  });

  // Paste URL helper
  els.pasteUrl.addEventListener("click", async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text) els.fieldWadUrl.value = text.trim();
      }
    } catch {
      els.fieldWadUrl.focus();
    }
  });

  els.saveWad.addEventListener("click", () => {
    // Frontend stub — no engine yet
    closeOverlay(els.overlayAddwad);
  });

  applyProfileToChrome(profile);

  // Guide tips rotator — every 8s, fade-out then fade-in
  const guideRoot = $("#guide-tips");
  if (guideRoot) {
    const tips = $$(".guide__tip", guideRoot);
    let tipIndex = 0;
    const GUIDE_HOLD_MS = 8000;
    const GUIDE_FADE_MS = 550;

    if (tips.length > 1) {
      setInterval(() => {
        const current = tips[tipIndex];
        current.classList.remove("is-active");

        window.setTimeout(() => {
          tipIndex = (tipIndex + 1) % tips.length;
          tips[tipIndex].classList.add("is-active");
        }, GUIDE_FADE_MS);
      }, GUIDE_HOLD_MS);
    }
  }

  // Background slideshow — fade + slow Ken Burns zoom
  const bgRoot = $("#bg-slideshow");
  if (bgRoot) {
    const slides = $$(".bg-slide", bgRoot);
    let bgIndex = 0;
    const HOLD_MS = 6000;
    const FADE_MS = 2800;

    const restartZoom = (slide) => {
      const img = slide.querySelector("img");
      if (!img) return;
      img.style.animation = "none";
      void img.offsetWidth;
      img.style.animation = "";
    };

    setInterval(() => {
      const current = slides[bgIndex];
      bgIndex = (bgIndex + 1) % slides.length;
      const next = slides[bgIndex];

      restartZoom(next);
      next.classList.remove("is-leaving");
      next.classList.add("is-active");
      current.classList.add("is-leaving");

      window.setTimeout(() => {
        current.classList.remove("is-active", "is-leaving");
      }, FADE_MS);
    }, HOLD_MS);
  }
})();
