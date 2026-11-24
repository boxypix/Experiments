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

  const els = {
    logo: $("#btn-logo"),
    profileBtn: $("#btn-profile"),
    profileName: $("#profile-name"),
    profileAvatarImg: $("#profile-avatar img"),
    overlayProfile: $("#overlay-profile"),
    overlayAddwad: $("#overlay-addwad"),
    fieldName: $("#field-player-name"),
    previewImg: $("#profile-preview img"),
    avatarSelector: $("#avatar-selector"),
    saveProfile: $("#btn-save-profile"),
    addWad: $("#btn-add-wad"),
    pasteUrl: $("#btn-paste-url"),
    fieldWadUrl: $("#field-wad-url"),
    saveWad: $("#btn-save-wad"),
    mainPage: $("#main-page"),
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
  }

  function closeAllOverlays() {
    $$(".ui-overlay.is-open").forEach(closeOverlay);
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
    if (e.key === "Escape") closeAllOverlays();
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
    closeOverlay(els.overlayProfile);
  });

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
