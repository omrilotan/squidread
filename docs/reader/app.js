import { openDB } from './vendor/idb.js';

const libraryEl = document.getElementById('library');
const closePanelBtn = document.getElementById('closePanel');
const swRefreshLink = document.getElementById('swRefreshLink');
const panelEl = document.getElementById('panel');
const filePicker = document.getElementById('filePicker');
const toastEl = document.getElementById('toast');
const viewerEl = document.getElementById('viewer');
const readerEl = document.querySelector('.reader');
const readerFooterEl = document.querySelector('.readerFooter');
const tocListEl = document.getElementById('tocList');
const progressEl = document.getElementById('progress');
const progressFillEl = document.getElementById('progressFill');
const progressLabelEl = document.getElementById('progressLabel');
const clockEl = document.getElementById('clock');
const batteryEl = document.getElementById('battery');
const batteryLevelEl = document.getElementById('batteryLevel');
const batteryIconEl = batteryEl?.querySelector('use');
const chapterInfoEl = document.getElementById('chapterInfo');
const chapterNumberEl = document.getElementById('chapterNumber');
const progressPercentEl = document.getElementById('progressPercent');
const menuTitleEl = document.getElementById('menuTitle');
const librarySectionEl = document.getElementById('librarySection');
const viewerEmptyStateEl = document.getElementById('viewerEmptyState');
const viewerEmptyTitleEl = document.getElementById('viewerEmptyTitle');
const selectBookBtn = document.getElementById('selectBookBtn');
const readerIntroEl = document.getElementById('readerIntro');
const readerIntroZonesEl = document.getElementById('readerIntroZones');
const contentsToolsEl = document.getElementById('contentsTools');
const infoContentEl = document.getElementById('infoContent');
const searchFieldEl = document.getElementById('searchField');
const searchClearEl = document.getElementById('searchClear');
const searchStatusEl = document.getElementById('searchStatus');
const searchListEl = document.getElementById('searchList');
const searchBarEl = document.getElementById('searchBar');
const searchPositionEl = document.getElementById('searchPosition');
const searchPreviousEl = document.getElementById('searchPrevious');
const searchNextEl = document.getElementById('searchNext');
const libraryToolsEl = document.getElementById('libraryTools');
const librarySortEl = document.getElementById('librarySort');
const librarySortListEl = document.getElementById('librarySortList');
const librarySearchFieldEl = document.getElementById('librarySearchField');
const librarySearchClearEl = document.getElementById('librarySearchClear');
const bookEndEl = document.getElementById('bookEnd');
const bookEndTitleEl = document.getElementById('bookEndTitle');
const deleteDialogEl = document.getElementById('deleteDialog');
const noteDialogEl = document.getElementById('noteDialog');
const bookmarkToggleEl = document.getElementById('bookmarkToggle');
const navBookmarksEl = document.getElementById('navBookmarks');
const bookmarkListEl = document.getElementById('bookmarkList');

const wait = (ms) => new Promise((res) => setTimeout(res, ms));

// --- Lazy-load heavy reader deps -------------------------------------------
// EPUB.js (+ JSZip) are large; loading them only when needed keeps startup fast.
// Exact versions, checked against their hashes: a changed file never runs.
const EPUB_SCRIPTS = [
  {
    src: 'vendor/jszip.min.js',
    integrity: 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG',
  },
  {
    src: 'vendor/epub.min.js',
    integrity: 'sha384-ZqmkDa/1AGF4SKdSmXgEG+3G+Gsb6yNqUSq2Mqp0jDf1GWk+UY5eNbEd7hgwiywI',
  },
];
let epubDepsPromise = null;
const MAX_BOOK_BYTES = 500 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 4 * 1024 * 1024;
const MAX_TITLE_LENGTH = 500;
const MAX_TOC_DEPTH = 32;
const MAX_INDENT_DEPTH = 6;
const TOC_INDENT_PX = 20;
// Contents longer than this fold each entry's sections; shorter ones show every entry.
const TOC_FOLD_THRESHOLD = 60;
const DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/';
const OPS_NAMESPACE = 'http://www.idpf.org/2007/ops';
// The book can make a note anything; a note is never this long.
const MAX_NOTE_LENGTH = 16 * 1024;
const MARKS = /\p{Mn}+/gu;
const GUTENBERG_EXAMPLE_URL = 'https://www.gutenberg.org/ebooks/345.epub3.images';
const GUTENBERG_URL = 'https://www.gutenberg.org/ebooks/search/?sort_order=downloads';
const NAVIGATION_WAIT_MS = 2000;
// Books in these languages read right to left when they don't say which way they go.
const RTL_LANGUAGES = new Set(['ar', 'fa', 'he']);

function loadScript({ src, integrity }) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.integrity = integrity;
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function ensureEpubDepsLoaded() {
  if (typeof window.ePub === 'function') return;
  if (!epubDepsPromise) {
    epubDepsPromise = (async () => {
      for (const script of EPUB_SCRIPTS) await loadScript(script);
      if (typeof window.ePub !== 'function') {
        throw new Error('EPUB deps loaded, but window.ePub is not available');
      }
    })();
  }
  await epubDepsPromise;
}

// --- Logging utility --------------------------------------------------------
const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
function getInitialLogLevel() {
  const qp = new URLSearchParams(location.search).get('log');
  const stored = localStorage.getItem('squidreadLogLevel');
  const level = (qp || stored || 'info').toLowerCase();
  return LOG_LEVELS[level] != null ? level : 'info';
}
let currentLogLevel = getInitialLogLevel();
function setLogLevel(level) {
  if (LOG_LEVELS[level] == null) return;
  currentLogLevel = level;
  localStorage.setItem('squidreadLogLevel', level);
}
const log = {
  debug: (...args) => {
    if (LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.debug) console.debug('[squidread]', ...args);
  },
  info: (...args) => {
    if (LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.info) console.info('[squidread]', ...args);
  },
  warn: (...args) => {
    if (LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.warn) console.warn('[squidread]', ...args);
  },
  error: (...args) => {
    if (LOG_LEVELS[currentLogLevel] <= LOG_LEVELS.error) console.error('[squidread]', ...args);
  },
  setLevel: setLogLevel,
  get level() { return currentLogLevel; }
};
// Expose for quick toggling in dev
window.squidreadLog = log;

let db;
let book;
let rendition;
let currentRecord;
let locationsReady = false;
let toastTimer;
let lastFileProgressLogged = -1;
let lastFetchProgressLogged = -1;
let isProcessing = false;
let isRTL = false;
let fixedViewerHeight = window.innerHeight;
let currentFontSize = 1.0; // Track font size multiplier from default (1em = 100%)
let isTurningPage = false;
let resizeTimer = null;
let lastClockUpdate = 0;
// The contents list, flat, as numbered in the footer; sections stand in for a missing one.
let tocEntries = [];
/** Entries whose sections are hidden, by their place in tocEntries. */
const tocFolded = new Set();
/** The entry of the page showing, by its place in tocEntries; -1 for none. */
let tocActive = -1;
let showsSections = false;
// Where links were followed from, so Back returns there; see followLink.
const linkHistory = [];
const MAX_LINK_HISTORY = 20;
let ignoredPops = 0;
// Where the reader was when the font size last changed, kept until the page is turned.
let keptPlace = null;
/** The bookmark on the page showing, by its place in the book's bookmarks; -1 for none. */
let pageBookmark = -1;
let placeTimer = null;
const KEEP_PLACE_MS = 150;
const KEEP_PLACE_TRIES = 3;
let touchStart = null;
let lastSwipeAt = 0;
const SWIPE_DISTANCE = 40;
const SWIPE_CLICK_MS = 500;
const READER_ASPECT_PRESETS = {
  fullscreen: null,
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '1:1': 1,
};
const READER_ASPECT_DIRECTIONS = new Set(['device', 'portrait', 'landscape']);
let readerAspectPreset = 'fullscreen';
let readerAspectDirection = 'device';

// Zone action mapping: row/col -> action ('prev', 'next', or 'menu')
// Zones are configured for left-to-right books; the grid is mirrored for RTL (Right to Left) books
function getDefaultZoneMap() {
  return {
    '0,0': 'prev', '0,1': 'menu', '0,2': 'next',
    '1,0': 'prev', '1,1': 'menu', '1,2': 'next',
    '2,0': 'prev', '2,1': 'menu', '2,2': 'next',
  };
}
let zoneActionMap = getDefaultZoneMap();

function loadZoneMapFromStorage() {
  const stored = localStorage.getItem('squidreadZoneMap');
  if (stored) {
    try {
      zoneActionMap = JSON.parse(stored);
    } catch (e) {
      log.warn('Failed to load zone map from storage', e);
      zoneActionMap = getDefaultZoneMap();
    }
  }
}

function saveZoneMapToStorage() {
  localStorage.setItem('squidreadZoneMap', JSON.stringify(zoneActionMap));
}

function isValidReaderAspectPreset(preset) {
  return Object.prototype.hasOwnProperty.call(READER_ASPECT_PRESETS, preset);
}

function isValidReaderAspectDirection(direction) {
  return READER_ASPECT_DIRECTIONS.has(direction);
}

function getEffectiveReaderAspectDirection() {
  if (readerAspectDirection === 'device') {
    return window.matchMedia('(orientation: portrait)').matches ? 'portrait' : 'landscape';
  }
  return readerAspectDirection;
}

function getReaderAspectRatioValue() {
  if (readerAspectPreset === 'fullscreen') {
    return null;
  }

  const baseRatio = READER_ASPECT_PRESETS[readerAspectPreset];
  if (!Number.isFinite(baseRatio)) {
    return null;
  }

  return getEffectiveReaderAspectDirection() === 'portrait' ? 1 / baseRatio : baseRatio;
}

function applyReaderAspectRatio() {
  if (!viewerEl) return;

  if (readerAspectPreset === 'fullscreen') {
    viewerEl.style.removeProperty('--reader-aspect-ratio');
    viewerEl.classList.remove('hasAspectRatio');
    return;
  }

  const ratio = getReaderAspectRatioValue();
  if (!ratio) return;

  viewerEl.style.setProperty('--reader-aspect-ratio', String(ratio));
  viewerEl.classList.add('hasAspectRatio');
}

function saveReaderAspectSettings() {
  localStorage.setItem('squidreadReaderAspectPreset', readerAspectPreset);
  localStorage.setItem('squidreadReaderAspectDirection', readerAspectDirection);
}

function loadReaderAspectSettings() {
  const storedPreset = localStorage.getItem('squidreadReaderAspectPreset');
  const storedDirection = localStorage.getItem('squidreadReaderAspectDirection');

  if (isValidReaderAspectPreset(storedPreset)) {
    readerAspectPreset = storedPreset;
  }

  if (isValidReaderAspectDirection(storedDirection)) {
    readerAspectDirection = storedDirection;
  }
}

function syncReaderAspectControls() {
  const presetButtons = document.querySelectorAll('[data-aspect-preset]');
  const directionButtons = document.querySelectorAll('[data-aspect-direction]');
  if (!presetButtons.length || !directionButtons.length) return;

  presetButtons.forEach((button) => {
    const pressed = button.dataset.aspectPreset === readerAspectPreset;
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
  });

  const directionDisabled = readerAspectPreset === 'fullscreen';
  directionButtons.forEach((button) => {
    const pressed = button.dataset.aspectDirection === readerAspectDirection;
    button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    button.disabled = directionDisabled;
  });
}

function wireReaderAspectControls() {
  const presetButtons = document.querySelectorAll('[data-aspect-preset]');
  const directionButtons = document.querySelectorAll('[data-aspect-direction]');
  if (!presetButtons.length || !directionButtons.length) return;

  syncReaderAspectControls();

  presetButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const nextPreset = button.dataset.aspectPreset;
      if (!isValidReaderAspectPreset(nextPreset)) return;
      readerAspectPreset = nextPreset;
      syncReaderAspectControls();
      applyReaderAspectRatio();
      queueViewerRedraw();
      saveReaderAspectSettings();
    });
  });

  directionButtons.forEach((button) => {
    button.addEventListener('click', () => {
      if (readerAspectPreset === 'fullscreen') {
        syncReaderAspectControls();
        return;
      }

      const nextDirection = button.dataset.aspectDirection;
      if (!isValidReaderAspectDirection(nextDirection)) return;
      readerAspectDirection = nextDirection;
      syncReaderAspectControls();
      applyReaderAspectRatio();
      queueViewerRedraw();
      saveReaderAspectSettings();
    });
  });
}

(async function init() {
  log.info('App init start');
  db = await openDB('squidread', 2, {
    upgrade(upgradeDB, oldVersion) {
      if (oldVersion < 1) upgradeDB.createObjectStore('books', { keyPath: 'id' });
      // Copies of the font files from the chosen folder.
      if (oldVersion < 2) upgradeDB.createObjectStore('fonts', { keyPath: 'name' });
    },
  });

  loadZoneMapFromStorage();
  loadReaderAspectSettings();
  applyReaderAspectRatio();
  wireEvents();
  loadReadingStyles();
  applyFontSize();
  await loadFonts();
  await renderLibrary();
  await refreshEmptyState();

  // Load the last opened book if available
  const lastOpenedBookId = localStorage.getItem('lastOpenedBookId');
  try {
    if (lastOpenedBookId) {
      const lastRecord = await db.get('books', lastOpenedBookId);
      if (lastRecord) {
        log.info('Loading last opened book:', lastOpenedBookId);
        await loadBook(lastOpenedBookId);
      } else {
        localStorage.removeItem('lastOpenedBookId');
      }
    }

    if (!lastOpenedBookId || !currentRecord) {
      const books = await db.getAll('books');
      if (books.length) {
        books.sort((a, b) => b.createdAt - a.createdAt);
        log.info('Loading most recent book:', books[0].id);
        await loadBook(books[0].id);
      } else {
        // The empty reader says what it's for and where books come from.
        log.info('No books in library');
      }
    }
  } catch (error) {
    log.warn('Failed to load last opened book:', error);
  }
  
  registerServiceWorker();
  log.info('App init complete; log level:', log.level);
  
  // Start clock
  updateClock();
  setInterval(updateClock, 1000);
  watchBattery();
  
  // Handle files opened via PWA file handler
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (launchParams) => {
      if (launchParams.files && launchParams.files.length > 0) {
        const fileHandle = launchParams.files[0];
        const file = await fileHandle.getFile();
        await handleLocalFile(file);
      }
    });
  }
})();

