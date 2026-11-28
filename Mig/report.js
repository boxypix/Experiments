const themeSwitch = document.querySelector('#dark-theme');
themeSwitch.checked = document.documentElement.dataset.theme === 'dark';
themeSwitch.addEventListener('change', () => {
  const theme = themeSwitch.checked ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(themeStorageKey, theme);
  } catch {
    // Keep the selected theme for this visit if storage is unavailable.
  }
});
themeSwitch.closest('label').hidden = false;

const dialog = document.querySelector('#lightbox');
const preview = dialog.querySelector('img');
const caption = dialog.querySelector('#photo-caption');
const source = dialog.querySelector('#photo-source');
const counter = dialog.querySelector('#photo-count');
let tiles = [];
let position = 0;
let opener;

function showPhoto() {
  const button = tiles[position];
  const image = button.querySelector('img');
  preview.src = image.currentSrc || image.src;
  preview.alt = image.alt;
  caption.textContent = image.alt + ' · ' + button.dataset.date;
  source.textContent = button.dataset.credit;
  source.href = button.dataset.source;
  counter.textContent = (position + 1) + ' / ' + tiles.length + ' · Листать стрелками ← и →';
}

document.querySelectorAll('.photos').forEach(gallery => {
  gallery.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    opener = button;
    tiles = [...gallery.querySelectorAll('button')];
    position = tiles.indexOf(button);
    showPhoto();
    dialog.showModal();
  });
});

dialog.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  position = (position + (event.key === 'ArrowRight' ? 1 : -1) + tiles.length) % tiles.length;
  showPhoto();
});
dialog.querySelector('#close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => opener?.focus({preventScroll: true}));