function wireEvents() {
  log.debug('Wiring UI events');
  const handleViewerPointer = (event) => {
    const target = event.target;
    if (!isDomElement(target)) return;
    // The reader's own controls act for themselves; taps around them work as tap zones.
    if (typeof target.closest === 'function' && target.closest('a[href], button, .readerFooter, .searchBar')) return;
    handleViewerZoneClick(event.clientX, event.clientY);
  };
  readerEl?.addEventListener('click', handleViewerPointer, true);
  readerEl?.addEventListener('touchstart', handleTouchStart, { passive: true });
  readerEl?.addEventListener('touchend', handleTouchEnd);
  closePanelBtn.addEventListener('click', () => closePanel());
  swRefreshLink?.addEventListener('click', async (event) => {
    event.preventDefault();
    await refreshServiceWorker();
    window.location.reload();
  });

  // Wire up navigation buttons
  document.getElementById('navLibrary')?.addEventListener('click', () => switchPanelSection('library'));
  document.getElementById('navContents')?.addEventListener('click', () => switchPanelSection('contents'));
  navBookmarksEl?.addEventListener('click', () => switchPanelSection('bookmarks'));
  bookmarkToggleEl?.addEventListener('click', () => toggleBookmark());
  bookmarkListEl?.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const remove = target.closest('.bookmarkRemove');
    if (remove) {
      removeBookmark(Number(remove.dataset.index));
      return;
    }
    const open = target.closest('.bookmarkItem');
    if (open) goToBookmark(Number(open.dataset.index));
  });
  document.getElementById('navStyles')?.addEventListener('click', () => switchPanelSection('styles'));
  document.getElementById('navSettings')?.addEventListener('click', () => switchPanelSection('settings'));

  // Wire up font size controls
  document.getElementById('fontSizeDecrease')?.addEventListener('click', () => adjustFontSize(-0.1));
  document.getElementById('fontSizeReset')?.addEventListener('click', () => resetFontSize());
  document.getElementById('fontSizeIncrease')?.addEventListener('click', () => adjustFontSize(0.1));
  wireReadingStyleEvents();
  // A tap on the page behind the menu goes back to it.
  document.getElementById('stylesPreview')?.addEventListener('click', () => closePanel());

  // Wire up the Add EPUB buttons to open file picker
  document.getElementById('addEpubBtn')?.addEventListener('click', () => filePicker.click());
  document.getElementById('introAddBtn')?.addEventListener('click', () => filePicker.click());
  selectBookBtn?.addEventListener('click', () => openPanel('library'));

  wireSearchEvents();
  wireBookEndEvents();
  document.getElementById('noteClose')?.addEventListener('click', () => noteDialogEl.close());
  document.getElementById('deleteCancel')?.addEventListener('click', () => deleteDialogEl.close());

  // Auto-start when a file is selected
  filePicker.addEventListener('change', async () => {
    const file = filePicker.files?.[0];
    if (!file) return;
    await handleLocalFile(file);
    // Reset the input so the same file can be selected again
    filePicker.value = '';
  });

  librarySectionEl?.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  });

  librarySectionEl?.addEventListener('drop', async (event) => {
    event.preventDefault();
    const file = getDroppedEpubFile(event.dataTransfer);
    if (!file) {
      showToast('Drop an EPUB file');
      return;
    }
    await handleLocalFile(file);
  });

  libraryEl.addEventListener('click', async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    // Find the closest element with data-action
    const actionElement = target.closest('[data-action]');
    if (!actionElement) return;

    const id = actionElement.dataset.id;
    log.debug('Library action clicked:', { action: actionElement.dataset.action, id });
    if (!id) return;

    if (actionElement.matches('[data-action="open"]')) {
      log.info('Open action clicked for book ID:', id);
      // The next visit to the library starts with every book.
      setLibraryQuery('');
      if (currentRecord?.id === id) {
        closePanel();
      } else {
        await loadBook(id);
      }
    }

    if (actionElement.matches('[data-action="delete"]')) {
      await confirmDelete(id);
    }
  });

  tocListEl?.addEventListener('click', async (event) => {
    const target = event.target;
    // The fold button's icon is an SVG element, not an HTML one.
    if (!(target instanceof Element)) return;
    const fold = target.closest('.tocFold');
    if (fold) {
      toggleTocFold(Number(fold.dataset.index));
      return;
    }
    const button = target.closest('.tocItem');
    if (!button) return;
    const href = button.dataset.href;
    if (!href || !rendition) return;
    // A jump from the contents starts a new trail; Back no longer returns to old links.
    clearLinkHistory();
    showEnd(false);
    keptPlace = null;
    try {
      await rendition.display(href);
      closePanel();
    } catch (error) {
      // If direct display fails, try stripping fragment and matching in spine
      const targetSpine = findSpineItemByHref(href);
      
      if (targetSpine) {
        await rendition.display(targetSpine);
        closePanel();
      } else {
        log.warn('Failed to navigate to TOC item:', href, error);
      }
    }
  });

  chapterInfoEl?.addEventListener('click', () => {
    openPanel('contents');
  });

  window.addEventListener('resize', () => {
    applyReaderAspectRatio();
    queueViewerRedraw();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      persistCurrentLocation();
    }
  });

  window.addEventListener('beforeunload', () => {
    persistCurrentLocation();
  });

  window.addEventListener('keydown', (event) => {
    handleReaderKeydown(event);
  });

  // Back, in the browser or on the device, returns to where a link was followed from.
  window.addEventListener('popstate', () => {
    if (ignoredPops > 0) {
      ignoredPops--;
      return;
    }
    const origin = linkHistory.pop();
    if (origin && rendition) {
      showEnd(false);
      rendition.display(origin).catch((error) => log.warn('Failed to go back:', error));
    }
  });

  // Setup install modal handlers
  let deferredPrompt;
  const installModal = document.getElementById('installModal');
  const installBtn = document.getElementById('installBtn');
  const installDismiss = document.getElementById('installDismiss');
  const installModalClose = document.getElementById('installModalClose');

  if (installModal && installBtn && installDismiss && installModalClose) {
    const closeModal = () => {
      installModal.close();
      sessionStorage.setItem('dismissedInstall', 'true');
    };

    installBtn.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        log.info('Install outcome:', outcome);
        deferredPrompt = null;
      }
      closeModal();
    });

    installDismiss.addEventListener('click', closeModal);
    installModalClose.addEventListener('click', closeModal);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      const dismissedInstall = sessionStorage.getItem('dismissedInstall');
      if (!dismissedInstall) {
        installModal.showModal();
      }
    });

    window.addEventListener('appinstalled', () => {
      installModal.close();
      log.info('App installed');
    });
  }

  // Wire up zone grid controls
  wireZoneGridEvents();
  wireThemeControls();
  wireReaderAspectControls();
}

const ZONE_ACTIONS = ['prev', 'menu', 'next'];
const ZONE_LABELS = { prev: '‹ Prev', menu: 'Menu', next: 'Next ›' };

// Same as the app: each zone shows its action, and tapping it moves to the next one.
function wireZoneGridEvents() {
  const zoneCells = document.querySelectorAll('.zoneCell');
  if (!zoneCells.length) return;

  const keyFor = (cell) => {
    const zone = parseInt(cell.dataset.zone, 10);
    return `${Math.floor(zone / 3)},${zone % 3}`;
  };
  const updateCell = (cell) => {
    cell.dataset.position ??= cell.getAttribute('aria-label');
    cell.textContent = ZONE_LABELS[zoneActionMap[keyFor(cell)]] || ZONE_LABELS.menu;
    // The name starts with the position and ends with the words on the button.
    cell.setAttribute('aria-label', `${cell.dataset.position}, ${cell.textContent}`);
  };

  zoneCells.forEach((cell) => {
    updateCell(cell);
    cell.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const key = keyFor(cell);
      const current = ZONE_ACTIONS.indexOf(zoneActionMap[key]);
      zoneActionMap[key] = ZONE_ACTIONS[(current + 1) % ZONE_ACTIONS.length];
      saveZoneMapToStorage();
      updateCell(cell);
      refreshEmptyState();
    });
  });
}

// --- Theme: System follows the device; Light and Dark override it. ---

const THEME_MODES = ['system', 'light', 'dark'];

function getThemeMode() {
  const stored = localStorage.getItem('squidreadTheme');
  return THEME_MODES.includes(stored) ? stored : 'system';
}

function applyThemeMode(mode) {
  if (mode === 'system') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = mode;
  }
  document.querySelectorAll('[data-theme-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.themeMode === mode ? 'true' : 'false');
  });
  applyBookTheme();
}

/** The book's pages take the theme's two colours too, and so does a search match on them. */
function applyBookTheme() {
  if (!rendition) return;
  const styles = getComputedStyle(document.documentElement);
  rendition.themes.override('color', styles.getPropertyValue('--ink').trim(), true);
  rendition.themes.override('background', styles.getPropertyValue('--paper').trim(), true);
  rendition.getContents().forEach(markContents);
}

function wireThemeControls() {
  document.querySelectorAll('[data-theme-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.dataset.themeMode;
      if (mode === 'system') {
        localStorage.removeItem('squidreadTheme');
      } else {
        localStorage.setItem('squidreadTheme', mode);
      }
      applyThemeMode(mode);
    });
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyBookTheme());
  applyThemeMode(getThemeMode());
}

// --- Search ------------------------------------------------------------------

// The words searched for, while their results replace the contents list; see searchBook.
let searchQuery = null;
let searchResults = [];
let searchIndex = -1;
// A new search, or a new book, stops the one before.
let searchRun = 0;
// Enough for any real search; a word as common as "the" stops here.
const MAX_SEARCH_RESULTS = 500;
// A match lower than this share of the page would be under the search bar.
const LOW_MATCH = 0.8;
const MATCH_HIGHLIGHT = 'squidread-match';
// Elements that start a new line of text, so words either side of them don't run together.
const TEXT_BREAKS = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th', 'tr', 'ul']);
const UNREAD = new Set(['script', 'style', 'noscript', 'template']);
const SNIPPET_BEFORE = 50;
const SNIPPET_AFTER = 80;

function wireSearchEvents() {
  searchFieldEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    searchBook(searchFieldEl.value);
  });
  searchFieldEl.addEventListener('input', () => searchClearEl.classList.toggle('hidden', !searchFieldEl.value));
  searchClearEl.addEventListener('click', () => endSearch());
  searchListEl.addEventListener('click', (event) => {
    const item = isDomElement(event.target) ? event.target.closest('.searchItem') : null;
    if (item) showResult(Number(item.dataset.index));
  });
  searchPreviousEl.addEventListener('click', () => showResult(searchIndex - 1));
  searchNextEl.addEventListener('click', () => showResult(searchIndex + 1));
  searchPositionEl.addEventListener('click', () => openPanel('contents'));
  document.getElementById('searchEnd')?.addEventListener('click', () => endSearch());

  librarySearchFieldEl.addEventListener('input', () => {
    completeAuthors();
    setLibraryQuery(librarySearchFieldEl.value);
  });
  librarySearchFieldEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) librarySearchFieldEl.blur();
  });
  librarySearchClearEl.addEventListener('click', () => setLibraryQuery(''));

  librarySortEl.addEventListener('click', () => showSortList(librarySortListEl.classList.contains('hidden')));
  librarySortListEl.addEventListener('click', (event) => {
    const option = isDomElement(event.target) ? event.target.closest('[data-sort]') : null;
    if (option) chooseSort(option.dataset.sort);
  });
  updateSortControls();

  document.getElementById('bookInfo').addEventListener('click', () => showInfo());
  document.getElementById('infoBack').addEventListener('click', () => switchPanelSection('contents'));
}

/** Finds text in the whole book, a chapter at a time, and lists where it is. */
async function searchBook(text) {
  const query = text.trim().replace(/\s+/g, ' ');
  if (!query) return endSearch();
  const opened = book;
  if (!opened) return;
  const run = ++searchRun;
  searchFieldEl.blur();
  clearResult();
  searchQuery = query;
  searchResults = [];
  searchStatusEl.textContent = 'Searching…';
  showContents();

  const needle = foldMapped(query).text;
  const found = [];
  let failed = false;
  for (const section of opened.spine.spineItems) {
    if (found.length >= MAX_SEARCH_RESULTS) break;
    if (!section.linear) continue;
    try {
      found.push(...await withSectionDocument(opened, section, (doc) => findInDocument(doc, section, needle, MAX_SEARCH_RESULTS - found.length)));
    } catch (error) {
      log.warn('Could not search a section:', section.href, error);
      failed = true;
    }
    if (run !== searchRun) return;
    // Lets the page answer taps between chapters.
    await wait(0);
  }
  if (run !== searchRun || book !== opened) return;

  searchResults = found.map((result) => ({ ...result, chapter: tocEntryFor(result.href)?.title || '' }));
  const count = found.length;
  searchStatusEl.textContent = count === 0 && failed
    ? 'Could not search this book'
    : count === 0
      ? `No results for “${query}”`
      : count >= MAX_SEARCH_RESULTS
        ? `The first ${MAX_SEARCH_RESULTS} results`
        : count === 1 ? '1 result' : `${count} results`;
  showContents();
  searchListEl.scrollTop = 0;
}

/** Each place the folded needle is in the section, up to limit of them. */
function findInDocument(doc, section, needle, limit) {
  const root = doc.body || doc.documentElement;
  if (!root || !needle) return [];
  const { text, pieces } = documentText(doc, root);
  const folded = foldMapped(text);
  const results = [];
  for (let at = folded.text.indexOf(needle); at >= 0 && results.length < limit; at = folded.text.indexOf(needle, at + needle.length)) {
    const start = folded.starts[at];
    const end = folded.ends[at + needle.length - 1];
    const first = pieceAt(pieces, start);
    const last = pieceAt(pieces, end - 1);
    if (!first || !last) continue;
    const range = doc.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    results.push({
      cfi: section.cfiFromRange(range),
      href: section.href,
      index: section.index,
      before: takeLastWords(collapse(text.slice(Math.max(0, start - 4 * SNIPPET_BEFORE), start)), SNIPPET_BEFORE),
      match: collapse(text.slice(start, end)),
      after: takeWords(collapse(text.slice(end, end + 4 * SNIPPET_AFTER)), SNIPPET_AFTER),
    });
  }
  return results;
}

/**
 * The text of the document as one string, and where each of its text nodes starts in it. A
 * space stands between text on different lines, so their words don't run together.
 */
function documentText(doc, root) {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.nodeType === 1 && UNREAD.has(node.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const pieces = [];
  let text = '';
  let lastLine = null;
  let lineBreak = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 1) {
      if (node.localName === 'br' || node.localName === 'hr') lineBreak = true;
      continue;
    }
    if (!node.data) continue;
    const line = lineOf(node, root);
    if (text && (lineBreak || line !== lastLine)) text += ' ';
    lastLine = line;
    lineBreak = false;
    pieces.push({ node, start: text.length });
    text += node.data;
  }
  return { text, pieces };
}

/** The element that starts the line the node is on. */
function lineOf(node, root) {
  for (let element = node.parentNode; element && element !== root; element = element.parentNode) {
    if (TEXT_BREAKS.has(element.localName)) return element;
  }
  return root;
}

/** The text node the character at index is in. */
function pieceAt(pieces, index) {
  let low = 0;
  let high = pieces.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (pieces[middle].start <= index) low = middle; else high = middle - 1;
  }
  const piece = pieces[low];
  return piece && index >= piece.start && index < piece.start + piece.node.data.length ? piece : null;
}

/**
 * The text folded as fold does, and for each of its characters where it starts and ends in the
 * text. Marks stay with the letter before them, so a match never cuts a letter off its points.
 */
function foldMapped(text) {
  const chars = [];
  const starts = [];
  const ends = [];
  let space = false;
  for (let i = 0; i < text.length;) {
    const code = text.codePointAt(i);
    const size = code > 0xffff ? 2 : 1;
    const char = code < 128 ? text[i] : text.slice(i, i + size);
    if (/\s/.test(char)) {
      if (!space) {
        chars.push(' ');
        starts.push(i);
        ends.push(i + size);
      }
      space = true;
    } else {
      const folded = code < 128 ? char.toLowerCase() : char.normalize('NFD').replace(MARKS, '').toLowerCase();
      if (folded) {
        for (const each of folded) {
          chars.push(each);
          starts.push(i);
          ends.push(i + size);
        }
        space = false;
      } else if (ends.length) {
        ends[ends.length - 1] = i + size;
      }
    }
    i += size;
  }
  return { text: chars.join(''), starts, ends };
}

function collapse(text) {
  return text.replace(/\s+/g, ' ');
}

/** The end of the text, from a word break, about length characters long. */
function takeLastWords(text, length) {
  if (text.length <= length) return text;
  const cut = text.length - length;
  const space = text.indexOf(' ', cut);
  return space < 0 || space - cut > length / 2 ? text.slice(cut) : text.slice(space);
}

/** The start of the text, up to a word break, about length characters long. */
function takeWords(text, length) {
  if (text.length <= length) return text;
  const space = text.lastIndexOf(' ', length);
  return space < length / 2 ? text.slice(0, length) : text.slice(0, space);
}

/** The contents list, or a search's results in its place. */
function showContents() {
  const searching = searchQuery !== null;
  searchStatusEl.classList.toggle('hidden', !searching);
  searchListEl.classList.toggle('hidden', !searching || !searchResults.length);
  tocListEl.classList.toggle('hidden', searching);
  if (searching) renderSearchResults();
}

function renderSearchResults() {
  if (searchListEl.childElementCount === searchResults.length && searchListEl.dataset.query === searchQuery) {
    markActiveResult();
    return;
  }
  searchListEl.innerHTML = '';
  searchListEl.dataset.query = searchQuery || '';
  searchResults.forEach((result, index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'searchItem';
    button.dataset.index = index;
    if (result.chapter) {
      const chapter = document.createElement('span');
      chapter.className = 'searchChapter';
      chapter.dir = 'auto';
      chapter.textContent = result.chapter;
      button.appendChild(chapter);
    }
    // The match with some of the text around it, cut at word breaks, the match inverted.
    const text = document.createElement('span');
    text.className = 'searchText';
    text.dir = 'auto';
    const match = document.createElement('mark');
    match.textContent = result.match;
    text.append(result.before ? `…${result.before}` : '', match, result.after ? `${result.after}…` : '');
    button.appendChild(text);
    li.appendChild(button);
    searchListEl.appendChild(li);
  });
  markActiveResult();
}

function markActiveResult() {
  searchListEl.querySelector('.searchItem.active')?.classList.remove('active');
  const active = searchListEl.querySelector(`.searchItem[data-index="${searchIndex}"]`);
  active?.classList.add('active');
  active?.scrollIntoView({ block: 'nearest' });
}

/** Turns to a result and marks it there; the bar offers the others. */
async function showResult(index) {
  const result = searchResults[index];
  if (!result || !rendition) return;
  // A jump to a result starts a new trail; Back no longer returns to old links.
  clearLinkHistory();
  showEnd(false);
  keptPlace = null;
  searchIndex = index;
  updateSearchBar();
  markActiveResult();
  try {
    await rendition.display(result.cfi);
  } catch (error) {
    log.warn('Could not show a search result:', error);
  }
  closePanel();
  rendition.getContents().forEach(markContents);
  placeSearchBar();
}

/** Marks the result on the page, inverted like a selected button, if it is in this section. */
function markContents(contents) {
  const win = contents?.window;
  const doc = contents?.document;
  if (!win || !doc) return;
  const result = searchResults[searchIndex];
  const range = result ? matchRange(contents, result) : null;
  if (win.CSS?.highlights && typeof win.Highlight === 'function') {
    if (!range) {
      win.CSS.highlights.delete(MATCH_HIGHLIGHT);
      return;
    }
    let style = doc.getElementById('squidread-match-style');
    if (!style) {
      style = doc.createElement('style');
      style.id = 'squidread-match-style';
      doc.head.appendChild(style);
    }
    style.textContent = matchStyle();
    win.CSS.highlights.set(MATCH_HIGHLIGHT, new win.Highlight(range));
    return;
  }
  // Without highlights: a white box over the match, blended by difference (see styles.css), inverts it the same.
  rendition.annotations.remove(markedCfi, 'highlight');
  markedCfi = null;
  if (range) {
    markedCfi = result.cfi;
    rendition.annotations.highlight(markedCfi, {}, null, MATCH_HIGHLIGHT, { fill: '#fff', 'fill-opacity': '1', 'mix-blend-mode': 'difference' });
  }
}
let markedCfi = null;

function matchStyle() {
  const styles = getComputedStyle(document.documentElement);
  return `::highlight(${MATCH_HIGHLIGHT}) { background-color: ${styles.getPropertyValue('--ink').trim()}; color: ${styles.getPropertyValue('--paper').trim()}; }`;
}

function matchRange(contents, result) {
  return contents.sectionIndex === result.index ? cfiRange(contents, result.cfi) : null;
}

/** The text at cfi, if it is in this section; null otherwise. */
function cfiRange(contents, cfi) {
  try {
    if (contents.sectionIndex !== new window.ePub.CFI(cfi).spinePos) return null;
    return contents.range(cfi);
  } catch (error) {
    log.debug('Could not find a place on the page:', error);
    return null;
  }
}

/** Where the match is on the page, as a share of the page's height from the top, or null when it isn't on the page showing. */
function matchPosition() {
  const result = searchResults[searchIndex];
  return result ? pagePosition(result.cfi) : null;
}

/** Where the text at cfi is on the page, as a share of the page's height from the top, or null when it isn't on the page showing. */
function pagePosition(cfi) {
  const viewer = viewerEl.getBoundingClientRect();
  if (!rendition || viewer.height <= 0) return null;
  for (const contents of rendition.getContents()) {
    const range = cfiRange(contents, cfi);
    const frame = contents.window?.frameElement?.getBoundingClientRect();
    if (!range || !frame) continue;
    const rect = range.getBoundingClientRect();
    const left = frame.left + rect.left;
    if (left + Math.max(rect.width, 1) > viewer.left && left < viewer.right) {
      return (frame.top + (rect.top + rect.bottom) / 2 - viewer.top) / viewer.height;
    }
  }
  return null;
}

/** Moves the bar to the top of the page when the match is low on it, where the bar would cover it. */
function placeSearchBar() {
  const position = matchPosition();
  if (position != null) searchBarEl.classList.toggle('top', position > LOW_MATCH);
}

function updateSearchBar() {
  if (searchQuery === null) return;
  // The words kept apart, so quotes around right-to-left ones face the right way.
  const position = document.createElement('span');
  position.append(`${searchIndex + 1} of ${searchResults.length} · “`, Object.assign(document.createElement('bdi'), { textContent: searchQuery }), '”');
  searchPositionEl.replaceChildren(position);
  searchPreviousEl.disabled = searchIndex <= 0;
  searchNextEl.disabled = searchIndex >= searchResults.length - 1;
  searchBarEl.classList.remove('hidden');
}

function clearResult() {
  searchIndex = -1;
  searchBarEl.classList.add('hidden');
  searchBarEl.classList.remove('top');
  rendition?.getContents().forEach(markContents);
}

/** Back to the contents list, and to reading without a mark on the page. */
function endSearch() {
  resetSearch();
  showContents();
}

function resetSearch() {
  searchRun++;
  clearResult();
  searchQuery = null;
  searchResults = [];
  searchListEl.innerHTML = '';
  searchFieldEl.value = '';
  searchClearEl.classList.add('hidden');
}

// --- The end of the book -------------------------------------------------------

function wireBookEndEvents() {
  document.getElementById('bookEndRestart')?.addEventListener('click', () => goToBeginning());
  document.getElementById('bookEndLibrary')?.addEventListener('click', () => openPanel('library'));
  document.getElementById('bookEndDelete')?.addEventListener('click', () => currentRecord && confirmDelete(currentRecord.id));
  document.getElementById('bookEndClose')?.addEventListener('click', () => showEnd(false));
}

function showEnd(visible) {
  if (bookEndEl.classList.contains('hidden') !== visible) return;
  if (visible) bookEndTitleEl.textContent = currentRecord?.title || currentRecord?.name || '';
  bookEndEl.classList.toggle('hidden', !visible);
}

function goToBeginning() {
  const first = book?.spine?.first();
  if (!rendition || !first) return;
  clearLinkHistory();
  showEnd(false);
  keptPlace = null;
  rendition.display(first.href).catch((error) => log.warn('Failed to go to the beginning:', error));
}

/** Asks first; a deleted book is gone, with where it was read to. */
function confirmDelete(id) {
  return new Promise((resolve) => {
    db.get('books', id).then((record) => {
      if (!record) return resolve();
      document.getElementById('deleteDialogTitle').textContent = record.title || record.name;
      const confirm = document.getElementById('deleteConfirm');
      const onConfirm = async () => {
        deleteDialogEl.close();
        await deleteBook(id);
      };
      confirm.addEventListener('click', onConfirm, { once: true });
      deleteDialogEl.addEventListener('close', () => {
        confirm.removeEventListener('click', onConfirm);
        resolve();
      }, { once: true });
      deleteDialogEl.showModal();
    });
  });
}

async function deleteBook(id) {
  await db.delete('books', id);
  if (localStorage.getItem('lastOpenedBookId') === id) localStorage.removeItem('lastOpenedBookId');
  const wasOpen = currentRecord?.id === id;
  if (wasOpen) clearViewer();
  await renderLibrary();
  await refreshEmptyState();
  // Deleted from the end screen: on to the next book. An empty library has its own screen.
  if (wasOpen && panelEl.classList.contains('hidden') && await db.count('books')) openPanel('library');
}

// --- Links -------------------------------------------------------------------

/**
 * A link tapped in the book. Links out of it open in a new tab, never inside the reader;
 * footnotes open over the page; other links turn to where they point, and Back returns.
 */
async function handleBookLink(link) {
  const href = link.getAttribute('href');
  if (!href || !rendition) return;
  if (/^(https?|mailto):/i.test(href)) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  const target = bookPath(link, href);
  if (!target) return;
  if (isNoteReference(link) && await showFootnote(link, target)) return;
  followLink(target);
}

/** Where a link points, relative to the book's package as epub.js has it; null if out of the book. */
function bookPath(link, href) {
  try {
    const base = documentBase(link.ownerDocument);
    const url = new URL(href, base);
    if (url.origin !== base.origin) return null;
    return book.path.relative(decodeURIComponent(url.pathname)) + url.hash;
  } catch (error) {
    log.debug('Could not follow a link:', href, error);
    return null;
  }
}

/** The page's own file in the book: epub.js names it in the page's <base>. */
function documentBase(doc) {
  return new URL(doc.querySelector('base')?.getAttribute('href') || '/', 'https://book.invalid/');
}

function isNoteReference(link) {
  const type = link.getAttributeNS(OPS_NAMESPACE, 'type') || link.getAttribute('epub:type') || '';
  return type.split(/\s+/).includes('noteref');
}

/** Shows the note a reference points to, if it can be found; reports whether it was. */
async function showFootnote(link, target) {
  const [path, id] = target.split('#');
  if (!id) return false;
  const read = (doc) => {
    let note = doc.getElementById(decodeURIComponent(id));
    // An anchor marking the note's place: its text is around it.
    if (note && (note.localName === 'a' || !note.textContent.trim())) note = note.parentElement;
    return note ? collapse(note.textContent).trim().slice(0, MAX_NOTE_LENGTH) : '';
  };
  let text = '';
  try {
    const here = book.path.relative(decodeURIComponent(documentBase(link.ownerDocument).pathname));
    const section = path && path !== here ? book.spine.get(path) : null;
    text = section ? await withSectionDocument(book, section, read) : read(link.ownerDocument);
  } catch (error) {
    log.debug('Could not read a footnote:', error);
  }
  if (!text) return false;
  document.getElementById('noteText').textContent = text;
  noteDialogEl.showModal();
  return true;
}

/** Turns to where a link points, remembering where it was followed from. */
function followLink(target) {
  const here = rendition.currentLocation?.()?.start;
  const last = linkHistory[linkHistory.length - 1];
  const targetSection = book.spine.get(target.split('#')[0]);
  if (last && targetSection && book.section(last)?.index === targetSection.index) {
    // Following a link back to where the last one was followed from, as notes do.
    linkHistory.pop();
    ignoredPops++;
    history.back();
  } else if (here?.cfi) {
    linkHistory.push(here.cfi);
    if (linkHistory.length > MAX_LINK_HISTORY) linkHistory.shift();
    history.pushState({ squidreadLink: true }, '');
  }
  showEnd(false);
  keptPlace = null;
  rendition.display(target).catch(async (error) => {
    log.debug('Direct link navigation failed, trying spine match:', target, error);
    const targetSpine = findSpineItemByHref(target);
    if (targetSpine) await rendition.display(targetSpine.href);
  });
}

/** Forgets the trail of links; Back leaves the reader again, as before it was followed. */
function clearLinkHistory() {
  if (!linkHistory.length) return;
  const steps = linkHistory.length;
  linkHistory.length = 0;
  ignoredPops++;
  history.go(-steps);
}

// --- Page layout ---------------------------------------------------------------

const PAGE_BREAKS = new Set(['page', 'left', 'right', 'recto', 'verso']);
// Where the book's style sheets are read, apart from the reader's own.
const cssDocument = document.implementation.createHTMLDocument('');

/**
 * Books ask for a new page before chapters and pictures with page breaks, but epub.js lays the
 * book out in columns, where a page break means nothing. The elements they apply to get column
 * breaks, which start a new page there. Done to each section's own document before epub.js
 * lays it out, so a page shown from a saved place is the page it was.
 */
async function keepPageBreaks(opened, doc, section, cache) {
  const breaks = [];
  for (const node of doc.querySelectorAll('link[href], style')) {
    if (node.localName === 'style') {
      breaks.push(...pageBreakRules(node.textContent));
    } else if (/(^|\s)stylesheet(\s|$)/i.test(node.getAttribute('rel') || '')) {
      const path = new URL(node.getAttribute('href'), new URL(section.url, 'https://book.invalid/')).pathname;
      if (!cache.has(path)) cache.set(path, opened.load(path).then(pageBreakRules, () => []));
      breaks.push(...await cache.get(path));
    }
  }
  const fix = (element, rule) => {
    if (rule.before) element.style.breakBefore = 'column';
    if (rule.after) element.style.breakAfter = 'column';
  };
  for (const rule of breaks) {
    let elements = [];
    // Selectors the reader's own documents can't read, such as those with a namespace, stay as they are.
    try {
      elements = doc.querySelectorAll(rule.selector);
    } catch (error) {}
    elements.forEach((element) => element.style && fix(element, rule));
  }
  doc.querySelectorAll('[style]').forEach((element) => {
    if (!element.style) return;
    fix(element, { before: PAGE_BREAKS.has(element.style.breakBefore), after: PAGE_BREAKS.has(element.style.breakAfter) });
  });
}

/** The rules of a style sheet that ask for a page break, with what they select. */
function pageBreakRules(text) {
  if (typeof text !== 'string') return [];
  const style = cssDocument.createElement('style');
  style.textContent = text;
  cssDocument.head.appendChild(style);
  const rules = [];
  const walk = (list) => {
    for (const rule of list) {
      if (rule.style && rule.selectorText) {
        const before = PAGE_BREAKS.has(rule.style.breakBefore);
        const after = PAGE_BREAKS.has(rule.style.breakAfter);
        if (before || after) rules.push({ selector: rule.selectorText, before, after });
      }
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  try {
    walk(style.sheet?.cssRules || []);
  } finally {
    style.remove();
  }
  return rules;
}

function isEditableTarget(target) {
  if (!isDomElement(target)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isDomElement(target) {
  return !!target && target.nodeType === 1;
}

function findSpineItemByHref(href) {
  const baseHref = (href || '').split('#')[0];
  if (!baseHref || !book?.spine) return null;

  for (let i = 0; i < book.spine.length; i++) {
    const spineItem = book.spine.get(i);
    if (spineItem?.href && spineItem.href.includes(baseHref)) {
      return spineItem;
    }
  }

  return null;
}

function getDroppedEpubFile(dataTransfer) {
  const files = dataTransfer?.files;
  if (!files?.length) return null;

  for (const file of files) {
    const isEpubMime = file.type === 'application/epub+zip';
    const isEpubExtension = /\.epub$/i.test(file.name || '');
    if (isEpubMime || isEpubExtension) {
      return file;
    }
  }

  return null;
}

async function handleLocalFile(file) {
  // Read whole into memory; a file this size isn't a book, and could stall the tab.
  if (file.size > MAX_BOOK_BYTES) {
    showToast('File too large');
    return;
  }
  if (isProcessing) {
    log.debug('Ignoring selection while processing');
    return;
  }
  isProcessing = true;
  try {
    startProgress(`Reading ${file.name}`);
    log.info('File selected:', { name: file.name, size: file.size });
    const arrayBuffer = await readFileWithProgress(file, (percent) => {
      setProgress(percent, `Reading file: ${percent}%`);
      maybeLogProgress('file', percent);
    });
    setProgress(null, 'Saving to library...');
    log.info('File read complete; saving to IndexedDB');
    await saveBook(file.name, new Blob([arrayBuffer], { type: 'application/epub+zip' }));
  } catch (error) {
    log.error('File handling failed:', error);
    endProgress();
    showToast('Failed to read file');
  } finally {
    isProcessing = false;
  }
}

async function saveBook(name, blob) {
  log.info('Persisting book:', { name, size: blob.size });
  
  // Create a hash of the blob to use as a stable ID
  const hashBuffer = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  const id = hashHex.substring(0, 12); // Use first 12 chars as ID
  
  // Check if book already exists
  const existingRecord = await db.get('books', id);
  if (existingRecord) {
    // Book already exists, just update createdAt and load it
    log.info('Book already exists, switching to it:', id);
    existingRecord.createdAt = Date.now();
    await db.put('books', existingRecord);
    await renderLibrary();
    await loadBook(id);
    showToast(`Book already in library`);
    endProgress();
    return;
  }
  
  // New book - extract title, author and cover from EPUB
  let title = name.replace(/\.epub$/i, '');
  let coverDataUrl = null;
  let author = '';

  try {
    await ensureEpubDepsLoaded();
    const tempBook = await ePub(blob).opened;
    title = tempBook.packaging?.metadata?.title || title;
    author = await readAuthor(blob);
    
    // Try to get cover image and convert to data URL
    if (tempBook.cover) {
      try {
        const blobUrl = await tempBook.resources.createUrl(tempBook.cover);
        // Fetch the blob and convert to data URL for persistence
        const response = await fetch(blobUrl);
        const coverBlob = await response.blob();
        coverDataUrl = await blobToDataUrl(coverBlob);
        log.debug('Cover extracted and converted to data URL');
      } catch (error) {
        log.warn('Could not extract cover image:', error);
      }
    }
  } catch (error) {
    log.warn('Could not extract metadata from EPUB:', error);
  }
  
  const record = {
    id,
    name,
    title,
    author,
    blob,
    coverDataUrl,
    createdAt: Date.now(),
    lastOpened: Date.now(),
    lastLocation: null,
  };
  
  await db.put('books', record);
  log.debug('Book saved in IndexedDB:', { id });
  await renderLibrary();
  await loadBook(id);
  showToast(`Added to library: ${name}`);
  endProgress();
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

let libraryQuery = '';
let authorsCompleted = false;

// --- Library order ---------------------------------------------------------------

/** The library's orders, each with its own direction: the latest first for dates, A to Z for names. */
const LIBRARY_SORTS = { read: { descending: true }, added: { descending: true }, title: { descending: false }, author: { descending: false } };
let librarySort = 'read';
let librarySortReversed = false;
try {
  const stored = localStorage.getItem('squidreadLibrarySort');
  if (stored in LIBRARY_SORTS) librarySort = stored;
  librarySortReversed = localStorage.getItem('squidreadLibrarySortReversed') === 'true';
} catch (error) {}

/** Opens or closes the library's orders; the books stay as they are until one is chosen. */
function showSortList(visible) {
  librarySortListEl.classList.toggle('hidden', !visible);
  librarySortEl.classList.toggle('active', visible);
  librarySortEl.setAttribute('aria-expanded', String(visible));
  if (visible) librarySearchFieldEl.blur();
}

/** A new order in its own direction; the chosen one again, reversed. */
function chooseSort(sort) {
  if (!(sort in LIBRARY_SORTS)) return;
  librarySortReversed = sort === librarySort && !librarySortReversed;
  librarySort = sort;
  try {
    localStorage.setItem('squidreadLibrarySort', librarySort);
    localStorage.setItem('squidreadLibrarySortReversed', String(librarySortReversed));
  } catch (error) {}
  updateSortControls();
  showSortList(false);
  // Books added before authors were kept have theirs read first.
  if (sort === 'author') completeAuthors();
  renderLibrary();
  libraryEl.scrollTop = 0;
}

/** The arrow on the button and on the chosen order point the way the books run. */
function updateSortControls() {
  const descending = LIBRARY_SORTS[librarySort].descending !== librarySortReversed;
  const dates = librarySort === 'read' || librarySort === 'added';
  const direction = dates ? (descending ? 'newest first' : 'oldest first') : (descending ? 'Z to A' : 'A to Z');
  librarySortEl.querySelector('use').setAttribute('href', descending ? '#icon-sort-down' : '#icon-sort-up');
  for (const option of librarySortListEl.querySelectorAll('[data-sort]')) {
    const chosen = option.dataset.sort === librarySort;
    option.classList.toggle('active', chosen);
    option.setAttribute('aria-checked', String(chosen));
    option.querySelector('svg')?.remove();
    option.removeAttribute('aria-label');
    if (!chosen) continue;
    option.setAttribute('aria-label', `${option.textContent.trim()}, ${direction}`);
    option.insertAdjacentHTML('beforeend', `<svg class="icon" aria-hidden="true"><use href="#icon-arrow-${descending ? 'down' : 'up'}"/></svg>`);
  }
  const label = `Sort books: ${librarySortListEl.querySelector('.active')?.textContent.trim()}, ${direction}`;
  librarySortEl.title = label;
  librarySortEl.setAttribute('aria-label', label);
}

/** The title without a leading "The", "A" or "An", which titles sort without. */
function sortableTitle(record) {
  return (record.title || record.name || '').trim().replace(/^(the|a|an)\s+/i, '');
}

/**
 * The first author's last name, the last word of the name. Books seldom say how a name sorts,
 * and the library keeps the names only as shown.
 */
function surname(authors) {
  return (authors || '').split(',')[0].trim().split(/\s+/).pop() || '';
}

/** The books in the chosen order. */
function sortBooks(books) {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const read = (record) => record.lastOpened || record.createdAt || 0;
  const compare = {
    read: (a, b) => read(b) - read(a),
    added: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    title: (a, b) => collator.compare(sortableTitle(a), sortableTitle(b)),
    author: (a, b) => collator.compare(surname(a.author), surname(b.author))
      || collator.compare(a.author || '', b.author || '')
      || collator.compare(sortableTitle(a), sortableTitle(b)),
  }[librarySort];
  // Books without an author go last, whichever way the rest run.
  const unnamed = librarySort === 'author' ? books.filter((record) => !record.author?.trim()) : [];
  const named = books.filter((record) => !unnamed.includes(record)).sort(compare);
  if (librarySortReversed) named.reverse();
  return [...named, ...unnamed.sort((a, b) => collator.compare(sortableTitle(a), sortableTitle(b)))];
}

/**
 * The books in the chosen order, then the "Add EPUB" tile. While there are no books, a
 * tile suggesting free books comes before it, and a note follows across the whole row. With a
 * query, only the books whose title or author has every word of it, or a note that none do.
 */
async function renderLibrary() {
  log.debug('Rendering library');
  const books = sortBooks(await db.getAll('books'));
  libraryToolsEl.classList.toggle('hidden', !books.length);
  if (!books.length) showSortList(false);

  const words = fold(libraryQuery).split(' ').filter(Boolean);
  const filtering = words.length > 0 && books.length > 0;
  const shown = filtering
    ? books.filter((record) => {
      const text = fold(`${record.title || record.name} ${record.author || ''}`);
      return words.every((word) => text.includes(word));
    })
    : books;

  // Clear library but keep the Add EPUB button (and its wired handlers)
  const addButton = libraryEl.querySelector('.libraryAddItem');
  libraryEl.innerHTML = '';

  for (const record of shown) {
    const li = document.createElement('li');
    li.className = 'libraryItem';
    li.classList.toggle('current', record.id === currentRecord?.id);

    const hasCoverData = record.coverDataUrl && record.coverDataUrl.startsWith('data:');

    // Create portrait button with cover image
    const portraitBtn = document.createElement('button');
    portraitBtn.className = 'portraitBtn';
    portraitBtn.dataset.action = 'open';
    portraitBtn.dataset.id = record.id;
    portraitBtn.title = `Open "${record.title || record.name}"`;

    // Cover image container
    const coverContainer = document.createElement('div');
    coverContainer.className = 'coverContainer';

    if (hasCoverData) {
      coverContainer.className = 'coverContainer hasCover';
      const coverImage = document.createElement('img');
      coverImage.className = 'coverImage';
      coverImage.src = record.coverDataUrl;
      coverImage.alt = '';
      coverContainer.appendChild(coverImage);
    } else {
      if (record.coverDataUrl && record.coverDataUrl.startsWith('blob:')) {
        record.coverDataUrl = null;
        await db.put('books', record);
      }
      // Placeholder for no cover
      coverContainer.className = 'coverContainer noCover';
    }

    portraitBtn.appendChild(coverContainer);

    // Book title
    const titleEl = document.createElement('div');
    titleEl.className = 'bookTitle';
    titleEl.dir = 'auto';
    titleEl.textContent = record.title || record.name;
    portraitBtn.appendChild(titleEl);

    li.appendChild(portraitBtn);

    // Delete button
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'deleteBtn';
    deleteBtn.textContent = '✕';
    deleteBtn.dataset.action = 'delete';
    deleteBtn.dataset.id = record.id;
    deleteBtn.title = 'Delete book';
    deleteBtn.setAttribute('aria-label', `Delete ${record.title || record.name}`);
    li.appendChild(deleteBtn);

    libraryEl.appendChild(li);
  }

  if (filtering) {
    if (!shown.length) libraryEl.appendChild(libraryHint(`No books match “${libraryQuery.trim()}”`));
    return;
  }
  if (!books.length) libraryEl.appendChild(librarySuggestion());
  if (addButton) libraryEl.appendChild(addButton);
  if (!books.length) libraryEl.appendChild(libraryHint('No books yet. Tap “+ Add EPUB”, or drop an EPUB file here.'));
}

function libraryHint(text) {
  const li = document.createElement('li');
  li.className = 'libraryHint';
  li.textContent = text;
  return li;
}

/** Next to the "Add EPUB" tile while the library is empty: where free books can be found. */
function librarySuggestion() {
  const li = document.createElement('li');
  li.className = 'librarySuggestion';
  const heading = document.createElement('h3');
  heading.textContent = 'Free books';
  const text = document.createElement('p');
  text.textContent = 'Project Gutenberg has thousands of free EPUBs. For example:';
  li.append(heading, text, externalLink('Dracula', GUTENBERG_EXAMPLE_URL), externalLink('More books', GUTENBERG_URL));
  return li;
}

function externalLink(label, href) {
  const link = document.createElement('a');
  link.className = 'linkButton';
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  return link;
}

function setLibraryQuery(value) {
  if (librarySearchFieldEl.value !== value) librarySearchFieldEl.value = value;
  librarySearchClearEl.classList.toggle('hidden', !value);
  if (libraryQuery === value) return;
  libraryQuery = value;
  renderLibrary();
  libraryEl.scrollTop = 0;
}

/**
 * Reads the authors of books added before they were kept, the first time the library is
 * searched; until then nothing needs them.
 */
async function completeAuthors() {
  if (authorsCompleted) return;
  authorsCompleted = true;
  const missing = (await db.getAll('books')).filter((record) => typeof record.author !== 'string');
  if (!missing.length) return;
  try {
    await ensureEpubDepsLoaded();
  } catch (error) {
    log.warn('Could not load the EPUB reader to find authors:', error);
    return;
  }
  for (const record of missing) {
    record.author = await readAuthor(record.blob);
    await db.put('books', record);
  }
  if (libraryQuery.trim() || librarySort === 'author') await renderLibrary();
}

/**
 * The authors named in the package document: its creators, less those whose role says they
 * are not the author (an editor or illustrator). Empty when there are none or the file can't
 * be read; books come from anywhere, so nothing here may throw.
 */
async function readAuthor(blob) {
  try {
    const zip = await window.JSZip.loadAsync(blob);
    const container = await readSmall(zip, 'META-INF/container.xml');
    const parser = new DOMParser();
    const rootfile = container && parser.parseFromString(container, 'application/xml').getElementsByTagNameNS('*', 'rootfile')[0];
    const packagePath = rootfile?.getAttribute('full-path');
    const document = packagePath && await readSmall(zip, packagePath);
    if (!document) return '';
    const creators = [...parser.parseFromString(document, 'application/xml').getElementsByTagNameNS(DC_NAMESPACE, 'creator')]
      .filter((creator) => {
        const role = [...creator.attributes].find((attribute) => attribute.localName === 'role')?.value;
        return !role || role === 'aut';
      })
      .map((creator) => cleanTitle(creator.textContent))
      .filter(Boolean);
    return cleanTitle(creators.join(', '));
  } catch (error) {
    log.debug('Could not read the author:', error);
    return '';
  }
}

// --- Book info ------------------------------------------------------------------

/** Contributor roles shown in the info panel, by their MARC relator codes. */
const INFO_ROLES = [['trl', 'Translator'], ['edt', 'Editor'], ['ill', 'Illustrator'], ['art', 'Illustrator'], ['nrt', 'Narrator']];

/**
 * What the package document says about the book, beyond what epub.js reads: who did what,
 * subjects, series and the EPUB version. Empty when the file can't be read.
 */
async function readPackageInfo(blob) {
  try {
    const zip = await window.JSZip.loadAsync(blob);
    const container = await readSmall(zip, 'META-INF/container.xml');
    const parser = new DOMParser();
    const rootfile = container && parser.parseFromString(container, 'application/xml').getElementsByTagNameNS('*', 'rootfile')[0];
    const packagePath = rootfile?.getAttribute('full-path');
    const text = packagePath && await readSmall(zip, packagePath);
    if (!text) return {};
    const opf = parser.parseFromString(text, 'application/xml');
    const pkg = opf.documentElement;
    const dc = (name) => [...opf.getElementsByTagNameNS(DC_NAMESPACE, name)];
    const metas = [...opf.getElementsByTagNameNS('*', 'meta')];
    // EPUB 3 refines an element by its id; EPUB 2 puts the role on the element itself.
    const refined = (element, property) => {
      const id = element.getAttribute('id');
      const meta = id && metas.find((item) => item.getAttribute('refines') === `#${id}` && item.getAttribute('property') === property);
      return meta?.textContent.trim() || '';
    };
    const roleOf = (element) => [...element.attributes].find((attribute) => attribute.localName === 'role')?.value || refined(element, 'role');
    const contributors = [...dc('creator'), ...dc('contributor')].map((element) => ({
      name: cleanTitle(element.textContent),
      role: roleOf(element) || (element.localName === 'creator' ? 'aut' : 'ctb'),
    })).filter((item) => item.name);
    const named = (role) => [...new Set(contributors.filter((item) => item.role === role).map((item) => item.name))].join(', ');

    const series = metas
      .filter((meta) => meta.getAttribute('property') === 'belongs-to-collection' && refined(meta, 'collection-type') !== 'set')
      .map((meta) => ({ name: cleanTitle(meta.textContent), position: refined(meta, 'group-position') }));
    const calibre = metas.find((meta) => meta.getAttribute('name') === 'calibre:series');
    if (!series.length && calibre) {
      const index = metas.find((meta) => meta.getAttribute('name') === 'calibre:series_index')?.getAttribute('content') || '';
      series.push({ name: cleanTitle(calibre.getAttribute('content')), position: index.replace(/\.0+$/, '') });
    }

    const roles = {};
    for (const [code, label] of INFO_ROLES) {
      const names = named(code);
      if (names) roles[label] = roles[label] ? `${roles[label]}, ${names}` : names;
    }
    return {
      version: /^\d+(\.\d+)*$/.test(pkg.getAttribute('version') || '') ? pkg.getAttribute('version') : '',
      roles,
      contributors: named('ctb'),
      subjects: [...new Set(dc('subject').map((element) => cleanTitle(element.textContent)).filter(Boolean))].join('; '),
      series: series.filter((item) => item.name).map((item) => (item.position ? `${item.name}, book ${item.position}` : item.name)).join('; '),
      languages: [...new Set(dc('language').map((element) => element.textContent.trim()).filter(Boolean))],
      rights: cleanTitle(dc('rights')[0]?.textContent),
      modified: metas.find((meta) => meta.getAttribute('property') === 'dcterms:modified')?.textContent.trim() || '',
    };
  } catch (error) {
    log.debug('Could not read the package document:', error);
    return {};
  }
}

/** A language's name in the reader's language, or its code when the browser doesn't know it. */
function languageName(tag) {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(tag) || tag;
  } catch (error) {
    return tag;
  }
}

/** A date from the book: a year alone stays a year; a full date shows as one. */
function bookDate(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^\d{4}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return cleanTitle(text);
  if (/^\d{4}-01-01(T00:00(:00)?Z?)?$/.test(text)) return String(date.getUTCFullYear());
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function dateTime(millis) {
  if (!millis) return '';
  return new Date(millis).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function fileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Plain text from a description that may be HTML; nothing in it runs or loads. */
function plainText(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  doc.querySelectorAll('p, div, li').forEach((block) => block.append('\n\n'));
  return (doc.body?.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

/**
 * The open book's details, built in full before the panel switches to them, so it draws once.
 * Rows without a value are left out.
 */
async function showInfo() {
  const record = currentRecord;
  const opened = book;
  if (!record || !opened) return;
  const metadata = opened.packaging?.metadata || {};
  const extra = await readPackageInfo(record.blob);
  let sha256 = '';
  try {
    const digest = await crypto.subtle.digest('SHA-256', await record.blob.arrayBuffer());
    sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('').match(/.{16}/g).join(' ');
  } catch (error) {
    log.debug('Could not hash the book:', error);
  }
  // The book may have changed while the file was read.
  if (record !== currentRecord) return;

  const authors = record.author || cleanTitle(metadata.creator);
  const languages = (extra.languages?.length ? extra.languages : [metadata.language].filter(Boolean)).map(languageName);
  const location = rendition?.currentLocation?.();
  const section = location?.start?.cfi ? opened.section(location.start.cfi) : null;
  const entry = section ? tocEntryFor(section.href) : null;
  const chapters = tocEntries.filter((item) => item.depth === 0 && item.number).length;
  const progress = progressPercentEl.textContent.trim();
  const fixed = metadata.layout === 'pre-paginated';

  const groups = [
    ['Book', [
      ['Author', authors],
      ...Object.entries(extra.roles || {}),
      ['Contributor', extra.contributors],
      ['Publisher', cleanTitle(metadata.publisher)],
      ['Published', bookDate(metadata.pubdate)],
      ['Language', [...new Set(languages)].join(', ')],
      ['Series', extra.series],
      ['Subjects', extra.subjects],
      ['Identifier', cleanTitle(metadata.identifier)],
      ['Rights', extra.rights || cleanTitle(metadata.rights)],
      ['Updated', bookDate(extra.modified || metadata.modified_date)],
    ]],
    ['Reading', [
      ['Progress', /\d/.test(progress) ? progress : ''],
      ['Chapter', entry ? (entry.number && chapters ? `${entry.title} (${entry.number} of ${chapters})` : entry.title) : ''],
      ['Bookmarks', bookmarksOf().length ? String(bookmarksOf().length) : ''],
      ['Added', dateTime(record.createdAt)],
      ['Last opened', dateTime(record.lastOpened)],
    ]],
    ['File', [
      ['File name', cleanTitle(record.name)],
      ['Size', fileSize(record.blob?.size)],
      ['Format', `EPUB${extra.version ? ` ${extra.version}` : ''}, ${fixed ? 'fixed layout' : 'reflowable'}`],
      ['Direction', metadata.direction === 'rtl' ? 'Right to left' : metadata.direction === 'ltr' ? 'Left to right' : ''],
      ['SHA-256', sha256],
    ]],
  ];

  const header = document.createElement('div');
  header.className = 'infoHeader';
  if (record.coverDataUrl?.startsWith('data:')) {
    const cover = document.createElement('img');
    cover.className = 'infoCover';
    cover.src = record.coverDataUrl;
    cover.alt = '';
    header.append(cover);
  }
  const names = document.createElement('div');
  const title = document.createElement('h2');
  title.className = 'infoTitle';
  title.dir = 'auto';
  title.textContent = record.title || record.name;
  names.append(title);
  if (authors) {
    const byline = document.createElement('p');
    byline.className = 'infoByline';
    byline.dir = 'auto';
    byline.textContent = authors;
    names.append(byline);
  }
  header.append(names);

  const parts = [header];
  const description = plainText(metadata.description);
  if (description) {
    const text = document.createElement('p');
    text.className = 'infoDescription clamped';
    text.dir = 'auto';
    text.textContent = description;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'infoMore hidden';
    more.textContent = 'More';
    more.addEventListener('click', () => {
      const open = text.classList.toggle('clamped');
      more.textContent = open ? 'More' : 'Less';
    });
    parts.push(text, more);
    // Only when there is more than the six lines show.
    requestAnimationFrame(() => more.classList.toggle('hidden', text.scrollHeight <= text.clientHeight + 1));
  }

  for (const [name, rows] of groups) {
    const shown = rows.filter(([, value]) => value && String(value).trim());
    if (!shown.length) continue;
    const group = document.createElement('section');
    group.className = 'infoGroup';
    const heading = document.createElement('h3');
    heading.textContent = name;
    const list = document.createElement('dl');
    for (const [label, value] of shown) {
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.dir = 'auto';
      detail.textContent = value;
      list.append(term, detail);
    }
    group.append(heading, list);
    parts.push(group);
  }

  infoContentEl.replaceChildren(...parts);
  switchPanelSection('info');
  document.getElementById('infoSection').scrollTop = 0;
}

/** A file in the book, when it is small enough to be what it claims; nothing otherwise. */
async function readSmall(zip, path) {
  const entry = zip.file(path);
  // The size the zip's directory gives; JSZip refuses a file that turns out bigger than that.
  if (!entry || entry._data?.uncompressedSize > MAX_PACKAGE_BYTES) return null;
  return entry.async('string');
}

/**
 * A title fit to show: on one line, and not so long that it overflows. Titles come from files,
 * so they can be anything.
 */
function cleanTitle(title) {
  const clean = (title || '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
  return clean.length > MAX_TITLE_LENGTH ? clean.slice(0, MAX_TITLE_LENGTH) : clean;
}

/** Lower case, without accents or vowel points, on one line. */
function fold(text) {
  return text.normalize('NFD').replace(MARKS, '').replace(/\s+/g, ' ').toLowerCase();
}

/** The contents list, flat, numbered as in the footer ("2.3"). */
function buildTocEntries(items) {
  const entries = [];
  const visit = (list, depth, parentNumber) => {
    // Deeper levels than any real book has are left out rather than recursed into.
    if (depth > MAX_TOC_DEPTH) return;
    let count = 0;
    for (const item of list) {
      let number = '';
      if (item.href) {
        count++;
        number = parentNumber ? `${parentNumber}.${count}` : `${count}`;
      }
      entries.push({
        title: cleanTitle(item.label || item.title) || cleanTitle(item.href) || 'Untitled',
        href: item.href || '',
        path: (item.href || '').split('#')[0],
        depth,
        number,
      });
      if (item.subitems?.length) visit(item.subitems, depth + 1, number || parentNumber);
    }
  };
  visit(items, 0, '');
  return entries;
}

/**
 * Stands in for a missing table of contents: one entry per section of the reading order, in
 * order, numbered until their headings are found (see findSectionTitles).
 */
function buildSections() {
  const entries = [];
  book?.spine?.each((section) => {
    if (!section.linear) return;
    const number = `${entries.length + 1}`;
    entries.push({ title: `Section ${number}`, href: section.href, path: section.href, depth: 0, number, section });
  });
  return entries;
}

/**
 * Names the sections of a book without a table of contents after the first heading in each,
 * in the background, so the book opens as fast as any other.
 */
async function findSectionTitles(opened) {
  for (const entry of tocEntries) {
    if (book !== opened || !entry.section) return;
    try {
      const heading = await withSectionDocument(opened, entry.section, (doc) => doc.querySelector('h1, h2, h3, h4, h5, h6')?.textContent);
      const title = cleanTitle(heading);
      if (title) entry.title = title;
    } catch (error) {
      log.debug('Could not read a section heading:', error);
    }
  }
  if (book !== opened) return;
  renderToc();
  if (rendition?.location) updateChapterInfo(rendition.location);
}

/**
 * Runs read on a section's own document, loaded apart from the page showing it, and lets the
 * document go after unless it was already loaded.
 */
async function withSectionDocument(opened, section, read) {
  const loaded = !!section.contents;
  const contents = await section.load(opened.load.bind(opened));
  try {
    return read(contents.ownerDocument);
  } finally {
    if (!loaded) section.unload();
  }
}

/** The contents list, or a note saying why there is none, or what stands in for it. */
// --- Bookmarks ---------------------------------------------------------------
// A bookmark keeps the place where its page started, and the words there. A font or size
// change moves the place to another page; the bookmark goes with it.

function bookmarksOf() {
  return currentRecord?.bookmarks || [];
}

function compareCfi(a, b) {
  try {
    return new ePub.CFI().compare(a, b);
  } catch {
    return 0;
  }
}

/** Which bookmark is on the page showing: its place in the list, or -1. */
function bookmarkOnPage(location) {
  const start = location?.start?.cfi;
  const end = location?.end?.cfi;
  if (!start || !end) return -1;
  return bookmarksOf().findIndex((bookmark) => compareCfi(bookmark.cfi, start) >= 0 && compareCfi(bookmark.cfi, end) <= 0);
}

function setPageBookmark(index) {
  pageBookmark = index;
  const label = index >= 0 ? 'Remove bookmark' : 'Bookmark this page';
  bookmarkToggleEl.setAttribute('aria-pressed', String(index >= 0));
  bookmarkToggleEl.title = label;
  bookmarkToggleEl.setAttribute('aria-label', label);
}

/** The words from the place on, about a line and a half of them; null for a page without text. */
function wordsAt(cfi) {
  try {
    const range = rendition.getRange(cfi);
    const doc = range?.startContainer?.ownerDocument;
    if (!doc?.body) return null;
    const rest = doc.createRange();
    rest.setStart(range.startContainer, range.startOffset);
    rest.setEnd(doc.body, doc.body.childNodes.length);
    const text = collapse(rest.toString()).trim();
    return text ? takeWords(text, 100) : null;
  } catch (error) {
    log.debug('Could not read the bookmark\'s words:', error);
    return null;
  }
}

/** Adds a bookmark where the page starts, or removes the one the page has. */
async function toggleBookmark() {
  if (!rendition || !currentRecord) return;
  const list = bookmarksOf();
  if (pageBookmark >= 0) {
    await saveBookmarks(list.filter((_, index) => index !== pageBookmark));
    setPageBookmark(-1);
    return;
  }
  const start = rendition.currentLocation?.()?.start;
  if (!start?.cfi) return;
  const added = { cfi: start.cfi, href: start.href || null, text: wordsAt(start.cfi) };
  const sorted = [...list, added].sort((a, b) => compareCfi(a.cfi, b.cfi));
  await saveBookmarks(sorted);
  setPageBookmark(sorted.indexOf(added));
}

async function saveBookmarks(list) {
  if (!currentRecord) return;
  currentRecord.bookmarks = list;
  await db.put('books', currentRecord);
  updateBookmarks();
}

async function removeBookmark(index) {
  const list = bookmarksOf();
  if (!(index >= 0 && index < list.length)) return;
  await saveBookmarks(list.filter((_, each) => each !== index));
  setPageBookmark(bookmarkOnPage(rendition?.currentLocation?.()));
}

/** The tab shows while the book has bookmarks; removing the last one goes back to Contents. */
function updateBookmarks() {
  const empty = !bookmarksOf().length;
  navBookmarksEl.classList.toggle('hidden', empty);
  if (getActivePanelSection() !== 'bookmarks') return;
  if (empty) switchPanelSection('contents');
  else renderBookmarks();
}

function renderBookmarks() {
  bookmarkListEl.innerHTML = '';
  bookmarkListEl.dir = tocListEl.dir;
  bookmarksOf().forEach((bookmark, index) => {
    const li = document.createElement('li');
    li.className = 'bookmarkRow';
    const open = document.createElement('button');
    open.className = 'searchItem bookmarkItem';
    open.dataset.index = index;
    const chapter = tocEntryFor(bookmark.href)?.title;
    if (chapter) {
      const name = document.createElement('span');
      name.className = 'searchChapter';
      name.dir = 'auto';
      name.textContent = chapter;
      open.appendChild(name);
    }
    const text = document.createElement('span');
    text.className = 'searchText bookmarkText';
    text.dir = 'auto';
    text.textContent = bookmark.text ? `${bookmark.text}…` : 'A page without text';
    open.appendChild(text);
    const remove = document.createElement('button');
    remove.className = 'bookmarkRemove';
    remove.dataset.index = index;
    remove.title = 'Remove bookmark';
    remove.setAttribute('aria-label', 'Remove bookmark');
    remove.textContent = '✕';
    li.append(open, remove);
    bookmarkListEl.appendChild(li);
  });
}

async function goToBookmark(index) {
  const bookmark = bookmarksOf()[index];
  if (!bookmark || !rendition) return;
  // A jump to a bookmark starts a new trail; Back no longer returns to old links.
  clearLinkHistory();
  showEnd(false);
  keptPlace = null;
  try {
    await rendition.display(bookmark.cfi);
    closePanel();
  } catch (error) {
    log.warn('Failed to open bookmark:', error);
  }
}

function renderToc() {
  if (!tocListEl) return;
  tocListEl.innerHTML = '';
  const note = !book
    ? 'Open a book to see its table of contents.'
    : !tocEntries.length
      ? 'This book has no table of contents.'
      : showsSections
        ? 'This book has no table of contents. Its sections, in order:'
        : null;
  if (note) {
    const li = document.createElement('li');
    li.className = 'meta';
    li.textContent = note;
    tocListEl.appendChild(li);
  }

  // Bold chapters only where there are sections under them to tell them from.
  const nested = tocEntries.some((entry) => entry.depth > 0);
  const foldable = tocEntries.length > TOC_FOLD_THRESHOLD;
  // Entries deeper than this are inside a folded entry.
  let hiddenBelow = Infinity;
  tocEntries.forEach((entry, index) => {
    if (entry.depth > hiddenBelow) return;
    hiddenBelow = tocFolded.has(index) ? entry.depth : Infinity;
    const li = document.createElement('li');
    li.className = 'tocRow';
    // Sections sit in from their chapter, line and all; deeper ones keep the deepest indent.
    li.style.marginInlineStart = `${Math.min(entry.depth, MAX_INDENT_DEPTH) * TOC_INDENT_PX}px`;
    const btn = document.createElement('button');
    btn.className = 'tocItem';
    btn.classList.toggle('top', nested && entry.depth === 0);
    btn.classList.toggle('active', index === tocActive);
    btn.dataset.href = entry.href;
    btn.dataset.index = index;
    btn.textContent = entry.title;
    btn.disabled = !entry.href;
    li.appendChild(btn);
    if (foldable && tocHasSections(index)) {
      const isFolded = tocFolded.has(index);
      const fold = document.createElement('button');
      fold.className = 'tocFold';
      fold.classList.toggle('folded', isFolded);
      fold.dataset.index = index;
      fold.setAttribute('aria-expanded', String(!isFolded));
      const label = isFolded ? 'Show sections' : 'Hide sections';
      fold.title = label;
      fold.setAttribute('aria-label', label);
      fold.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#icon-fold-${isFolded ? 'closed' : 'open'}"/></svg>`;
      li.appendChild(fold);
    }
    tocListEl.appendChild(li);
  });
}

function tocHasSections(index) {
  const next = tocEntries[index + 1];
  return Boolean(next) && next.depth > tocEntries[index].depth;
}

/** A long list starts with every entry folded; the page showing unfolds its way. */
function resetTocFolds() {
  tocFolded.clear();
  tocActive = -1;
  if (tocEntries.length <= TOC_FOLD_THRESHOLD) return;
  tocEntries.forEach((_, index) => {
    if (tocHasSections(index)) tocFolded.add(index);
  });
}

/** Shows the entry, and its own sections; true if anything was folded. */
function unfoldTocTo(index) {
  let changed = tocFolded.delete(index);
  let depth = tocEntries[index].depth;
  for (let each = index - 1; each >= 0 && depth > 0; each--) {
    if (tocEntries[each].depth < depth) {
      changed = tocFolded.delete(each) || changed;
      depth = tocEntries[each].depth;
    }
  }
  return changed;
}

function toggleTocFold(index) {
  if (!tocFolded.delete(index)) tocFolded.add(index);
  renderToc();
}

function setTocActive(index) {
  if (index === tocActive) return;
  tocActive = index;
  if (index >= 0 && unfoldTocTo(index)) {
    renderToc();
    return;
  }
  tocListEl.querySelectorAll('.tocItem.active').forEach((item) => item.classList.remove('active'));
  tocListEl.querySelector(`.tocItem[data-index="${index}"]`)?.classList.add('active');
}

/** The first entry pointing at the section, as the footer names it. */
function tocEntryFor(sectionHref) {
  if (!sectionHref) return null;
  // Contents name files from where the contents file is, the spine from the package; the same
  // file can be named with more of its path in one than in the other.
  const samePath = (path) => path === sectionHref || sectionHref.endsWith(`/${path}`) || path.endsWith(`/${sectionHref}`);
  return tocEntries.find((entry) => entry.path && samePath(entry.path)) || null;
}

// A block holding one picture and no text is a page of a comic or a picture
// book, often in a box of fixed pixels (Kindle comics use 880 by 1280).
// Taller than the page, it spills onto blank pages after it; keep it to one.
function fitImagePages(doc) {
  if (!doc.getElementById('squidread-image-pages')) {
    const style = doc.createElement('style');
    style.id = 'squidread-image-pages';
    style.textContent = `
      .squidread-image-page {
        max-width: 100% !important;
        max-height: 90vh !important;
        overflow: hidden !important;
        break-inside: avoid;
      }
    `;
    doc.head.appendChild(style);
  }
  for (const el of doc.body.children) {
    if (el.textContent.trim()) continue;
    const sources = new Set(
      [...el.querySelectorAll('img, image')].map(
        (img) => img.getAttribute('src') || img.getAttribute('href') || img.getAttribute('xlink:href'),
      ),
    );
    if (sources.size === 1) el.classList.add('squidread-image-page');
  }
}

// Cache for injected iframes to avoid repeated DOM checks
const injectedIframes = new WeakSet();

function injectContentCSS() {
  // Minimal CSS - only prevent images from overflowing
  const iframes = document.querySelectorAll('.viewer iframe');
  iframes.forEach(iframe => {
    // Skip if already processed to reduce overhead
    if (injectedIframes.has(iframe)) return;
    
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) return;
      
      // Inject once per iframe document
      if (!doc.querySelector('#squidread-content-styles')) {
        const style = doc.createElement('style');
        style.id = 'squidread-content-styles';
        // epub.js caps img and svg at the page size in pixels. A percentage
        // cap would shrink them to nothing in a box that has no width of its
        // own, like the absolutely positioned pages of Kindle comics.
        style.textContent = `
          img, svg, video, canvas, iframe {
            height: auto !important;
          }
          video, canvas, iframe {
            max-width: 100% !important;
          }
          /* Taps turn pages; text selection swallows them */
          html, body {
            -webkit-user-select: none !important;
            user-select: none !important;
            -webkit-touch-callout: none !important;
            -webkit-tap-highlight-color: transparent;
          }
        `;
        doc.head.appendChild(style);
      }
      
      // Mark as processed
      injectedIframes.add(iframe);

      // Click/keydown handlers, links among them, are attached via rendition content hooks.
    } catch (e) {
      log.debug('Could not inject CSS into iframe:', e);
    }
  });
}

async function persistCurrentLocation() {
  try {
    if (!rendition || !currentRecord) return;
    const location = rendition.currentLocation?.();
    const cfi = location?.start?.cfi;
    if (!cfi) return;
    currentRecord.lastLocation = cfi;
    await db.put('books', currentRecord);
    log.debug('Persisted current location');
  } catch (error) {
    log.debug('Failed to persist current location:', error);
  }
}

function resizeRendition() {
  if (!rendition || !viewerEl) return;
  const rect = viewerEl.getBoundingClientRect();
  const width = Math.min(window.innerWidth, Math.floor(rect.width));
  const height = Math.min(window.innerHeight, Math.floor(rect.height));
  if (width > 0 && height > 0) {
    fixedViewerHeight = height;
    if (rendition.manager) rendition.manager.settings.gap = pageGap(width);
    rendition.resize(width, height);
  }
}

function queueViewerRedraw() {
  // Debounce resize-driven redraws to avoid excessive layout work.
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeRendition();
    lockIframeHeight();
    resizeTimer = null;
  }, 150);
}

function lockIframeHeight() {
  if (!viewerEl || !fixedViewerHeight) return;
  const height = Math.min(window.innerHeight, fixedViewerHeight);
  const iframes = document.querySelectorAll('.viewer iframe');
  iframes.forEach((iframe) => {
    try {
      const doc = iframe.contentDocument || iframe.contentWindow.document;
      if (!doc) return;
      const container = doc.querySelector('.epub-container');
      const view = doc.querySelector('.epub-view');
      if (!container && !view) return;
      iframe.style.height = `${height}px`;
      iframe.style.minHeight = `${height}px`;
      if (container) {
        container.style.height = `${height}px`;
        container.style.minHeight = `${height}px`;
      }
      if (view) {
        view.style.height = `${height}px`;
        view.style.minHeight = `${height}px`;
      }
    } catch (e) {
      log.debug('Could not lock iframe height:', e);
    }
  });
}

async function loadBook(id) {
  log.info('Opening book:', id);
  const record = await db.get('books', id);
  if (!record) return;

  closePanel();
  clearViewer();
  setViewerEmptyState(false);
  currentRecord = record;
  localStorage.setItem('lastOpenedBookId', id);
  // The book's own style, or the shared one, before its pages are laid out.
  setStyleValues(styleOf(record));
  updateOwnStyleSwitch();
  applyFontSize();
  updateLayoutControls();
  updateFontPicker();
  
  // Update last opened timestamp
  currentRecord.lastOpened = Date.now();
  await db.put('books', currentRecord);
  
  // Re-render library to update order
  await renderLibrary();

  // Update menu title with book title
  if (menuTitleEl) {
    menuTitleEl.textContent = record.title || record.name || 'Squidread';
  }

  try {
    await ensureEpubDepsLoaded();
    log.info('Creating ePub instance from blob');
    book = ePub(record.blob);
    log.info('Waiting for book to open');
    await book.opened;
    log.info('Book opened successfully');
  } catch (error) {
    log.error('Failed to open book:', error);
    showToast('Failed to open book');
    throw error;
  }
  
  // Right to left as the book's page progression says, or by its language when it says nothing.
  const metadata = book.packaging?.metadata || {};
  const pageDir = metadata.direction;
  isRTL = pageDir === 'rtl' || (pageDir !== 'ltr' && RTL_LANGUAGES.has(String(metadata.language || '').toLowerCase().split('-')[0]));
  // epub.js lays out pages from this too.
  if (isRTL) metadata.direction = 'rtl';
  
  // Set TOC direction
  tocListEl.dir = isRTL ? 'rtl' : 'ltr';
  searchListEl.dir = tocListEl.dir;

  // The contents first, so the footer can name the chapter of the first page shown. epub.js
  // never settles the contents of a book whose contents file is broken; its sections stand in.
  try {
    const nav = await Promise.race([book.loaded.navigation, wait(NAVIGATION_WAIT_MS)]);
    tocEntries = buildTocEntries(nav?.toc || []);
  } catch (error) {
    log.warn('Failed to load TOC:', error);
    tocEntries = [];
  }
  showsSections = !tocEntries.length;
  if (showsSections) tocEntries = buildSections();
  resetTocFolds();
  // Nor the book's list of printed pages, which it needs to report where each page is.
  book.pageList ??= { pageFromCfi: () => -1, destroy() {} };
  renderToc();
  contentsToolsEl.classList.remove('hidden');
  // Fixed-layout pages have no words of their own to keep a bookmark by.
  bookmarkToggleEl.classList.toggle('hidden', metadata.layout === 'pre-paginated');
  updateBookmarks();

  const opened = book;
  const styleSheets = new Map();
  opened.spine.hooks.content.register((doc, section) => keepPageBreaks(opened, doc, section, styleSheets).catch((error) => {
    log.debug('Could not keep page breaks:', error);
  }));
  
  rendition = book.renderTo('viewer', {
    width: '100%',
    height: '100%',
    spread: 'none',
    gap: pageGap(viewerEl.getBoundingClientRect().width),
    // Books' own scripts stay off: their pages share the reader's origin, so a script could
    // read every stored book, change the reader, or replace its offline copy.
    allowScriptedContent: false,
  });

  rendition.hooks.content.register((contents) => {
    try {
      const doc = contents?.document;
      if (!doc?.body) return;

      if (!doc.body.dataset.squidreadContentHooksBound) {
        doc.body.dataset.squidreadContentHooksBound = '1';
        doc.addEventListener('click', handleRenditionContentPointer, true);
        doc.addEventListener('keydown', handleReaderKeydown);
        doc.addEventListener('touchstart', handleTouchStart, { passive: true });
        doc.addEventListener('touchend', handleTouchEnd);
      }
      fitImagePages(doc);
      applyReadingStyles(contents);
      markContents(contents);
    } catch (error) {
      log.debug('Failed to bind rendition content hooks:', error);
    }
  });

  rendition.on('relocated', async (location) => {
    log.debug('Relocated:', location?.start?.cfi);
    isTurningPage = false;
    lockIframeHeight();
    injectContentCSS();
    updatePosition(location);
    // Moved away from the end, by the contents or a new layout: the page itself shows.
    if (!location?.atEnd) showEnd(false);
    if (!searchBarEl.classList.contains('hidden')) placeSearchBar();
    setPageBookmark(bookmarkOnPage(location));
    currentRecord.lastLocation = location?.start?.cfi || null;
    await db.put('books', currentRecord);
  });

  try {
    // Use paginated (page-by-page) flow, not scrolled
    rendition.flow('paginated');
    
    await rendition.display(record.lastLocation || undefined);
    
    // Apply current font size setting and theme colours
    applyFontSize();
    applyBookTheme();
    
    // Wait a bit for the iframe to be created
    await wait(50);
    
    // Single batch of layout operations
    resizeRendition();
    
    // Use Promise-based delays instead of multiple setTimeout for efficiency
    await wait(0);
    resizeRendition();
    lockIframeHeight();
    
    await wait(150);
    injectContentCSS();
    
    log.info('Displayed rendition');
    
    // The font size again, now that the pages exist.
    applyFontSize();
    
    // Final CSS injection
    await wait(150);
    injectContentCSS();
  } catch (error) {
    log.error('Failed to display EPUB:', error);
  }

  if (showsSections) findSectionTitles(book);

  book.ready.then(async () => {
    try {
      await book.locations.generate(1024);
      locationsReady = true;
      log.debug('Locations generated');
    } catch (error) {
      log.warn('Location generation failed', error);
    }
  });
}

// Every way of opening or closing the menu goes through here, so the page behind it is
// always unreachable while it is open and focus always goes back where it came from.
let panelReturnFocus = null;
function setPanelOpen(open) {
  if (open === !panelEl.classList.contains('hidden')) return;
  panelEl.classList.toggle('hidden', !open);
  readerEl.inert = open;
  if (open) {
    panelReturnFocus = document.activeElement;
    panelEl.focus();
  } else {
    if (panelReturnFocus?.isConnected) panelReturnFocus.focus();
    panelReturnFocus = null;
  }
}

function togglePanel() {
  setPanelOpen(panelEl.classList.contains('hidden'));
  
  // If opening panel and no book is loaded, switch to Library tab
  if (!panelEl.classList.contains('hidden') && !currentRecord) {
    switchPanelSection('library');
  }
}

function closePanel() {
  setPanelOpen(false);
}


function adjustFontSize(delta) {
  setFontSize(currentFontSize + delta);
}

function resetFontSize() {
  setFontSize(1.0);
}

function setFontSize(value) {
  // Round to one decimal so repeated steps don't drift.
  const size = Math.max(0.5, Math.min(2.0, Math.round(value * 10) / 10));
  if (size === currentFontSize) return;
  // epub.js keeps the page's number in the chapter, not its words, so a bigger size would show
  // text from before them. The words are kept for further changes until the page is turned.
  keptPlace ??= rendition?.currentLocation?.()?.start?.cfi || null;
  currentFontSize = size;
  applyFontSize();
  storeStyle('fontSize', currentFontSize);
  restorePlace(KEEP_PLACE_TRIES);
}

/**
 * Turns to the page the kept words are now on, once the new layout has settled; epub.js moves
 * the page again as it adjusts, so it looks a few times.
 */
function restorePlace(tries) {
  clearTimeout(placeTimer);
  placeTimer = setTimeout(async () => {
    if (!keptPlace || !rendition) return;
    if (pagePosition(keptPlace) === null) {
      await rendition.display(keptPlace).catch((error) => log.debug('Could not keep the place:', error));
    }
    if (tries > 1) restorePlace(tries - 1);
  }, KEEP_PLACE_MS);
}

function applyFontSize() {
  const fontSizeValueEl = document.querySelector('#fontSizeReset .value');
  if (fontSizeValueEl) fontSizeValueEl.textContent = `${Math.round(currentFontSize * 100)}%`;
  if (!rendition) return;
  
  // Apply font size to the book's body element
  rendition.themes.fontSize(`${currentFontSize}em`);
  log.debug(`Font size adjusted to ${currentFontSize}em`);
}

// --- Aa: line spacing, margins, justification and fonts ----------------------

const MIN_LINE_HEIGHT = 1.0;
const MAX_LINE_HEIGHT = 2.0;
const LINE_HEIGHT_STEP = 0.1;
// Where the first step from the book's own line height starts.
const BOOK_LINE_HEIGHT = 1.5;
const MIN_PAGE_MARGINS = 0;
const MAX_PAGE_MARGINS = 3;
const PAGE_MARGINS_STEP = 0.5;
// The book's own alignment, ragged ('off'), justified ('on'), or justified and hyphenated.
const JUSTIFY_MODES = ['book', 'off', 'on', 'hyphenated'];
const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const FONT_WEIGHTS = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
  medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
};
// `Family-BoldItalic`, `Family_Light`, `Family Bold Italic`; anything else is a regular face.
const STYLED_FONT_NAME = new RegExp(
  `^(.+?)[-_ ](${Object.keys(FONT_WEIGHTS).sort((a, b) => b.length - a.length).join('|')})?(?:[-_ ]?(italic|oblique))?$`,
  'i',
);
const READING_STYLES_ID = 'squidread-reading-styles';

// Null for the book's own line height; a multiple of the font size otherwise.
let lineHeight = null;
// A factor for the space beside the text; 1 is epub.js's own.
let pageMargins = 1;
let justify = 'book';
// A family from the fonts folder; null for the book's own fonts.
let fontFamily = null;
// The faces read from the folder: { name, family, weight, italic, blob }.
let fontFaces = [];
let fontFamilies = [];
// The folder's name, once one has been chosen.
let fontsFolder = null;
let fontFaceCss = null;
let fontUrls = [];

function loadReadingStyles() {
  setStyleValues(sharedStyle());
  fontsFolder = localStorage.getItem('squidreadFontsFolder');
  updateLayoutControls();
}

// --- All books | This book: the Aa settings, shared or the open book's own

const STYLE_KEYS = {
  fontSize: 'squidreadFontSize',
  lineHeight: 'squidreadLineHeight',
  pageMargins: 'squidreadMargins',
  justify: 'squidreadJustify',
  fontFamily: 'squidreadFontFamily',
};

/** The shared style, which every book without its own follows. */
function sharedStyle() {
  const stored = {};
  for (const [key, name] of Object.entries(STYLE_KEYS)) stored[key] = localStorage.getItem(name);
  return validStyle(stored);
}

/** Values out of range or of the wrong kind fall back to the defaults. */
function validStyle(style) {
  const fontSize = parseFloat(style?.fontSize);
  const height = parseFloat(style?.lineHeight);
  const margins = parseFloat(style?.pageMargins);
  return {
    fontSize: fontSize >= 0.5 && fontSize <= 2 ? tenths(fontSize) : 1,
    lineHeight: height >= MIN_LINE_HEIGHT && height <= MAX_LINE_HEIGHT ? tenths(height) : null,
    pageMargins: margins >= MIN_PAGE_MARGINS && margins <= MAX_PAGE_MARGINS ? tenths(margins) : 1,
    justify: JUSTIFY_MODES.includes(style?.justify) ? style.justify : 'book',
    fontFamily: typeof style?.fontFamily === 'string' && style.fontFamily ? style.fontFamily : null,
  };
}

function setStyleValues(style) {
  currentFontSize = style.fontSize;
  lineHeight = style.lineHeight;
  pageMargins = style.pageMargins;
  justify = style.justify;
  fontFamily = style.fontFamily;
}

/** Keeps a changed setting with the open book while it has its own style, otherwise shared. */
function storeStyle(key, value) {
  if (currentRecord?.ownStyle && currentRecord.style) {
    currentRecord.style = { ...currentRecord.style, [key]: value ?? (key === 'justify' ? 'book' : null) };
    db.put('books', currentRecord).catch((error) => log.warn('Could not save the book\'s style:', error));
    return;
  }
  if (value === null || value === undefined) localStorage.removeItem(STYLE_KEYS[key]);
  else localStorage.setItem(STYLE_KEYS[key], String(value));
}

/** The style a book reads in: its own while it has that on, otherwise the shared one. */
function styleOf(record) {
  return record?.ownStyle && record.style ? validStyle(record.style) : sharedStyle();
}

/**
 * Turns the open book's own style on or off. The first time on, it starts as a copy of the
 * shared style; turned off, it is kept, so turning it on again brings it back.
 */
async function setOwnStyle(own) {
  const record = currentRecord;
  if (!record || Boolean(record.ownStyle) === own) return;
  if (own && !record.style) record.style = sharedStyle();
  record.ownStyle = own;
  await db.put('books', record);
  if (record !== currentRecord) return;
  const before = pageMargins;
  setStyleValues(styleOf(record));
  updateOwnStyleSwitch();
  applyFontSize();
  updateFontPicker();
  restyle();
  if (pageMargins !== before) relayoutMargins();
}

/** Hidden until there is a second book to differ from; then the pressed side is the style in use. */
async function updateOwnStyleSwitch() {
  const record = currentRecord;
  const group = document.getElementById('ownStyle');
  const many = record ? (await db.getAll('books')).length > 1 : false;
  if (record !== currentRecord) return;
  group.classList.toggle('hidden', !many);
  const own = Boolean(record?.ownStyle);
  group.querySelectorAll('[data-own-style]').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.ownStyle === 'true') === own));
  });
}

function wireReadingStyleEvents() {
  document.getElementById('lineHeightDecrease').addEventListener('click', () => setLineHeight((lineHeight ?? BOOK_LINE_HEIGHT) - LINE_HEIGHT_STEP));
  document.getElementById('lineHeightIncrease').addEventListener('click', () => setLineHeight((lineHeight ?? BOOK_LINE_HEIGHT) + LINE_HEIGHT_STEP));
  document.getElementById('lineHeightReset').addEventListener('click', () => setLineHeight(null));
  document.getElementById('marginsDecrease').addEventListener('click', () => setPageMargins(pageMargins - PAGE_MARGINS_STEP));
  document.getElementById('marginsIncrease').addEventListener('click', () => setPageMargins(pageMargins + PAGE_MARGINS_STEP));
  document.getElementById('marginsReset').addEventListener('click', () => setPageMargins(1));
  document.querySelectorAll('[data-justify]').forEach((button) => {
    button.addEventListener('click', () => setJustify(button.dataset.justify));
  });
  document.querySelectorAll('[data-own-style]').forEach((button) => {
    button.addEventListener('click', () => setOwnStyle(button.dataset.ownStyle === 'true'));
  });
  document.getElementById('fontPrevious').addEventListener('click', () => cycleFont(-1));
  document.getElementById('fontNext').addEventListener('click', () => cycleFont(1));
  // Without fonts, the middle button asks for the folder, also to replace an empty one.
  document.getElementById('fontName').addEventListener('click', () => {
    if (fontFamilies.length) chooseFont();
    else chooseFontsFolder();
  });
  document.getElementById('fontDialogClose').addEventListener('click', () => document.getElementById('fontDialog').close());
  document.getElementById('fontsChange').addEventListener('click', () => {
    document.getElementById('fontDialog').close();
    chooseFontsFolder();
  });
  document.getElementById('fontsPicker').addEventListener('change', (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    readFontsFolder(files).catch((error) => log.warn('Could not read the fonts folder:', error));
  });
}

/** Stored as text, so 1.6 can come back as 1.6000000000000003 without rounding. */
function tenths(value) {
  return Math.round(value * 10) / 10;
}

function setLineHeight(value) {
  const height = value === null ? null : Math.max(MIN_LINE_HEIGHT, Math.min(MAX_LINE_HEIGHT, tenths(value)));
  if (height === lineHeight) return;
  lineHeight = height;
  storeStyle('lineHeight', height);
  restyle();
}

function setPageMargins(value) {
  const margins = Math.max(MIN_PAGE_MARGINS, Math.min(MAX_PAGE_MARGINS, tenths(value)));
  if (margins === pageMargins) return;
  pageMargins = margins;
  storeStyle('pageMargins', margins);
  relayoutMargins();
}

/** epub.js lays the page out again only when its size changes. */
function relayoutMargins() {
  updateLayoutControls();
  if (!rendition?.manager) return;
  keepPlace();
  // epub.js lays the page out again only when its size changes.
  rendition.manager._stageSize = undefined;
  resizeRendition();
  lockIframeHeight();
  restorePlace(KEEP_PLACE_TRIES);
}

function setJustify(value) {
  if (value === justify) return;
  justify = value;
  storeStyle('justify', value === 'book' ? null : value);
  restyle();
}

function setFontFamily(family) {
  if (family === currentFontFamily()) return;
  fontFamily = family;
  storeStyle('fontFamily', family);
  restyle();
}

/** The space beside the text, even so the columns line up: epub.js's own times the setting. */
function pageGap(width) {
  const own = Math.floor(width / 12);
  const gap = Math.round((own - (own % 2)) * pageMargins);
  return Math.max(0, gap - (gap % 2));
}

/** Keeps the words on the page for the layout change that follows, as a font size change does. */
function keepPlace() {
  keptPlace ??= rendition?.currentLocation?.()?.start?.cfi || null;
}

function restyle() {
  updateLayoutControls();
  if (!rendition) return;
  keepPlace();
  rendition.getContents().forEach(applyReadingStyles);
  restorePlace(KEEP_PLACE_TRIES);
}

/** The line spacing and margins show their values; tapping one goes back to the default. */
function updateLayoutControls() {
  document.querySelector('#lineHeightReset .value').textContent = lineHeight === null ? 'Original' : lineHeight.toFixed(1);
  document.querySelector('#marginsReset .value').textContent = `${Math.round(pageMargins * 100)}%`;
  document.querySelectorAll('[data-justify]').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.justify === justify ? 'true' : 'false');
  });
  updateFontPicker();
}

/** One style element per page, rewritten on every change. */
function applyReadingStyles(contents) {
  const doc = contents?.document;
  if (!doc?.head) return;
  let style = doc.getElementById(READING_STYLES_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = READING_STYLES_ID;
    doc.head.appendChild(style);
  }
  const css = readingCss();
  if (style.textContent !== css) style.textContent = css;
}

function readingCss() {
  const rules = [];
  if (lineHeight !== null) {
    rules.push(`html body, html body * { line-height: ${lineHeight} !important; }`);
  }
  if (justify !== 'book') {
    const align = justify === 'off' ? 'start' : 'justify';
    // Words stay whole unless hyphenation is chosen.
    const hyphens = justify === 'hyphenated' ? 'auto' : 'manual';
    rules.push(`html body, html body p, html body li, html body dd, html body blockquote { text-align: ${align} !important; -webkit-hyphens: ${hyphens} !important; hyphens: ${hyphens} !important; }`);
  }
  const family = currentFontFamily();
  if (family) {
    rules.push(fontFacesCss());
    // Code keeps its own font, so its columns still line up.
    rules.push(`html body, html body *:not(pre):not(code):not(kbd):not(samp):not(tt) { font-family: "${family}" !important; }`);
  }
  return rules.join('\n');
}

/** Made once per visit: blob addresses for every face, which the book's pages share. */
function fontFacesCss() {
  fontFaceCss ??= fontFaces.map((face) => `@font-face {
  font-family: "${face.family}";
  src: url("${fontUrl(face.blob)}");
  font-weight: ${face.weight};
  font-style: ${face.italic ? 'italic' : 'normal'};
}`).join('\n');
  return fontFaceCss;
}

function fontUrl(blob) {
  const url = URL.createObjectURL(blob);
  fontUrls.push(url);
  return url;
}

/** The family in use: null for the book's own fonts, or when the chosen one is gone. */
function currentFontFamily() {
  return fontFamily && fontFamilies.includes(fontFamily) ? fontFamily : null;
}

function updateFontPicker() {
  const name = document.getElementById('fontName');
  if (!name) return;
  let label;
  if (fontFamilies.length) label = currentFontFamily() ?? 'Original font';
  else if (fontsFolder !== null) label = 'Fonts folder is empty';
  else label = 'Choose fonts folder';
  name.querySelector('.value').textContent = label;
  name.title = label;
  // Nothing to step through without fonts: the middle button takes the whole row.
  document.getElementById('fontPrevious').classList.toggle('hidden', !fontFamilies.length);
  document.getElementById('fontNext').classList.toggle('hidden', !fontFamilies.length);
}

function cycleFont(step) {
  const options = [null, ...fontFamilies];
  const index = options.indexOf(currentFontFamily());
  setFontFamily(options[(index + step + options.length) % options.length]);
}

function chooseFont() {
  const dialog = document.getElementById('fontDialog');
  const list = document.getElementById('fontList');
  const current = currentFontFamily();
  list.replaceChildren(...[null, ...fontFamilies].map((family) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = family ?? 'Original font';
    button.setAttribute('aria-pressed', family === current ? 'true' : 'false');
    button.addEventListener('click', () => {
      dialog.close();
      setFontFamily(family);
    });
    item.appendChild(button);
    return item;
  }));
  dialog.showModal();
  list.querySelector('[aria-pressed="true"]')?.focus();
}

function chooseFontsFolder() {
  document.getElementById('fontsPicker').click();
}

/** A face from a file's name, as the app reads it: `Literata-BoldItalic.ttf` is bold italic Literata. */
function fontFace(fileName) {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0 || !FONT_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase())) return null;
  const base = fileName.slice(0, dot);
  const match = base.match(STYLED_FONT_NAME);
  const weight = (match?.[2] || '').toLowerCase();
  const italic = Boolean(match?.[3]);
  // The name goes into CSS; keep it to characters that need no escaping. Names written
  // together, like `NotoSerif`, are spaced as they're spoken: "Noto Serif".
  const family = (weight || italic ? match[1] : base)
    .replace(/_/g, ' ')
    .replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ')
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .trim();
  if (!family) return null;
  return { family, weight: FONT_WEIGHTS[weight] ?? 400, italic };
}

/** Replaces the fonts kept from the last folder with the ones in this one. */
async function readFontsFolder(files) {
  const folder = files.find((file) => file.webkitRelativePath)?.webkitRelativePath.split('/')[0] || '';
  const faces = [];
  const seen = new Set();
  for (const file of files) {
    // Only the folder itself, not the folders inside it, as in the app.
    if (file.webkitRelativePath && file.webkitRelativePath.split('/').length > 2) continue;
    const face = fontFace(file.name);
    if (!face) continue;
    const key = `${face.family}|${face.weight}|${face.italic}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Copied, so it stays readable once the chosen files change or go.
    const blob = new Blob([await file.arrayBuffer()], { type: file.type });
    faces.push({ name: file.name, ...face, blob });
  }
  // Read first: a transaction closes while it waits for anything else.
  const tx = db.transaction('fonts', 'readwrite');
  await Promise.all([tx.store.clear(), ...faces.map((face) => tx.store.put(face)), tx.done]);
  fontsFolder = folder;
  localStorage.setItem('squidreadFontsFolder', folder);
  await loadFonts();
  restyle();
}

async function loadFonts() {
  try {
    fontFaces = await db.getAll('fonts');
  } catch (error) {
    log.warn('Could not read the fonts:', error);
    fontFaces = [];
  }
  fontFamilies = [...new Set(fontFaces.map((face) => face.family))].sort((a, b) => a.localeCompare(b));
  fontFaceCss = null;
  // Pages already showing keep the old faces until they are styled again, just after.
  const stale = fontUrls;
  fontUrls = [];
  setTimeout(() => stale.forEach((url) => URL.revokeObjectURL(url)), 5000);
  updateFontPicker();
}

function switchPanelSection(section) {
  // Use CSS class toggling to reduce reflows
  // Book info has no tab of its own: it opens from Contents, whose tab stays marked.
  const tab = section === 'info' ? 'contents' : section;
  const navBtnId = `nav${tab.charAt(0).toUpperCase() + tab.slice(1)}`;
  const panelId = `${section}Section`;
  const navBtn = document.getElementById(navBtnId);
  const panel = document.getElementById(panelId);
  
  if (!navBtn || !panel) return;
  
  // Remove active from all, toggle on current (batch updates)
  document.querySelectorAll('.navBtn').forEach(btn => {
    btn.classList.toggle('active', btn === navBtn);
    btn.setAttribute('aria-pressed', String(btn === navBtn));
  });
  document.querySelectorAll('.panelSection').forEach(sec => {
    sec.classList.toggle('active', sec === panel);
  });
  
  if (section === 'bookmarks') renderBookmarks();
  if (section !== 'library') showSortList(false);
  // A book added or removed since may show or hide All books / This book.
  if (section === 'styles') updateOwnStyleSwitch();

  // Scroll the active TOC item, or search result, into view if switching to contents
  if (section === 'contents') {
    setTimeout(() => {
      const activeItem = searchQuery !== null ? searchListEl.querySelector('.searchItem.active') : tocListEl?.querySelector('.tocItem.active');
      if (activeItem) {
        activeItem.scrollIntoView({ block: 'nearest' });
      }
    }, 0);
  }
}

function clearViewer() {
  setViewerEmptyState(true);
  resetSearch();
  showEnd(false);
  clearLinkHistory();
  keptPlace = null;
  if (rendition) {
    rendition.destroy();
    rendition = null;
  }
  if (book) {
    book.destroy();
    book = null;
  }
  log.info('Cleared viewer');
  currentRecord = null;
  setStyleValues(sharedStyle());
  updateOwnStyleSwitch();
  applyFontSize();
  updateLayoutControls();
  updateFontPicker();
  viewerEl.innerHTML = '';
  progressPercentEl.textContent = '-';
  chapterInfoEl.textContent = '-';
  if (chapterNumberEl) chapterNumberEl.textContent = '-';
  if (menuTitleEl) {
    menuTitleEl.textContent = 'Squidread';
  }
  tocEntries = [];
  showsSections = false;
  resetTocFolds();
  bookmarkToggleEl.classList.add('hidden');
  setPageBookmark(-1);
  updateBookmarks();
  contentsToolsEl.classList.add('hidden');
  if (getActivePanelSection() === 'info') switchPanelSection('contents');
  renderToc();
  refreshEmptyState();
}

function setViewerEmptyState(visible) {
  if (!viewerEmptyStateEl) return;
  viewerEmptyStateEl.classList.toggle('hidden', !visible);
}

/**
 * What the reader shows without a book: with an empty library, what it is for and where books
 * come from; otherwise a way to the library.
 */
async function refreshEmptyState() {
  const empty = !(await db.count('books'));
  viewerEmptyTitleEl.textContent = empty ? 'This is where you read' : 'No book selected';
  readerIntroEl.classList.toggle('hidden', !empty);
  selectBookBtn.classList.toggle('hidden', empty);
  // Only while the tap zones are as they come: then it's true.
  const defaults = getDefaultZoneMap();
  readerIntroZonesEl.classList.toggle('hidden', Object.keys(defaults).some((key) => zoneActionMap[key] !== defaults[key]));
}

function openPanel(section) {
  if (panelEl.classList.contains('hidden')) {
    togglePanel();
  }
  if (section) switchPanelSection(section);
}

function cyclePanelSection(direction) {
  const sections = ['styles', 'contents', ...(navBookmarksEl.classList.contains('hidden') ? [] : ['bookmarks']), 'library', 'settings'];
  const active = getActivePanelSection();
  const current = active === 'info' ? 'contents' : active;
  const currentIndex = Math.max(0, sections.indexOf(current));
  const nextIndex = (currentIndex + direction + sections.length) % sections.length;
  switchPanelSection(sections[nextIndex]);
}

function handleReaderKeydown(event) {
  if (event.defaultPrevented) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  // A dialog handles its own keys; Escape closes it.
  if (document.querySelector('dialog[open]')) return;

  // Escape closes what is open, the topmost first, and otherwise opens the menu.
  if (event.key === 'Escape') {
    event.preventDefault();
    if (!panelEl.classList.contains('hidden')) {
      if (getActivePanelSection() === 'info') switchPanelSection('contents');
      else if (!librarySortListEl.classList.contains('hidden')) showSortList(false);
      else closePanel();
    } else if (!bookEndEl.classList.contains('hidden')) {
      showEnd(false);
    } else if (!searchBarEl.classList.contains('hidden')) {
      endSearch();
    } else {
      openPanel();
    }
    return;
  }

  // Tab moves through the menu's own controls and wraps at the ends, so it never leaves the menu.
  if (event.key === 'Tab' && !panelEl.classList.contains('hidden')) {
    const controls = [...panelEl.querySelectorAll('a[href], button, input')].filter((control) => !control.disabled && control.offsetParent);
    const first = controls[0];
    const last = controls[controls.length - 1];
    const edge = event.shiftKey ? first : last;
    if (!controls.length || event.target === edge || !panelEl.contains(event.target) || event.target === panelEl) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
    return;
  }

  if (isEditableTarget(event.target)) return;

  if (event.key === 'm' || event.key === 'M') {
    event.preventDefault();
    openPanel();
    return;
  }

  if (event.key === 'r' || event.key === 'R') {
    event.preventDefault();
    refreshServiceWorker();
    return;
  }

  // The arrows switch sections here; the text fields, which use them, were left above.
  if (!panelEl.classList.contains('hidden') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    cyclePanelSection(event.key === 'ArrowRight' ? 1 : -1);
    return;
  }

  // The rest are for reading, not for the menu over it.
  if (!panelEl.classList.contains('hidden')) return;

  // Back to where the last link was followed from, as the browser's Back does.
  if (event.key === 'Backspace') {
    event.preventDefault();
    if (linkHistory.length) history.back();
    return;
  }

  // Page-turn buttons send these; next is next whichever way the book reads.
  if (event.key === 'PageDown') {
    event.preventDefault();
    goNextPage();
    return;
  }

  if (event.key === 'PageUp') {
    event.preventDefault();
    goPrevPage();
    return;
  }

  if (event.key === 'ArrowRight') {
    event.preventDefault();
    if (isRTL) {
      goPrevPage();
    } else {
      goNextPage();
    }
    return;
  }

  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    if (isRTL) {
      goNextPage();
    } else {
      goPrevPage();
    }
  }
}

// Coordinates are relative to the top-level window viewport. Zones span the
// whole reader area above the footer, not only the (possibly narrower) viewer.
function handleViewerZoneClick(clientX, clientY) {
  const rect = readerEl?.getBoundingClientRect();
  if (!rect) return;
  const width = rect.width;
  const height = rect.height - (readerFooterEl?.offsetHeight || 0);
  if (width <= 0 || height <= 0) return;
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  log.debug('Viewer click at:', { x, y, width, height });
  if (x < 0 || y < 0 || x > width || y > height) return;
  // A swipe that some browsers also report as a tap has already turned the page.
  if (Date.now() - lastSwipeAt < SWIPE_CLICK_MS) return;
  // Without a book, any tap is for the library.
  if (!rendition) {
    openPanel('library');
    return;
  }

  // Zones are configured for left-to-right books; mirror the grid for RTL,
  // so each action keeps its meaning and moves to the opposite side.
  const tappedCol = getZoneIndex(x, width);
  const col = isRTL ? 2 - tappedCol : tappedCol;
  const row = getZoneIndex(y, height);
  const action = getZoneAction(row, col);
  log.debug('Viewer zone click:', { x, y, col, row, action });
  if (!action) return;

  if (action === 'menu') {
    openPanel();
    return;
  }
  if (action === 'next') {
    goNextPage();
    return;
  }
  if (action === 'prev') {
    goPrevPage();
  }
}

function goNextPage() {
  if (!rendition || isTurningPage) return;
  if (!bookEndEl.classList.contains('hidden')) return;
  // epub.js has no page after the last one; the end screen is there instead.
  if (rendition.location?.atEnd) {
    showEnd(true);
    return;
  }
  keptPlace = null;
  isTurningPage = true;
  rendition.next().catch(() => {
    isTurningPage = false;
  });
}

function goPrevPage() {
  // Back from the end screen to the last page, which is still in place under it.
  if (!bookEndEl.classList.contains('hidden')) {
    showEnd(false);
    return;
  }
  if (!rendition || isTurningPage) return;
  keptPlace = null;
  isTurningPage = true;
  rendition.prev().catch(() => {
    isTurningPage = false;
  });
}

function handleTouchStart(event) {
  const touch = event.touches.length === 1 ? event.touches[0] : null;
  // Screen coordinates, the same inside the book's frames as out of them.
  touchStart = touch && { x: touch.screenX, y: touch.screenY };
}

function handleTouchEnd(event) {
  const start = touchStart;
  touchStart = null;
  const touch = event.changedTouches[0];
  if (!start || !touch || !rendition || !panelEl.classList.contains('hidden')) return;
  const dx = touch.screenX - start.x;
  const dy = touch.screenY - start.y;
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy)) return;
  lastSwipeAt = Date.now();
  // Swiping left brings in the page on the right: the next one in a left-to-right book.
  if ((dx < 0) !== isRTL) goNextPage(); else goPrevPage();
}

function handleRenditionContentPointer(event) {
  const target = event.target;
  if (!isDomElement(target)) return;

  event.preventDefault?.();
  event.stopImmediatePropagation?.();
  event.stopPropagation?.();

  // Caught on the way down, so epub.js's own link handling never sees the tap.
  const link = typeof target.closest === 'function' ? target.closest('a[href]') : null;
  if (link) {
    handleBookLink(link);
    return;
  }

  // Event coordinates are relative to the iframe, which epub.js makes wider
  // than the viewer and shifts per page. Map them to the top-level viewport.
  const frameRect = target.ownerDocument?.defaultView?.frameElement?.getBoundingClientRect?.();
  if (!frameRect) return;

  handleViewerZoneClick(frameRect.left + event.clientX, frameRect.top + event.clientY);
}

function getZoneIndex(value, max) {
  const ratio = Math.max(0, Math.min(0.999999, value / max));
  return Math.floor(ratio * 3);
}

function getZoneAction(row, col) {
  const key = `${row},${col}`;
  return zoneActionMap[key] || null;
}


function getActivePanelSection() {
  const activeSection = document.querySelector('.panelSection.active');
  if (!activeSection?.id) return 'styles';
  return activeSection.id.replace(/Section$/, '');
}

function updatePosition(location) {
  if (!location) return;
  
  // Update overall book progress
  let percentage = 0;
  const spineLength = book?.spine?.length || 0;
  if (locationsReady && book.locations.length() >= spineLength) {
    percentage = (location.start?.location / book.locations.total) * 100;
  } else if (spineLength) {
    // Locations count text, so a book of pictures has few or none of them.
    percentage = (location.start?.index / spineLength) * 100;
  }
  if (Number.isFinite(percentage)) {
    const rounded = Math.min(100, Math.max(0, percentage));
    progressPercentEl.textContent = `${rounded.toFixed(0)}%`;
  }
  
  // Update chapter info
  updateChapterInfo(location);
}

function updateClock() {
  // Only update if minute has changed to reduce DOM writes
  const now = Date.now();
  if (lastClockUpdate && now - lastClockUpdate < 60000) return;
  lastClockUpdate = now;
  const date = new Date();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  if (clockEl) clockEl.textContent = `${hours}:${minutes}`;
}

/**
 * Shows the battery after the clock, where the browser reports it (Chromium only). The icon has
 * 4 bars, a quarter each, rounded to the nearest; plugged in, a bolt instead.
 */
async function watchBattery() {
  if (!batteryEl || typeof navigator.getBattery !== 'function') return;
  let battery;
  try {
    battery = await navigator.getBattery();
  } catch (error) {
    log.warn('Battery status unavailable:', error);
    return;
  }
  const update = () => {
    const percent = Math.round(battery.level * 100);
    const icon = battery.charging ? 'charging' : String(Math.min(4, Math.floor((percent + 12) / 25)));
    const href = `#icon-battery-${icon}`;
    // Only what changed, to keep redraws down on e-ink.
    if (batteryIconEl.getAttribute('href') !== href) batteryIconEl.setAttribute('href', href);
    const text = `${percent}%`;
    if (batteryLevelEl.textContent !== text) batteryLevelEl.textContent = text;
    batteryEl.title = battery.charging ? `Battery ${text}, plugged in` : `Battery ${text}`;
    batteryEl.classList.remove('hidden');
  };
  update();
  battery.addEventListener('levelchange', update);
  battery.addEventListener('chargingchange', update);
}

function updateChapterInfo(location) {
  if (!chapterInfoEl || !location) return;
  
  try {
    // Get current section
    const section = book?.section(location.start.cfi);
    if (!section) {
      chapterInfoEl.textContent = '-';
      return;
    }
    
    const entry = tocEntryFor(section.href);
    
    // Update active TOC item
    if (tocListEl) setTocActive(entry ? tocEntries.indexOf(entry) : -1);
    
    // Chapter name, then the page within the chapter (no prefix)
    const parts = [];
    if (entry) parts.push(entry.title);
    const displayed = rendition?.location?.start?.displayed;
    if (displayed) {
      parts.push(`${displayed.page}/${displayed.total}`);
    }
    
    chapterInfoEl.textContent = parts.filter(Boolean).join(' • ') || '•';
    
    // Top-level chapter of the top-level count in footer right (no prefix). Only the chapter:
    // "2.1/15" reads as a decimal, and the section's title is already in the footer.
    const totalChapters = tocEntries.filter((item) => item.depth === 0 && item.number).length;
    if (chapterNumberEl) {
      const chapter = entry?.number ? String(entry.number).split('.')[0] : '';
      chapterNumberEl.textContent = chapter && totalChapters > 0 ? `${chapter}/${totalChapters}` : '-';
    }
  } catch (error) {
    log.debug('Failed to update chapter info:', error);
    chapterInfoEl.textContent = '•';
  }
}

function readFileWithProgress(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (e) => {
      if (e.lengthComputable && typeof onProgress === 'function') {
        const percent = Math.round((e.loaded / e.total) * 100);
        onProgress(percent);
      }
    };
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // A page that already had a worker gets a new one only after an update: then its files are
  // stale. The first install doesn't count.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let updatePending = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    // Never reload under the reader's page; a book that's open picks up the update next time.
    if (book) {
      log.info('Update ready; applies when the reader next opens');
      updatePending = true;
      return;
    }
    location.reload();
  });
  navigator.serviceWorker.register('sw.js')
    .then((reg) => {
      log.info('SW registered:', reg.scope);
      // Check again whenever the reader comes back into view, so a long-open tab still updates.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (updatePending && !book) {
          location.reload();
          return;
        }
        reg.update().catch((error) => log.debug('SW update check failed', error));
      });
    })
    .catch((error) => log.warn('SW registration failed', error));
}

async function refreshServiceWorker() {
  log.info('Refreshing service worker...');
  showToast('Refreshing service worker...');
  
  if ('serviceWorker' in navigator) {
    try {
      // Unregister all service workers
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        await reg.unregister();
      }
      log.info('Service workers unregistered');
      
      // Clear all caches
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map(name => caches.delete(name)));
      log.info('Caches cleared');
      
      // Reload the page
      showToast('Reloading...');
      location.reload();
    } catch (error) {
      log.error('Service worker refresh failed:', error);
      showToast('Failed to refresh service worker');
    }
  }
}

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('visible');
    // Clear content after hide to avoid screen reader repetition
    setTimeout(() => { toastEl.textContent = ''; }, 200);
  }, 2000);
}

function startProgress(label) {
  if (!progressEl) return;
  progressEl.classList.add('visible');
  progressEl.classList.remove('indeterminate');
  setProgress(0, label);
}

function setProgress(percent, label) {
  if (!progressEl) return;
  if (typeof percent === 'number') {
    progressEl.classList.remove('indeterminate');
    if (progressFillEl) progressFillEl.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  } else {
    progressEl.classList.add('indeterminate');
  }
  if (progressLabelEl && typeof label === 'string') {
    progressLabelEl.textContent = label;
  }
}

function endProgress() {
  if (!progressEl) return;
  progressEl.classList.remove('visible');
  progressEl.classList.remove('indeterminate');
  if (progressFillEl) progressFillEl.style.width = '0%';
  if (progressLabelEl) progressLabelEl.textContent = '';
}

function maybeLogProgress(kind, percent) {
  if (typeof percent !== 'number') return;
  const rounded = Math.round(percent / 25) * 25; // log in 25% increments
  if (kind === 'file') {
    if (rounded !== lastFileProgressLogged) {
      log.debug('File read progress:', `${rounded}%`);
      lastFileProgressLogged = rounded;
    }
  } else if (kind === 'download') {
    if (rounded !== lastFetchProgressLogged) {
      log.debug('Download progress:', `${rounded}%`);
      lastFetchProgressLogged = rounded;
    }
  }
}

