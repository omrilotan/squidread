package com.omrilotan.squidread

import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.Paint
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Looper
import android.os.SystemClock
import android.text.TextDirectionHeuristics
import android.text.format.DateFormat
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.text.HtmlCompat
import androidx.core.view.LayoutInflaterCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationControlListenerCompat
import androidx.core.view.WindowInsetsAnimationControllerCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentFactory
import androidx.fragment.app.FragmentManager
import androidx.fragment.app.commitNow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import org.readium.r2.navigator.Decoration
import org.readium.r2.navigator.HyperlinkNavigator
import org.readium.r2.navigator.epub.EpubNavigatorFactory
import org.readium.r2.navigator.epub.EpubNavigatorFragment
import org.readium.r2.navigator.epub.EpubPreferences
import org.readium.r2.navigator.input.InputListener
import org.readium.r2.navigator.input.TapEvent
import org.readium.r2.navigator.preferences.Color
import org.readium.r2.navigator.preferences.FontFamily
import org.readium.r2.navigator.preferences.ReadingProgression
import org.readium.r2.navigator.preferences.Spread
import org.readium.r2.navigator.preferences.TextAlign
import org.readium.r2.navigator.preferences.Theme
import org.readium.r2.shared.ExperimentalReadiumApi
import org.readium.r2.shared.publication.Layout
import org.readium.r2.shared.publication.Link
import org.readium.r2.shared.publication.Locator
import org.readium.r2.shared.publication.Publication
import org.readium.r2.shared.publication.indexOfFirstWithHref
import org.readium.r2.shared.publication.services.search.isSearchable
import org.readium.r2.shared.publication.services.search.search
import org.readium.r2.shared.util.AbsoluteUrl
import org.readium.r2.shared.util.use
import java.util.Date
import kotlin.math.abs
import kotlin.math.roundToInt

/** A book opened in the background, with its contents list built there too. */
/** [sections] when the book has no table of contents and [toc] lists its files instead. */
private class OpenedBook(val publication: Publication, val toc: List<TocEntry>, val sections: Boolean)

@OptIn(ExperimentalReadiumApi::class)
class MainActivity : AppCompatActivity() {
	/** [INFO] has no tab of its own: it opens from Contents, whose tab stays marked. */
	private enum class Section { STYLES, CONTENTS, BOOKMARKS, LIBRARY, SETTINGS, INFO }

	private val app get() = application as SquidreadApplication
	private val prefs get() = app.prefs

	/** The Aa settings in use: the open book's own when it has them, otherwise the shared ones. */
	private val style = StyleSettings()

	private inner class StyleSettings {
		/** The open book, while it reads in its own style. */
		private val own: Book? get() = book?.takeIf { it.ownStyle && it.style != null }

		private fun current() = own?.style ?: prefs.readingStyle()

		private fun update(change: (ReadingStyle) -> ReadingStyle, shared: () -> Unit) {
			val selected = own
			if (selected != null) library.saveStyle(selected.id, true, change(selected.style!!)) else shared()
		}

		var fontSize: Double
			get() = current().fontSize
			set(value) = update({ it.copy(fontSize = value) }) { prefs.fontSize = value }
		var fontFamily: String?
			get() = current().fontFamily
			set(value) = update({ it.copy(fontFamily = value) }) { prefs.fontFamily = value }
		var lineHeight: Double?
			get() = current().lineHeight
			set(value) = update({ it.copy(lineHeight = value) }) { prefs.lineHeight = value }
		var pageMargins: Double
			get() = current().pageMargins
			set(value) = update({ it.copy(pageMargins = value) }) { prefs.pageMargins = value }
		var alignment: Alignment?
			get() = current().alignment
			set(value) = update({ it.copy(alignment = value) }) { prefs.alignment = value }
	}
	private val library get() = app.library
	private val fonts get() = app.fonts

	private lateinit var readerArea: ReaderFrame
	private lateinit var navigatorContainer: View
	private lateinit var readerMessage: View
	private lateinit var readerMessageTitle: TextView
	private lateinit var readerIntro: View
	private lateinit var readerIntroLogo: View
	private lateinit var readerIntroZones: View
	private lateinit var readerSelect: View
	private lateinit var bookEnd: View
	private lateinit var bookEndTitle: TextView
	private lateinit var loadingView: View
	private lateinit var loadingCover: ImageView
	private lateinit var loadingTitle: TextView
	private lateinit var clockView: TextView
	private lateinit var batteryView: TextView
	private lateinit var batteryBolt: View
	private lateinit var chapterInfoView: View
	private lateinit var chapterInfoRow: View
	private lateinit var chapterTitleView: TextView
	private lateinit var chapterPageView: TextView
	private lateinit var progressView: TextView
	private lateinit var menu: View
	private lateinit var systemBars: WindowInsetsControllerCompat
	private lateinit var barScrims: List<View>
	private lateinit var menuTitle: TextView
	private lateinit var bookmarkToggle: ImageView
	private lateinit var fontSizeValue: TextView
	private lateinit var ownStyleRow: View
	private lateinit var ownStyleAll: View
	private lateinit var ownStyleBook: View
	private lateinit var lineHeightValue: TextView
	private lateinit var pageMarginsValue: TextView
	private lateinit var alignmentButtons: Map<Alignment?, TextView>
	private lateinit var fontName: TextView
	private lateinit var fontPrevious: View
	private lateinit var fontNext: View
	private lateinit var tocList: RecyclerView
	private lateinit var tocEmpty: TextView
	private lateinit var bookmarkList: RecyclerView
	private lateinit var contentsTools: View
	private lateinit var bookInfoButton: View
	private lateinit var infoContent: LinearLayout
	private lateinit var searchRow: View
	private lateinit var searchField: EditText
	private lateinit var searchClear: View
	private lateinit var searchStatus: TextView
	private lateinit var searchList: RecyclerView
	private lateinit var searchBar: View
	private lateinit var searchPosition: TextView
	private lateinit var searchPrevious: View
	private lateinit var searchNext: View
	private lateinit var libraryTools: View
	private lateinit var librarySortButton: ImageView
	private lateinit var librarySortList: LinearLayout
	private var sortButtons: Map<LibrarySort, TextView> = emptyMap()
	private lateinit var librarySearchField: EditText
	private lateinit var librarySearchClear: View
	private lateinit var libraryList: RecyclerView
	private lateinit var sectionViews: Map<Section, View>
	private lateinit var tabViews: Map<Section, View>
	private var zoneButtons: List<TextView> = emptyList()
	private var themeButtons: Map<ThemeMode, TextView> = emptyMap()

	/** Whether the screen was built in the dark theme; it is built again when that changes. */
	private var isNight = false

	private val tocAdapter = TocAdapter { entry -> navigateTo(entry) }
	private val searchAdapter = SearchAdapter { index -> showResult(index) }
	private val bookmarkAdapter = BookmarkAdapter(onSelect = { index -> goToBookmark(index) }, onRemove = { index -> removeBookmark(index) })
	private lateinit var libraryAdapter: LibraryAdapter

	private var book: Book? = null
	private var publication: Publication? = null
	private var navigator: EpubNavigatorFragment? = null
	private var locatorJob: Job? = null
	private var openJob: Job? = null
	private var firstPageJob: Job? = null
	private var currentLocator: Locator? = null
	private var pageInChapter: String? = null

	/** On the last page of the book's last file: the next page is the end screen. */
	private var onLastPage = false
	private var section = Section.STYLES
	private var loadingTimeout: Job? = null
	private var awaitingFirstPage = false
	private var settingsBuilt = false
	private var coversPreloaded = false

	/** Whether books added before authors were kept have had theirs read; see [Library.completeAuthors]. */
	private var authorsCompleted = false

	/** Text setting changes, applied one at a time; see [restyle]. */
	private val restyling = Mutex()

	/** The footer changed while the menu covered it; it is updated when the menu closes. */
	private var footerStale = false

	/**
	 * A jump from Contents or to a search result: waits for Readium's move, corrects it, and
	 * closes the menu once the page is ready; see [navigateTo] and [showResult].
	 */
	private var pendingJump: Job? = null
	private var sectionTitlesJob: Job? = null
	private var showsSections = false

	/** The open book's bookmarks, in reading order. */
	private var bookmarks: List<Locator> = emptyList()

	/** The bookmark on the page showing, by its place in [bookmarks]; -1 for none. */
	private var pageBookmark = -1
	private var pageBookmarkJob: Job? = null

	/** The words searched for, while their results replace the contents list; see [search]. */
	private var searchQuery: String? = null
	private var searchResults: List<SearchResult> = emptyList()
	private var searchJob: Job? = null

	/** Pages shown so far, to tell when a move has happened. */
	private var pageChanges = 0

	/** The result on the page, with the bar for the others; -1 before one is chosen. */
	private var searchIndex = -1

	/** Where links in the book were followed from; Back returns there. */
	private val linkHistory = ArrayDeque<Locator>()

	/** Taps reported by the book so far; each needs a touch on the reader of its own. */
	private var tapsUsed = 0

	private var footnoteDialog: AlertDialog? = null

	private var lastKeyTurn = 0L
	private var lastRendererGone = 0L
	private var trimScheduled = false

	/** Whether the system bars should be showing; the latest request wins. */
	private var barsWanted = false

	/** Font families the current navigator knows; choosing another one rebuilds it. */
	private var declaredFamilies: Set<String> = emptySet()

	/** The book this task is for, from its intent; null for the library task. */
	private var taskBookId: String? = null

	/** Set when the book was unloaded to save memory while in the background. */
	private var releasedBook: Book? = null

	private val pickDocument = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
		// Importing and opening a new task is the launcher's job, as for "Open with".
		uri?.let {
			startActivity(
				Intent(this, LauncherActivity::class.java)
					.setAction(Intent.ACTION_VIEW)
					.setData(it)
					.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
			)
		}
	}

	private val pickFontsFolder = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
		uri?.let {
			fonts.setFolder(it)
			refreshFonts()
		}
	}

	private val clockReceiver = object : BroadcastReceiver() {
		override fun onReceive(context: Context, intent: Intent) = updateClock()
	}

	/** The last battery report, kept for when the footer can be drawn. */
	private var batteryStatus: Intent? = null

	private val batteryReceiver = object : BroadcastReceiver() {
		override fun onReceive(context: Context, intent: Intent) {
			batteryStatus = intent
			updateBattery()
		}
	}

	/** Locks down each page's web view as Readium creates it; see [GuardedWebViewClient]. */
	private val webViewGuard = object : FragmentManager.FragmentLifecycleCallbacks() {
		override fun onFragmentViewCreated(fm: FragmentManager, f: Fragment, v: View, savedInstanceState: Bundle?) {
			denyLocalFiles(v)
			if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) guardWebViews(v)
		}
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		// The navigator is rebuilt from the saved locator, so a restored one is a placeholder,
		// removed at once. The rest of the saved state is kept: it carries the results of the
		// file and folder pickers when the system recreated the app while they were open.
		supportFragmentManager.fragmentFactory = EpubNavigatorFragment.createDummyFactory()
		// Before AppCompat would install its own, which this one stands in for.
		LayoutInflaterCompat.setFactory2(layoutInflater, BookViewFactory(delegate))
		super.onCreate(savedInstanceState)
		supportFragmentManager.findFragmentByTag(NAVIGATOR_TAG)?.let { restored ->
			supportFragmentManager.commitNow(allowStateLoss = true) { remove(restored) }
		}
		supportFragmentManager.registerFragmentLifecycleCallbacks(webViewGuard, true)

		// Start reading the book first; building the screen happens meanwhile.
		taskBookId = BookTasks.bookId(intent)
		val taskBook = taskBookId?.let { library.get(it) }
		val opening = taskBook?.let(::startOpening)

		isNight = isNightMode()
		setContentView(R.layout.activity_main)
		bindViews()
		setUpWindow()
		setUpMenu()
		updateFontSizeLabel()
		updateLayoutControls()

		readerArea.onBackgroundTap = { x, y -> handleTap(x, y) }
		readerArea.onKey = ::handlePageKey

		onBackPressedDispatcher.addCallback(this) {
			val nav = navigator
			when {
				menu.isVisible && section == Section.INFO -> showSection(Section.CONTENTS)
				menu.isVisible && librarySortList.isVisible -> showSortList(false)
				menu.isVisible -> closeMenu()
				bookEnd.isVisible -> showEnd(false)
				searchBar.isVisible -> endSearch()
				nav != null && linkHistory.isNotEmpty() -> nav.go(linkHistory.removeAt(linkHistory.lastIndex), animated = false)
				else -> moveTaskToBack(true)
			}
		}

		if (taskBook != null && opening != null) {
			openBook(taskBook, opening)
		} else {
			if (taskBookId != null) {
				toast(R.string.open_failed)
				// The book is gone; this task now works like the library task.
				taskBookId = null
			}
			showNoBook(true)
			// With no books, the screen behind the menu says how to get started.
			if (library.all().isNotEmpty()) openMenu(Section.LIBRARY)
			// Shows the library once, with its covers.
			window.decorView.holdDrawing(lifecycleScope, LIBRARY_WAIT_MS) { preloadCovers() }
		}
		// Rebuilt for a new theme: back to the menu section that was showing, usually Settings.
		savedInstanceState?.getString(MENU_SECTION)
			?.let { name -> Section.entries.firstOrNull { it.name == name } }
			?.let(::openMenu)
	}

	override fun onSaveInstanceState(outState: Bundle) {
		super.onSaveInstanceState(outState)
		if (menu.isVisible) outState.putString(MENU_SECTION, section.name)
	}

	override fun onNewIntent(intent: Intent) {
		super.onNewIntent(intent)
		// The same file imported again finds its old task, which may have lost its book.
		val id = BookTasks.bookId(intent) ?: return
		// Opening the book again goes straight to its page, even if the menu was left open.
		if (navigator != null) closeMenu()
		if (id == book?.id || id == releasedBook?.id || openJob?.isActive == true) return
		library.get(id)?.let { selected ->
			taskBookId = id
			openBook(selected)
		}
	}

	override fun onStart() {
		super.onStart()
		app.readers.remove(this)
		app.readers.add(this)
		releasedBook?.let { released ->
			releasedBook = null
			openBook(released)
		}
		scheduleTrim()
		updateClock()
		val filter = IntentFilter().apply {
			addAction(Intent.ACTION_TIME_TICK)
			addAction(Intent.ACTION_TIME_CHANGED)
			addAction(Intent.ACTION_TIMEZONE_CHANGED)
		}
		ContextCompat.registerReceiver(this, clockReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
		// A sticky broadcast: registering hands back the current state at once.
		batteryStatus = ContextCompat.registerReceiver(
			this, batteryReceiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED,
		)
		updateBattery()
	}

	override fun onStop() {
		library.flush()
		unregisterReceiver(clockReceiver)
		unregisterReceiver(batteryReceiver)
		super.onStop()
	}

	override fun onResume() {
		super.onResume()
		// The launcher icon returns to the most recently read book, and the library lists it first.
		taskBookId?.let { id ->
			prefs.lastBookId = id
			if (library.get(id) != null) library.touch(id)
		}
	}

	override fun onDestroy() {
		app.readers.remove(this)
		publication?.close()
		super.onDestroy()
	}

	override fun onTrimMemory(level: Int) {
		super.onTrimMemory(level)
		// While another book is open the app is in the foreground, so only the running levels
		// arrive; of those, only critical means memory is really short.
		val pressure = level >= TRIM_MEMORY_BACKGROUND || level == TRIM_MEMORY_RUNNING_CRITICAL
		if (pressure && !isStarted()) releaseBook()
		// The shared covers are dropped at these levels; decode them again before the library shows.
		if (CoverCache.evicts(level)) coversPreloaded = false
	}

	override fun onConfigurationChanged(newConfig: Configuration) {
		super.onConfigurationChanged(newConfig)
		// Every view takes its colours when built, so a new theme builds the screen again.
		if (isNightMode() != isNight) {
			recreate()
			return
		}
		// Rotation is handled in place; pick up the margins and columns for the new shape.
		val top = resources.getDimensionPixelSize(R.dimen.reader_padding_top)
		val bottom = resources.getDimensionPixelSize(R.dimen.reader_padding_bottom)
		if (navigatorContainer.paddingTop != top || navigatorContainer.paddingBottom != bottom) {
			navigatorContainer.updatePadding(top = top, bottom = bottom)
		}
		(libraryList.layoutManager as GridLayoutManager).let { grid ->
			val columns = libraryColumns()
			if (grid.spanCount != columns) grid.spanCount = columns
		}
	}

	private fun isStarted() = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

	/**
	 * Every task lives in one process, so each open book would keep its web views in memory.
	 * Keep the most recently shown few loaded; the rest reload when shown again.
	 */
	private fun trimLoadedReaders() {
		val loaded = app.readers.filter { it.navigator != null }
		loaded.dropLast(MAX_LOADED_READERS).filterNot { it.isStarted() }.forEach { it.releaseBook() }
	}

	/** Unloading another book destroys its web views; that waits until this one is drawn. */
	private fun scheduleTrim() {
		if (trimScheduled) return
		trimScheduled = true
		Looper.myQueue().addIdleHandler {
			trimScheduled = false
			trimLoadedReaders()
			false
		}
	}

	private fun releaseBook() {
		val current = book ?: return
		Log.i(TAG, "Unloading ${current.id} while in the background")
		closeBook()
		releasedBook = current
	}

	override fun dispatchKeyEvent(event: KeyEvent): Boolean {
		if (handlePageKey(event)) return true
		if (event.action == KeyEvent.ACTION_DOWN && handleKey(event.keyCode)) return true
		return super.dispatchKeyEvent(event)
	}

	/** Turns pages for page keys while reading; also called by the reader before Android sees them. */
	private fun handlePageKey(event: KeyEvent): Boolean {
		if (!isPageKey(event.keyCode) || menu.isVisible || navigator == null) return false
		// A held key repeats far faster than e-ink can show pages: turn one per refresh, and
		// keep the key from the web view, which has nothing to do with it.
		if (event.action == KeyEvent.ACTION_DOWN &&
			(event.repeatCount == 0 || event.eventTime - lastKeyTurn >= KEY_REPEAT_MS)
		) {
			lastKeyTurn = event.eventTime
			handleKey(event.keyCode)
		}
		return true
	}

	private fun isPageKey(keyCode: Int) = keyCode == KeyEvent.KEYCODE_PAGE_UP || keyCode == KeyEvent.KEYCODE_PAGE_DOWN ||
		keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT

	// --- Setup ---------------------------------------------------------------

	/**
	 * The system bars are hidden while reading and shown only with the menu. They draw over the
	 * reader rather than resizing it, so showing them never re-paginates the book; only the
	 * menu makes room for them, with scrims in the page colour behind the bars.
	 */
	private fun setUpWindow() {
		val root = findViewById<View>(R.id.root)
		WindowCompat.setDecorFitsSystemWindows(window, false)
		systemBars = WindowInsetsControllerCompat(window, root).apply {
			hide(WindowInsetsCompat.Type.systemBars())
			systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
			isAppearanceLightStatusBars = !isNight
			isAppearanceLightNavigationBars = !isNight
		}
		val scrims = listOf(R.id.bar_scrim_top, R.id.bar_scrim_bottom, R.id.bar_scrim_left, R.id.bar_scrim_right)
			.map { findViewById<View>(it) }
		barScrims = scrims
		ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
			// The cutout doesn't come and go, so it is safe to lay the reader out around it.
			val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
			view.updatePadding(left = cutout.left, top = cutout.top, right = cutout.right, bottom = cutout.bottom)

			// The bars' size whether or not they are showing, so the menu is laid out once, before
			// it appears, and doesn't move when the bars come and go.
			val bars = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars())
			val left = (bars.left - cutout.left).coerceAtLeast(0)
			val top = (bars.top - cutout.top).coerceAtLeast(0)
			val right = (bars.right - cutout.right).coerceAtLeast(0)
			val bottom = (bars.bottom - cutout.bottom).coerceAtLeast(0)
			menu.updatePadding(left = left, top = top, right = right, bottom = bottom)
			scrims[0].setSize(height = top)
			scrims[1].setSize(height = bottom)
			scrims[2].setSize(width = left)
			scrims[3].setSize(width = right)
			WindowInsetsCompat.CONSUMED
		}
	}

	private fun View.setSize(width: Int = layoutParams.width, height: Int = layoutParams.height) {
		if (layoutParams.width != width || layoutParams.height != height) {
			updateLayoutParams {
				this.width = width
				this.height = height
			}
		}
	}

	private fun bindViews() {
		readerArea = findViewById(R.id.reader_area)
		navigatorContainer = findViewById(R.id.navigator_container)
		readerMessage = findViewById(R.id.reader_message)
		readerMessageTitle = findViewById(R.id.reader_message_title)
		readerIntro = findViewById(R.id.reader_intro)
		readerIntroLogo = findViewById(R.id.reader_intro_logo)
		readerIntroZones = findViewById(R.id.reader_intro_zones)
		readerSelect = findViewById(R.id.reader_select)
		findViewById<View>(R.id.reader_message_content).setOnClickListener { openMenu(Section.LIBRARY) }
		readerSelect.setOnClickListener { openMenu(Section.LIBRARY) }
		bookEnd = findViewById(R.id.book_end)
		bookEndTitle = findViewById(R.id.book_end_title)
		bookEnd.setOnClickListener { handleTap(readerArea.lastDownX, readerArea.lastDownY) }
		findViewById<View>(R.id.book_end_delete).setOnClickListener { book?.let(::confirmDelete) }
		findViewById<View>(R.id.book_end_library).setOnClickListener { openMenu(Section.LIBRARY) }
		findViewById<View>(R.id.book_end_restart).setOnClickListener { goToBeginning() }
		findViewById<View>(R.id.book_end_close).setOnClickListener { showEnd(false) }
		findViewById<View>(R.id.reader_add).setOnClickListener { pickEpub() }
		findViewById<View>(R.id.reader_example).setOnClickListener {
			openExternal(Uri.parse(getString(R.string.gutenberg_example_url)))
		}
		findViewById<View>(R.id.reader_more).setOnClickListener {
			openExternal(Uri.parse(getString(R.string.gutenberg_url)))
		}
		findViewById<TextView>(R.id.reader_intro_tip).setText(if (isBoox) R.string.default_tip_boox else R.string.default_tip_android)
		findViewById<View>(R.id.reader_how_to).setOnClickListener {
			openExternal(Uri.parse(getString(R.string.default_url)))
		}
		loadingView = findViewById(R.id.loading)
		loadingCover = findViewById(R.id.loading_cover)
		loadingTitle = findViewById(R.id.loading_title)
		clockView = findViewById(R.id.clock)
		batteryView = findViewById(R.id.battery)
		batteryBolt = findViewById(R.id.battery_bolt)
		chapterInfoView = findViewById(R.id.chapter_info)
		chapterInfoRow = findViewById(R.id.chapter_info_row)
		chapterTitleView = findViewById(R.id.chapter_title)
		chapterPageView = findViewById(R.id.chapter_page)
		progressView = findViewById(R.id.progress)
		menu = findViewById(R.id.menu)
		menuTitle = findViewById(R.id.menu_title)
		bookmarkToggle = findViewById(R.id.bookmark_toggle)
		fontSizeValue = findViewById(R.id.font_reset)
		ownStyleRow = findViewById(R.id.own_style)
		ownStyleAll = findViewById(R.id.own_style_all)
		ownStyleBook = findViewById(R.id.own_style_book)
		lineHeightValue = findViewById(R.id.line_height_reset)
		pageMarginsValue = findViewById(R.id.margins_reset)
		alignmentButtons = mapOf(
			null to findViewById(R.id.align_book),
			Alignment.RAGGED to findViewById(R.id.align_ragged),
			Alignment.JUSTIFIED to findViewById(R.id.align_justified),
			Alignment.HYPHENATED to findViewById(R.id.align_hyphenated),
		)
		// The values are underlined: tapping one resets it.
		listOf(fontSizeValue, lineHeightValue, pageMarginsValue).forEach { it.paintFlags = it.paintFlags or Paint.UNDERLINE_TEXT_FLAG }
		fontName = findViewById(R.id.font_name)
		fontName.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> centerFontIcon() }
		fontPrevious = findViewById(R.id.font_previous)
		fontNext = findViewById(R.id.font_next)
		tocList = findViewById(R.id.toc_list)
		tocEmpty = findViewById(R.id.toc_empty)
		bookmarkList = findViewById(R.id.bookmark_list)
		contentsTools = findViewById(R.id.contents_tools)
		bookInfoButton = findViewById(R.id.book_info)
		infoContent = findViewById(R.id.info_content)
		searchRow = findViewById(R.id.search_row)
		searchField = findViewById(R.id.search_field)
		searchClear = findViewById(R.id.search_clear)
		searchStatus = findViewById(R.id.search_status)
		searchList = findViewById(R.id.search_list)
		searchBar = findViewById(R.id.search_bar)
		searchPosition = findViewById(R.id.search_position)
		searchPrevious = findViewById(R.id.search_previous)
		searchNext = findViewById(R.id.search_next)
		libraryTools = findViewById(R.id.library_tools)
		librarySortButton = findViewById(R.id.library_sort)
		librarySortList = findViewById(R.id.library_sort_list)
		librarySearchField = findViewById(R.id.library_search_field)
		librarySearchClear = findViewById(R.id.library_search_clear)
		libraryList = findViewById(R.id.library_list)
		sectionViews = mapOf(
			Section.STYLES to findViewById(R.id.section_styles),
			Section.CONTENTS to findViewById(R.id.section_contents),
			Section.BOOKMARKS to findViewById(R.id.bookmark_list),
			Section.LIBRARY to findViewById(R.id.section_library),
			Section.SETTINGS to findViewById(R.id.section_settings),
			Section.INFO to findViewById(R.id.section_info),
		)
		tabViews = mapOf(
			Section.STYLES to findViewById(R.id.tab_styles),
			Section.CONTENTS to findViewById(R.id.tab_contents),
			Section.BOOKMARKS to findViewById(R.id.tab_bookmarks),
			Section.LIBRARY to findViewById(R.id.tab_library),
			Section.SETTINGS to findViewById(R.id.tab_settings),
		)
	}

	private fun setUpMenu() {
		findViewById<View>(R.id.close_menu).setOnClickListener { closeMenu() }
		bookmarkToggle.setOnClickListener { toggleBookmark() }
		chapterInfoView.setOnClickListener { if (navigator != null) openMenu(Section.CONTENTS) }
		tabViews.forEach { (tab, view) -> view.setOnClickListener { showSection(tab) } }

		ownStyleAll.setOnClickListener { setOwnStyle(false) }
		ownStyleBook.setOnClickListener { setOwnStyle(true) }
		findViewById<View>(R.id.font_decrease).setOnClickListener { changeFontSize(-ReaderPreferences.FONT_SIZE_STEP) }
		findViewById<View>(R.id.font_increase).setOnClickListener { changeFontSize(ReaderPreferences.FONT_SIZE_STEP) }
		findViewById<View>(R.id.font_reset).setOnClickListener { setFontSize(1.0) }
		findViewById<View>(R.id.line_height_decrease).setOnClickListener { changeLineHeight(-ReaderPreferences.LINE_HEIGHT_STEP) }
		findViewById<View>(R.id.line_height_increase).setOnClickListener { changeLineHeight(ReaderPreferences.LINE_HEIGHT_STEP) }
		lineHeightValue.setOnClickListener { setLineHeight(null) }
		findViewById<View>(R.id.margins_decrease).setOnClickListener { changePageMargins(-ReaderPreferences.PAGE_MARGINS_STEP) }
		findViewById<View>(R.id.margins_increase).setOnClickListener { changePageMargins(ReaderPreferences.PAGE_MARGINS_STEP) }
		pageMarginsValue.setOnClickListener { setPageMargins(1.0) }
		alignmentButtons.forEach { (value, view) -> view.setOnClickListener { setAlignment(value) } }
		fontPrevious.setOnClickListener { cycleFont(-1) }
		fontNext.setOnClickListener { cycleFont(1) }
		// Without fonts, the middle button asks for the folder, also to replace an empty one.
		fontName.setOnClickListener {
			if (fonts.families.isNotEmpty()) chooseFont() else chooseFontsFolder()
		}
		// Tapping the book behind the menu goes back to it.
		findViewById<View>(R.id.style_preview).setOnClickListener { closeMenu() }

		tocList.layoutManager = LinearLayoutManager(this)
		tocList.itemAnimator = null
		tocList.adapter = tocAdapter

		bookmarkList.layoutManager = LinearLayoutManager(this)
		bookmarkList.itemAnimator = null
		bookmarkList.adapter = bookmarkAdapter

		searchList.layoutManager = LinearLayoutManager(this)
		searchList.itemAnimator = null
		searchList.adapter = searchAdapter
		searchField.setOnEditorActionListener { _, actionId, event ->
			val enter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
			if (actionId == EditorInfo.IME_ACTION_SEARCH || enter) {
				search(searchField.text.toString())
				true
			} else {
				false
			}
		}
		searchField.doAfterTextChanged { text -> searchClear.isVisible = !text.isNullOrEmpty() }
		searchClear.setOnClickListener { endSearch() }
		searchPrevious.setOnClickListener { showResult(searchIndex - 1) }
		searchNext.setOnClickListener { showResult(searchIndex + 1) }
		searchPosition.setOnClickListener { openMenu(Section.CONTENTS) }
		findViewById<View>(R.id.search_end).setOnClickListener { endSearch() }
		bookInfoButton.setOnClickListener { showSection(Section.INFO) }

		libraryAdapter = LibraryAdapter(
			library = library,
			covers = app.covers,
			scope = lifecycleScope,
			onAdd = ::pickEpub,
			onOpen = { selected ->
				// The next visit to the library starts with every book.
				if (librarySearchField.text.isNotEmpty()) librarySearchField.text.clear()
				if (selected.id == taskBookId) {
					if (book == null && openJob?.isActive != true) openBook(selected) else closeMenu()
				} else {
					startActivity(BookTasks.intent(this, selected.id))
					// The library-only task has served its purpose once a book is chosen.
					if (taskBookId == null) finishAndRemoveTask() else closeMenu()
				}
			},
			onDelete = { selected -> confirmDelete(selected) },
			onLink = { url -> openExternal(Uri.parse(getString(url))) },
			emptyHint = getString(if (isBoox) R.string.library_hint_boox else R.string.library_hint_android),
		)
		libraryList.layoutManager = GridLayoutManager(this, libraryColumns()).apply {
			spanSizeLookup = object : GridLayoutManager.SpanSizeLookup() {
				override fun getSpanSize(position: Int) = if (libraryAdapter.isFullRow(position)) spanCount else 1
			}
		}
		libraryList.itemAnimator = null
		libraryList.adapter = libraryAdapter

		librarySearchField.setOnEditorActionListener { _, actionId, event ->
			val enter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
			if (actionId == EditorInfo.IME_ACTION_SEARCH || enter) {
				hideKeyboard()
				true
			} else {
				false
			}
		}
		librarySearchField.doAfterTextChanged { text ->
			librarySearchClear.isVisible = !text.isNullOrEmpty()
			libraryAdapter.query = text?.toString().orEmpty()
			libraryList.scrollToPosition(0)
		}
		librarySearchClear.setOnClickListener { librarySearchField.text.clear() }

		libraryAdapter.setOrder(prefs.librarySort, prefs.librarySortReversed)
		sortButtons = listOf(
			LibrarySort.READ to R.string.sort_read,
			LibrarySort.ADDED to R.string.sort_added,
			LibrarySort.TITLE to R.string.sort_title,
			LibrarySort.AUTHOR to R.string.sort_author,
		).associate { (order, text) ->
			order to button(getString(text)) { chooseSort(order) }.apply {
				gravity = Gravity.CENTER_VERTICAL or Gravity.START
				compoundDrawablePadding = dp(8)
				compoundDrawableTintList = ContextCompat.getColorStateList(context, R.color.button_text)
			}.also { view ->
				// Stacked, sharing borders: each after the first overlaps the one above by a border's width.
				librarySortList.addView(
					view,
					LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
						if (librarySortList.childCount > 0) topMargin = -dp(1)
					},
				)
			}
		}
		librarySortButton.setOnClickListener { showSortList(!librarySortList.isVisible) }
		updateSortControls()
	}

	/** Opens or closes the library's orders; the books stay as they are until one is chosen. */
	private fun showSortList(visible: Boolean) {
		if (visible) hideKeyboard()
		librarySortList.isVisible = visible
		librarySortButton.isSelected = visible
	}

	/** A new order in its own direction; the chosen one again, reversed. */
	private fun chooseSort(order: LibrarySort) {
		val reversed = order == libraryAdapter.sort && !libraryAdapter.reversed
		prefs.librarySort = order
		prefs.librarySortReversed = reversed
		libraryAdapter.setOrder(order, reversed)
		updateSortControls()
		showSortList(false)
		libraryAdapter.refresh(book?.id)
		libraryList.scrollToPosition(0)
	}

	/** The arrow on the button and the chosen order point the way the books run. */
	private fun updateSortControls() {
		val order = libraryAdapter.sort
		val descending = order.descending != libraryAdapter.reversed
		val arrow = if (descending) R.drawable.ic_arrow_down else R.drawable.ic_arrow_up
		librarySortButton.setImageResource(if (descending) R.drawable.ic_sort_down else R.drawable.ic_sort_up)
		val dates = order == LibrarySort.READ || order == LibrarySort.ADDED
		val direction = getString(
			when {
				dates && descending -> R.string.sort_newest_first
				dates -> R.string.sort_oldest_first
				descending -> R.string.sort_z_to_a
				else -> R.string.sort_a_to_z
			},
		)
		sortButtons.forEach { (key, view) ->
			val chosen = key == order
			view.isSelected = chosen
			view.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, if (chosen) arrow else 0, 0)
			view.contentDescription = if (chosen) "${view.text}, $direction" else null
		}
		librarySortButton.contentDescription = getString(R.string.sort_books_by, sortButtons[order]?.text, direction)
	}

	/** The library, with its search field while there are books to search. */
	private fun refreshLibrary() {
		val hasBooks = library.all().isNotEmpty()
		libraryTools.isVisible = hasBooks
		if (!hasBooks) showSortList(false)
		libraryAdapter.refresh(book?.id)
		if (!authorsCompleted) {
			authorsCompleted = true
			lifecycleScope.launch {
				if (library.completeAuthors() && libraryAdapter.query.isNotBlank()) libraryAdapter.refresh(book?.id)
			}
		}
	}

	private fun libraryColumns() = (resources.configuration.screenWidthDp / LIBRARY_COLUMN_DP).coerceIn(2, 6)

	/** The books that fit on the first screen of the library. */
	private fun firstScreenOfBooks(): Int {
		val configuration = resources.configuration
		val columns = libraryColumns()
		val tileHeight = configuration.screenWidthDp / columns * 3 / 2 + LIBRARY_TITLE_DP
		val rows = configuration.screenHeightDp / tileHeight.coerceAtLeast(1) + 1
		return columns * rows
	}

	private suspend fun preloadCovers() {
		coversPreloaded = true
		libraryAdapter.preload(firstScreenOfBooks())
	}

	/** Built the first time Settings is opened; most sessions never open it. */
	private fun setUpSettings() {
		if (settingsBuilt) return
		settingsBuilt = true
		val content = findViewById<LinearLayout>(R.id.settings_content)
		content.addView(heading(R.string.theme_heading))
		val themes = LinearLayout(this).apply {
			// Room for the outer half of the shared borders, which overlap the row's edge.
			setPadding(dp(1), 0, dp(1), 0)
			clipToPadding = false
		}
		themeButtons = listOf(
			ThemeMode.SYSTEM to R.string.theme_system,
			ThemeMode.LIGHT to R.string.theme_light,
			ThemeMode.DARK to R.string.theme_dark,
		).associate { (mode, text) ->
			mode to button(getString(text)) { chooseTheme(mode) }.also { view ->
				themes.addView(
					view,
					LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(-dp(1), 0, -dp(1), 0) },
				)
			}
		}
		// Segmented, like the tabs: neighbouring buttons overlap by a border's width and share it.
		content.addView(themes, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		updateThemeButtons()

		content.addView(heading(R.string.zones_heading))
		val grid = GridLayout(this).apply {
			columnCount = 3
			rowCount = 3
			// Room for the outer half of the shared borders, which overlap the grid's edge.
			setPadding(dp(1), dp(1), dp(1), dp(1))
			clipToPadding = false
		}
		zoneButtons = List(9) { index ->
			button("") { cycleZone(index) }.also { view ->
				grid.addView(
					view,
					GridLayout.LayoutParams(
						GridLayout.spec(index / 3, 1f),
						GridLayout.spec(index % 3, 1f),
					).apply {
						width = 0
						height = dp(64)
						setMargins(-dp(1), -dp(1), -dp(1), -dp(1))
					},
				)
			}
		}
		content.addView(grid, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		content.addView(label(R.string.zones_hint))
		updateZoneButtons()

		// The logo, with the app's name and version beside it; the menu header leaves it to the book's title.
		content.addView(
			LinearLayout(this).apply {
				orientation = LinearLayout.HORIZONTAL
				gravity = android.view.Gravity.CENTER_VERTICAL
				setPadding(0, dp(16), 0, dp(12))
				addView(
					ImageView(this@MainActivity).apply {
						// The logo brings its own white disc, so it shows in both themes.
						setImageResource(R.drawable.logo)
						importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
					},
					LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(12) },
				)
				addView(
					LinearLayout(this@MainActivity).apply {
						orientation = LinearLayout.VERTICAL
						addView(heading(R.string.app_name).apply { setPadding(0, 0, 0, 0) })
						addView(
							label(getString(R.string.version_label, packageManager.getPackageInfo(packageName, 0).versionName)).apply {
								gravity = android.view.Gravity.START
								setPadding(0, 0, 0, 0)
							},
						)
					},
					LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
				)
			},
			LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
		)
		val links = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
			topMargin = dp(8)
		}
		content.addView(button(getString(R.string.website)) { openExternal(Uri.parse(getString(R.string.website_url))) }, links)
		content.addView(button(getString(R.string.privacy)) { openExternal(Uri.parse(getString(R.string.privacy_url))) }, links)
		content.addView(button(getString(R.string.licenses)) { showLicenses() }, links)
	}

	/** The notices the libraries' licenses ask to be shown with the app; readable offline. */
	private fun showLicenses() {
		val text = assets.open(LICENSES_ASSET).bufferedReader().use { it.readText() }
		AlertDialog.Builder(this)
			.setTitle(R.string.licenses)
			.setMessage(text)
			.setPositiveButton(android.R.string.ok, null)
			.show()
	}

	// --- Opening books ---------------------------------------------------------

	/**
	 * Opens [selected] in the background. It always runs to the end, even if the screen goes
	 * away, so the result is never dropped unclosed; it is closed if nobody takes it.
	 */
	private fun startOpening(selected: Book): Deferred<OpenedBook?> = lifecycleScope.async(Dispatchers.IO + NonCancellable) {
		app.readium.open(library.file(selected.id))?.let { opened ->
			val toc = buildToc(opened.tableOfContents)
			if (toc.isNotEmpty()) {
				OpenedBook(opened, toc, sections = false)
			} else {
				val sections = buildSections(opened.readingOrder) { number -> getString(R.string.toc_section, number) }
				OpenedBook(opened, sections, sections = true)
			}
		}
	}

	@OptIn(ExperimentalCoroutinesApi::class)
	private fun Deferred<OpenedBook?>.closeWhenDone() = invokeOnCompletion { error ->
		if (error == null) getCompleted()?.publication?.close()
	}

	private fun openBook(selected: Book, opening: Deferred<OpenedBook?> = startOpening(selected)) {
		openJob?.cancel()
		showLoading(selected)
		openJob = lifecycleScope.launch {
			// The navigator declares every font so switching between them never reloads it. The
			// last listing of the folder is enough for that; it is listed again once the book shows.
			val scan = if (fonts.folder != null && !fonts.restore()) async { fonts.ensureScanned() } else null
			val opened = try {
				opening.await()
			} catch (error: CancellationException) {
				opening.closeWhenDone()
				throw error
			}
			var unclaimed = opened
			try {
				scan?.await()
				if (opened == null) {
					openFailed(selected)
					return@launch
				}
				unclaimed = null
				showBook(selected, opened)
			} finally {
				unclaimed?.publication?.close()
			}
		}
	}

	/** Labels this task in recents with the book's title and cover. */
	private suspend fun updateTaskDescription(selected: Book) {
		val cover = app.covers.load(selected.id, library.coverFile(selected.id))
		// Deprecated, but the only form that takes a bitmap icon on every Android version
		// (the builder's Icon setter isn't available on all devices).
		@Suppress("DEPRECATION")
		setTaskDescription(ActivityManager.TaskDescription(selected.title, cover))
	}

	private fun openFailed(selected: Book) {
		hideLoading()
		updateFooter()
		toast(R.string.open_failed)
		// A freshly imported file that isn't a readable EPUB shouldn't stay in the library.
		if (selected.pendingMetadata) {
			library.delete(selected.id)
			if (prefs.lastBookId == selected.id) prefs.lastBookId = null
			// This task's book is gone; it now works like the library task.
			if (taskBookId == selected.id) taskBookId = null
		}
		showNoBook(true)
		openMenu(Section.LIBRARY)
	}

	/**
	 * Covers the reader with the book's cover and title from the moment it is chosen until its
	 * first page is drawn, so there is immediate feedback and no flash of the previous book.
	 */
	private fun showLoading(selected: Book) {
		closeMenu()
		showNoBook(false)
		showEnd(false)
		loadingTitle.text = selected.title
		val coverFile = library.coverFile(selected.id)
		val cached = app.covers.cached(selected.id)
		loadingCover.setImageBitmap(cached)
		// No empty frame for books without a cover (every book the first time it opens).
		loadingCover.isVisible = cached != null || coverFile.exists()
		loadingView.isVisible = true
		// The footer belongs to the book being replaced; blank it until the new one reports.
		chapterTitleView.setTextIfChanged("")
		chapterPageView.setTextIfChanged("")
		progressView.setTextIfChanged("")
		if (cached == null && loadingCover.isVisible) {
			// Wait a moment for the cover, so the screen appears once, with it.
			window.decorView.holdDrawing(lifecycleScope, COVER_WAIT_MS) {
				val bitmap = app.covers.load(selected.id, coverFile)
				if (bitmap == null) loadingCover.isVisible = false else loadingCover.setImageBitmap(bitmap)
			}
		}
		// The web view engine starts while the book is parsed, once the loading screen is up.
		if (!app.isWebViewPrepared) loadingView.afterNextFrame { app.prepareWebView() }
		startLoadingTimeout()
	}

	/** Never leave the reader covered if Readium doesn't report a drawn page. */
	private fun startLoadingTimeout() {
		loadingTimeout?.cancel()
		loadingTimeout = lifecycleScope.launch {
			delay(LOADING_TIMEOUT_MS)
			hideLoading()
		}
	}

	private fun hideLoading() {
		loadingTimeout?.cancel()
		loadingView.isVisible = false
		loadingCover.setImageDrawable(null)
		// In the same frame that reveals the page.
		if (footerStale && !menu.isVisible) {
			footerStale = false
			updateFooter()
			updateClock()
			updateBattery()
		}
	}

	/**
	 * Lets the chapters Readium preloads on either side draw while offscreen, so crossing
	 * into the next chapter shows a finished page right away.
	 */
	private fun preRasterWebViews(view: View?) {
		when (view) {
			is WebView -> if (!view.settings.offscreenPreRaster) view.settings.offscreenPreRaster = true
			is ViewGroup -> for (index in 0 until view.childCount) preRasterWebViews(view.getChildAt(index))
		}
	}

	/**
	 * Readium serves every page and font itself, from its own web address, so a book's pages
	 * never need the device's files or other apps' content (content://, which web views may
	 * otherwise read from).
	 */
	private fun denyLocalFiles(view: View) {
		when (view) {
			is WebView -> view.settings.apply {
				allowContentAccess = false
				allowFileAccess = false
			}
			is ViewGroup -> for (index in 0 until view.childCount) denyLocalFiles(view.getChildAt(index))
		}
	}

	@RequiresApi(Build.VERSION_CODES.O)
	private fun guardWebViews(view: View) {
		when (view) {
			is WebView -> {
				val client = view.webViewClient
				if (client !is GuardedWebViewClient) {
					view.webViewClient = GuardedWebViewClient(client, ::openExternal, ::onRendererGone)
				}
			}
			is ViewGroup -> for (index in 0 until view.childCount) guardWebViews(view.getChildAt(index))
		}
	}

	/**
	 * The web view renderer, shared by every open book, crashed or was killed. Each web view
	 * reports it; the first report replaces the book's web views. A book that crashes it again
	 * right away isn't retried.
	 */
	private fun onRendererGone(crashed: Boolean) {
		readerArea.post {
			val current = book ?: return@post
			Log.w(TAG, if (crashed) "Web view renderer crashed" else "Web view renderer was stopped")
			closeBook()
			val now = SystemClock.uptimeMillis()
			when {
				!isStarted() -> releasedBook = current
				now - lastRendererGone > RENDERER_RETRY_MS -> {
					lastRendererGone = now
					openBook(current)
				}
				else -> {
					toast(R.string.open_failed)
					showNoBook(true)
					openMenu(Section.LIBRARY)
				}
			}
		}
	}

	private fun showBook(selected: Book, opened: OpenedBook) {
		closeBook()
		book = selected
		publication = opened.publication
		menuTitle.text = selected.title
		updateStyleControls()
		tocAdapter.submit(opened.toc)
		bookmarks = selected.bookmarks.mapNotNull { json -> runCatching { Locator.fromJSON(JSONObject(json)) }.getOrNull() }
		updateBookmarksTab()
		showsSections = opened.sections
		if (opened.sections) findSectionTitles(opened)

		val initialLocator = selected.locator?.let { json ->
			runCatching { Locator.fromJSON(JSONObject(json)) }.getOrNull()
		}
		try {
			attachNavigator(opened.publication, initialLocator)
		} catch (error: RuntimeException) {
			// Readium rejected the book while building the reader.
			Log.w(TAG, "Cannot show ${selected.id}: ${error.javaClass.simpleName}")
			runCatching { closeBook() }.onFailure { publication?.close() }
			publication = null
			book = null
			navigator = null
			openFailed(selected)
			return
		}
		tocList.layoutDirection = if (isRtl()) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
		searchList.layoutDirection = tocList.layoutDirection
		scheduleTrim()
	}

	/** Rebuilds the navigator in place, for fonts added to the folder since the book opened. */
	private fun reloadNavigator() {
		val opened = publication ?: return
		locatorJob?.cancel()
		attachNavigator(opened, currentLocator)
	}

	private fun attachNavigator(opened: Publication, locator: Locator?) {
		// Before any web view exists, so no book's script runs with cookies on. Usually done
		// already, while the book was parsed.
		app.prepareWebView()
		// Books share one web address, so what a book's script stored must not reach the next
		// book; another book open in a different task loses its stored data too.
		WebStorage.getInstance().deleteAllData()
		val configuration = EpubNavigatorFragment.Configuration(
			shouldApplyInsetsPadding = false,
			decorationTemplates = decorationTemplates(),
		)
		val families = fonts.families
		fonts.declare(configuration, families)
		declaredFamilies = families.map { it.family }.toSet()
		supportFragmentManager.fragmentFactory = EpubNavigatorFactory(opened).createFragmentFactory(
			initialLocator = locator,
			initialPreferences = epubPreferences(),
			listener = navigatorListener,
			paginationListener = paginationListener,
			configuration = configuration,
		)
		// State loss is fine: the navigator is always rebuilt from the saved locator.
		supportFragmentManager.commitNow(allowStateLoss = true) {
			replace(R.id.navigator_container, EpubNavigatorFragment::class.java, null, NAVIGATOR_TAG)
		}
		val fragment = supportFragmentManager.findFragmentByTag(NAVIGATOR_TAG) as EpubNavigatorFragment
		navigator = fragment
		readerArea.requestFocus()
		awaitingFirstPage = true
		if (loadingView.isVisible) startLoadingTimeout()
		fragment.addInputListener(object : InputListener {
			override fun onTap(event: TapEvent): Boolean {
				// A real tap reaches here well within the window; anything later is a script.
				val recent = SystemClock.uptimeMillis() - readerArea.lastUpTime <= LINK_TAP_WINDOW_MS
				if (recent && takeTapCredit()) handleTap(readerArea.lastDownX, readerArea.lastDownY)
				return true
			}
		})
		// Bookmarks keep words, which fixed-layout pages don't lay out in pages of their own.
		bookmarkToggle.isVisible = opened.metadata.layout != Layout.FIXED
		// Fixed-layout pages can be zoomed and panned, so swipes stay theirs.
		readerArea.onSwipe = if (opened.metadata.layout == Layout.FIXED) null else { leftward -> onSwipe(leftward) }
		locatorJob = lifecycleScope.launch {
			fragment.currentLocator.collect { locator -> onLocatorChanged(locator) }
		}
		// A rebuilt navigator, for a new font, still shows the search result.
		searchResults.getOrNull(searchIndex)?.let(::markResult)
	}

	private fun closeBook() {
		showEnd(false)
		onLastPage = false
		locatorJob?.cancel()
		locatorJob = null
		firstPageJob?.cancel()
		firstPageJob = null
		pendingJump?.cancel()
		pendingJump = null
		readerArea.onSwipe = null
		linkHistory.clear()
		footnoteDialog?.dismiss()
		footnoteDialog = null
		navigator?.let { fragment -> supportFragmentManager.commitNow(allowStateLoss = true) { remove(fragment) } }
		navigator = null
		// The factory holds the publication; let it go with the navigator.
		supportFragmentManager.fragmentFactory = FragmentFactory()
		sectionTitlesJob?.cancel()
		sectionTitlesJob = null
		showsSections = false
		resetSearch()
		pageBookmarkJob?.cancel()
		pageBookmarkJob = null
		bookmarks = emptyList()
		updateBookmarksTab()
		bookmarkAdapter.submit(emptyList())
		setPageBookmark(-1)
		bookmarkToggle.isVisible = false
		publication?.close()
		publication = null
		book = null
		currentLocator = null
		pageInChapter = null
		menuTitle.setText(R.string.app_name)
		tocAdapter.submit(emptyList())
		updateStyleControls()
		updateFooter()
	}

	private fun confirmDelete(selected: Book) {
		AlertDialog.Builder(this)
			.setTitle(R.string.delete_title)
			.setMessage(selected.title)
			.setPositiveButton(R.string.delete) { _, _ ->
				library.delete(selected.id)
				if (prefs.lastBookId == selected.id) prefs.lastBookId = null
				if (selected.id == taskBookId) {
					// This task's book is gone; it stays open as a library task, on the library.
					taskBookId = null
					releasedBook = null
					openJob?.cancel()
					hideLoading()
					closeBook()
					setTaskDescription(ActivityManager.TaskDescription())
					showNoBook(true)
					// Deleted from the end screen: on to the next book. An empty library has its own screen.
					if (!menu.isVisible && library.all().isNotEmpty()) openMenu(Section.LIBRARY)
				} else {
					BookTasks.remove(this, selected.id)
				}
				refreshLibrary()
			}
			.setNegativeButton(R.string.cancel, null)
			.show()
	}

	private val navigatorListener = object : EpubNavigatorFragment.Listener {
		// Links outside the book arrive here only where the web views can't be guarded (Android 7);
		// elsewhere GuardedWebViewClient handles them. Only links the reader just tapped open.
		override fun onExternalLinkActivated(url: AbsoluteUrl) {
			if (SystemClock.uptimeMillis() - readerArea.lastUpTime > LINK_TAP_WINDOW_MS) return
			openExternal(Uri.parse(url.toString()))
		}

		override fun shouldFollowInternalLink(link: Link, context: HyperlinkNavigator.LinkContext?): Boolean {
			// A footnote opens over the page, where reading continues once it is dismissed. One
			// at a time, and only for a touch on the reader.
			if (context is HyperlinkNavigator.FootnoteContext) {
				if (!menu.isVisible && footnoteDialog?.isShowing != true && takeTapCredit()) {
					footnoteDialog = showFootnote(context.noteContent)
				}
				return false
			}
			// The pager shows only the reading order; anything else (a non-linear note, an image)
			// would go nowhere.
			val target = link.url().removeFragment()
			if (publication?.readingOrder?.any { it.url().isEquivalent(target) } != true) return false
			val last = linkHistory.lastOrNull()
			if (last != null && last.href.removeFragment().isEquivalent(target)) {
				// Following a link back to where the last one was followed from, as notes do.
				linkHistory.removeAt(linkHistory.lastIndex)
			} else {
				currentLocator?.let { here ->
					linkHistory.addLast(here)
					if (linkHistory.size > MAX_LINK_HISTORY) linkHistory.removeAt(0)
				}
			}
			return true
		}
	}

	private val paginationListener = object : EpubNavigatorFragment.PaginationListener {
		override fun onPageLoaded() {
			// Readium loads the chapters on either side too; only the one being opened counts.
			if (awaitingFirstPage && isCurrentPageShowing()) onFirstPageShown()
		}

		override fun onPageChanged(pageIndex: Int, totalPages: Int, locator: Locator) {
			pageChanges++
			// Only reported once the current page is in place.
			if (awaitingFirstPage) onFirstPageShown()
			// Readium counts columns from the left; right-to-left books start on the rightmost one.
			val page = if (isRtl()) totalPages - pageIndex else pageIndex + 1
			pageInChapter = "$page/$totalPages"
			val lastFile = publication?.readingOrder?.lastOrNull()?.url()
			onLastPage = page == totalPages && lastFile != null && locator.href.removeFragment().isEquivalent(lastFile)
			// Moved away from the end, by the contents or a new layout: the page itself shows.
			if (!onLastPage) showEnd(false)
			updateFooter()
			if (searchBar.isVisible && pendingJump?.isActive != true) placeSearchBar()
			checkPageBookmark(locator)
			preRasterWebViews(navigator?.view)
		}
	}

	/**
	 * Spends the credit a touch on the reader earns, so a book's script, which can report taps
	 * and footnotes of its own, can't act without one.
	 */
	private fun takeTapCredit(): Boolean {
		tapsUsed = maxOf(tapsUsed, readerArea.upCount - MAX_PENDING_TAPS)
		if (tapsUsed >= readerArea.upCount) return false
		tapsUsed++
		return true
	}

	/**
	 * Whether the page the pager is showing has loaded; Readium hides it until then. Readium's
	 * pager resumes only the page it shows, and holds the pages on either side at started.
	 */
	private fun isCurrentPageShowing(): Boolean {
		val page = navigator?.childFragmentManager?.fragments?.firstOrNull { it.isResumed } ?: return true
		val webView = page.view?.let(::findWebView) ?: return true
		return webView.isVisible
	}

	private fun findWebView(view: View): WebView? = when (view) {
		is WebView -> view
		is ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { findWebView(view.getChildAt(it)) }
		else -> null
	}

	/** The book's first page is on screen: reveal it, then do what could wait until now. */
	private fun onFirstPageShown() {
		awaitingFirstPage = false
		hideLoading()
		// The web views exist now, and with them the web view's own crash handler.
		app.watchForCrashes()
		val current = book ?: return
		val opened = publication ?: return
		if (firstPageJob != null) return
		firstPageJob = lifecycleScope.launch {
			if (current.pendingMetadata) {
				library.completeMetadata(current, opened)
				menuTitle.text = current.title
			}
			updateTaskDescription(current)
			// A font added or removed since the folder was last listed.
			if (fonts.folder != null && !fonts.isScanned) refreshFonts()
			if (!coversPreloaded) {
				delay(COVER_PRELOAD_DELAY_MS)
				preloadCovers()
			}
		}
	}

	private fun onLocatorChanged(locator: Locator) {
		currentLocator = locator
		book?.let { library.saveLocator(it.id, locator.toJSON().toString()) }
		updateFooter()
	}

	private fun epubPreferences() = EpubPreferences(
		fontSize = style.fontSize,
		fontFamily = currentFontFamily()?.takeIf { it in declaredFamilies }?.let(::FontFamily),
		spread = Spread.NEVER,
		scroll = false,
		theme = if (isNight) Theme.DARK else Theme.LIGHT,
		lineHeight = style.lineHeight,
		pageMargins = style.pageMargins,
		textAlign = style.alignment?.let { if (it == Alignment.RAGGED) TextAlign.START else TextAlign.JUSTIFY },
		// Readium hyphenates justified text by default; words stay whole unless hyphenation is chosen.
		hyphens = style.alignment?.let { it == Alignment.HYPHENATED },
		// Readium applies line spacing and alignment only over the book's own styles, and then also
		// evens out the book's font sizes; so the book keeps its styles until either is chosen.
		publisherStyles = if (style.lineHeight == null && style.alignment == null) null else false,
		// Maximum contrast for e-ink, whatever greys the book asks for.
		textColor = Color(ContextCompat.getColor(this, R.color.ink)),
		backgroundColor = Color(ContextCompat.getColor(this, R.color.paper)),
	)

	// --- Navigation ------------------------------------------------------------

	private fun isRtl() = navigator?.settings?.value?.readingProgression == ReadingProgression.RTL

	private fun goNext() {
		val nav = navigator ?: return
		if (bookEnd.isVisible) return
		// Readium has no page after the last one, and says so only for fixed-layout books.
		if (onLastPage || !nav.goForward(animated = false)) showEnd(true)
	}

	private fun goPrevious() {
		// Back from the end screen to the last page, which is still in place under it.
		if (bookEnd.isVisible) return showEnd(false)
		navigator?.goBackward(animated = false)
	}

	private fun showEnd(visible: Boolean) {
		if (bookEnd.isVisible == visible) return
		if (visible) bookEndTitle.text = book?.title
		bookEnd.isVisible = visible
	}

	private fun goToBeginning() {
		val nav = navigator ?: return
		val first = publication?.readingOrder?.firstOrNull() ?: return
		linkHistory.clear()
		showEnd(false)
		nav.go(first, animated = false)
	}

	private fun onSwipe(leftward: Boolean) {
		if (menu.isVisible || loadingView.isVisible || navigator == null) return
		// Swiping left brings in the page on the right: the next one in a left-to-right book.
		if (leftward != isRtl()) goNext() else goPrevious()
	}

	private fun navigateTo(entry: TocEntry) {
		// A jump from the contents starts a new trail; Back no longer returns to old links.
		linkHistory.clear()
		showEnd(false)
		val nav = navigator ?: return closeMenu()
		val opened = publication ?: return closeMenu()
		val here = currentLocator?.href?.removeFragment()?.toString()
		val before = pageChanges
		val moved = nav.go(entry.link, animated = false)
		// Readium pages only through the reading order; non-linear items and broken links go nowhere.
		val pages = moved && opened.readingOrder.indexOfFirstWithHref(entry.link.url()) != null
		val sameChapter = here == entry.path
		val anchor = entry.link.url().fragment
		// Only a jump to the start of the loaded chapter is applied at once.
		if (!pages || here == null || opened.metadata.layout == Layout.FIXED || (sameChapter && anchor == null)) {
			closeMenu()
			return
		}
		// Otherwise the page appears a little later (another chapter loads blank, an anchor is
		// scrolled to by script): keep the contents up until it is ready, so the screen goes
		// straight to it.
		if (!sameChapter) tocAdapter.setActive(entry)
		pendingJump?.cancel()
		pendingJump = lifecycleScope.launch {
			// A move to the same page shows no new page.
			withTimeoutOrNull(if (sameChapter) SAME_CHAPTER_JUMP_TIMEOUT_MS else JUMP_TIMEOUT_MS) {
				while (pageChanges == before) delay(MATCH_LOOKUP_MS)
			}
			// Readium can stop a page short of an anchor; turn on to it, still under the menu.
			if (anchor != null) {
				val script = revealScript("document.getElementById(${JSONObject.quote(anchor)})")
				for (attempt in 1..MATCH_LOOKUPS) {
					if (runCatching { nav.evaluateJavascript(script) }.getOrNull()?.toDoubleOrNull() != null) break
					delay(MATCH_LOOKUP_MS)
				}
			}
			closeMenu()
		}
	}

	/**
	 * Names the sections of a book without a table of contents after the first heading in each,
	 * in the background, so the book opens as fast as any other. Until then they are numbered.
	 */
	private fun findSectionTitles(opened: OpenedBook) {
		sectionTitlesJob = lifecycleScope.launch {
			val titles = withContext(Dispatchers.IO) {
				opened.toc.map { entry ->
					runCatching {
						opened.publication.get(entry.link)?.use { it.read(0L until SECTION_HEADING_BYTES) }
							?.getOrNull()?.let { bytes -> firstHeading(bytes.decodeToString()) }
					}.getOrNull()
				}
			}
			if (publication !== opened.publication || titles.all { it == null }) return@launch
			tocAdapter.submit(opened.toc.withTitles(titles))
			updateFooter()
		}
	}

	private fun showFootnote(html: String): AlertDialog {
		val dialog = AlertDialog.Builder(this)
			// The book's script can set the note to anything; a note is never this long, and parsing
			// an endless one would hold up the screen.
			.setMessage(HtmlCompat.fromHtml(html.take(MAX_NOTE_LENGTH), HtmlCompat.FROM_HTML_MODE_COMPACT).trimEnd())
			.setPositiveButton(android.R.string.ok, null)
			.create()
		val dialogWindow = dialog.window
		// A dialog that takes focus brings the hidden system bars back on older Android versions,
		// animating them in and out. It asks for them hidden before it gets focus.
		dialogWindow?.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
		dialog.show()
		dialogWindow?.let { window ->
			WindowCompat.getInsetsController(window, window.decorView).apply {
				systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
				hide(WindowInsetsCompat.Type.systemBars())
			}
			window.clearFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
		}
		return dialog
	}

	/** Tap position is relative to [readerArea], which spans the full width above the footer. */
	private fun handleTap(x: Float, y: Float) {
		if (menu.isVisible) return
		if (navigator == null) {
			openMenu(Section.LIBRARY)
			return
		}
		val width = readerArea.width
		val height = readerArea.height
		if (width <= 0 || height <= 0) return

		val column = (x / width * 3).toInt().coerceIn(0, 2)
		val row = (y / height * 3).toInt().coerceIn(0, 2)
		// Zones are configured for left-to-right books; mirror the grid for right-to-left,
		// so each action keeps its meaning and moves to the opposite side.
		val zone = if (isRtl()) 2 - column else column
		when (prefs.zones[row * 3 + zone]) {
			ZoneAction.MENU -> openMenu()
			ZoneAction.NEXT -> goNext()
			ZoneAction.PREV -> goPrevious()
		}
	}

	private fun handleKey(keyCode: Int): Boolean {
		if (menu.isVisible) {
			if (keyCode == KeyEvent.KEYCODE_ESCAPE) {
				closeMenu()
				return true
			}
			return false
		}
		if (navigator == null) return false
		when (keyCode) {
			KeyEvent.KEYCODE_PAGE_DOWN -> goNext()
			KeyEvent.KEYCODE_PAGE_UP -> goPrevious()
			KeyEvent.KEYCODE_DPAD_RIGHT -> if (isRtl()) goPrevious() else goNext()
			KeyEvent.KEYCODE_DPAD_LEFT -> if (isRtl()) goNext() else goPrevious()
			KeyEvent.KEYCODE_M, KeyEvent.KEYCODE_MENU -> openMenu()
			else -> return false
		}
		return true
	}

	// --- Footer ----------------------------------------------------------------

	private fun updateFooter() {
		val locator = currentLocator
		val entry = locator?.let { tocAdapter.entryFor(it) }
		tocAdapter.setActive(entry)
		// Hidden under the menu or the loading screen: drawing it would refresh part of the screen
		// for nothing.
		if (menu.isVisible || loadingView.isVisible) {
			footerStale = true
			return
		}

		// Title and page are separate views so a long title is cut short and the page never is.
		val title = if (locator == null) "" else entry?.title.orEmpty()
		val page = if (locator == null) "" else pageInChapter.orEmpty()
		val rtlTitle = TextDirectionHeuristics.FIRSTSTRONG_LTR.isRtl(title, 0, title.length)
		val direction = if (rtlTitle) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
		if (chapterInfoRow.layoutDirection != direction) chapterInfoRow.layoutDirection = direction
		chapterTitleView.setTextIfChanged(if (locator != null && title.isEmpty() && page.isEmpty()) "•" else title)
		chapterPageView.setTextIfChanged(
			when {
				page.isEmpty() -> ""
				title.isEmpty() -> page
				rtlTitle -> "$page • "
				else -> " • $page"
			},
		)
		// The top-level chapter only: "2.1/15" reads as a decimal, and the section's title is
		// already in the middle of the footer.
		val chapterNumber =
			if (entry != null && tocAdapter.topLevelCount > 0) {
				"${entry.number.substringBefore('.')}/${tocAdapter.topLevelCount}"
			} else {
				"-"
			}
		val percent = locator?.locations?.totalProgression?.let { "${(it * 100).roundToInt()}%" } ?: "-"
		progressView.setTextIfChanged(if (locator == null) "" else "$chapterNumber • $percent")
	}

	private fun updateClock() {
		if (menu.isVisible) {
			footerStale = true
			return
		}
		clockView.setTextIfChanged(DateFormat.getTimeFormat(this).format(Date()))
	}

	/**
	 * Draws the battery from [batteryStatus]. Android reports it often (voltage, temperature),
	 * so only a change in the percentage or the icon reaches the screen.
	 */
	private fun updateBattery() {
		if (menu.isVisible) {
			footerStale = true
			return
		}
		val status = batteryStatus
		val level = status?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
		val scale = status?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
		val present = status?.getBooleanExtra(BatteryManager.EXTRA_PRESENT, true) ?: false
		if (!present || level < 0 || scale <= 0) {
			if (batteryView.isVisible) batteryView.isVisible = false
			if (batteryBolt.isVisible) batteryBolt.isVisible = false
			return
		}
		val percent = (level * 100f / scale).roundToInt().coerceIn(0, 100)
		val plugged = status.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
		if (batteryBolt.isVisible != plugged) batteryBolt.isVisible = plugged
		batteryView.setTextIfChanged("$percent")
		batteryView.contentDescription =
			getString(if (plugged) R.string.battery_plugged else R.string.battery_level, percent)
		if (!batteryView.isVisible) batteryView.isVisible = true
	}

	/** Avoids redrawing unchanged text, which costs a refresh on e-ink. */
	private fun TextView.setTextIfChanged(value: String) {
		if (text.toString() != value) text = value
	}

	/**
	 * The screen behind the menu while no book is open. An empty library gets what the screen is
	 * for and where books come from; otherwise there's a way back to the library.
	 */
	private fun showNoBook(visible: Boolean) {
		readerMessage.isVisible = visible
		if (!visible) return
		val empty = library.all().isEmpty()
		readerMessageTitle.setTextIfChanged(getString(if (empty) R.string.reader_intro_title else R.string.no_book))
		readerIntroLogo.isVisible = empty
		readerIntro.isVisible = empty
		readerIntroZones.isVisible = prefs.zones == ReaderPreferences.DEFAULT_ZONES
		readerSelect.isVisible = !empty
	}

	private fun pickEpub() {
		try {
			pickDocument.launch(EPUB_MIME_TYPES)
		} catch (error: ActivityNotFoundException) {
			toast(R.string.open_failed)
		}
	}

	// --- Menu ------------------------------------------------------------------

	private fun openMenu(target: Section = if (navigator == null) Section.LIBRARY else section) {
		showSection(target)
		menu.isVisible = true
		barScrims.forEach { it.isVisible = true }
		setSystemBarsVisible(true)
	}

	private fun closeMenu() {
		if (!menu.isVisible) return
		hideKeyboard()
		menu.isVisible = false
		barScrims.forEach { it.isVisible = false }
		setSystemBarsVisible(false)
		readerArea.requestFocus()
		// Books may have come or gone while the menu was open.
		if (readerMessage.isVisible) showNoBook(true)
		// In the same frame that reveals the footer.
		if (footerStale) {
			footerStale = false
			updateFooter()
			updateClock()
			updateBattery()
		}
	}

	/**
	 * Shows or hides the system bars at once. Asked plainly, Android fades them in over half a
	 * second and out over one and a half: a long run of refreshes on e-ink.
	 */
	private fun setSystemBarsVisible(visible: Boolean) {
		barsWanted = visible
		if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
			val types = WindowInsetsCompat.Type.systemBars()
			if (visible) systemBars.show(types) else systemBars.hide(types)
			return
		}
		// Separately: a bar the app can't take control of holds up any request that includes it.
		snapBars(WindowInsetsCompat.Type.statusBars())
		snapBars(WindowInsetsCompat.Type.navigationBars())
	}

	/** Moves [types] straight to their final state, or animates them as usual if that isn't possible. */
	@RequiresApi(Build.VERSION_CODES.R)
	private fun snapBars(types: Int) {
		val cancel = CancellationSignal()
		var settled = false
		fun fallback() {
			if (settled) return
			settled = true
			if (barsWanted) systemBars.show(types) else systemBars.hide(types)
		}
		systemBars.controlWindowInsetsAnimation(
			types,
			-1L,
			null,
			cancel,
			object : WindowInsetsAnimationControlListenerCompat {
				override fun onReady(controller: WindowInsetsAnimationControllerCompat, types: Int) {
					if (settled) return
					settled = true
					controller.finish(barsWanted)
				}

				override fun onFinished(controller: WindowInsetsAnimationControllerCompat) = Unit

				override fun onCancelled(controller: WindowInsetsAnimationControllerCompat?) = fallback()
			},
		)
		// Control normally arrives within a frame. Some bars never grant it (the navigation
		// handle on recent Android versions, for one).
		readerArea.postDelayed({
			if (!settled) {
				cancel.cancel()
				fallback()
			}
		}, BAR_CONTROL_TIMEOUT_MS)
	}

	private fun showSection(requested: Section) {
		// Bookmarks of a book that has none, such as another book's last section.
		// The details of a book that is no longer open.
		val target = when {
			requested == Section.BOOKMARKS && bookmarks.isEmpty() -> Section.CONTENTS
			requested == Section.INFO && (book == null || publication == null) -> Section.CONTENTS
			else -> requested
		}
		if (target != section) hideKeyboard()
		if (target != Section.LIBRARY) showSortList(false)
		// A book added or removed since may show or hide All books / This book.
		if (target == Section.STYLES) updateOwnStyleSwitch()
		section = target
		sectionViews.forEach { (key, view) -> view.isVisible = key == target }
		val tab = if (target == Section.INFO) Section.CONTENTS else target
		tabViews.forEach { (key, view) -> view.isSelected = key == tab }
		when (target) {
			Section.INFO -> showInfo()
			Section.LIBRARY -> refreshLibrary()
			Section.CONTENTS -> showContents()
			Section.BOOKMARKS -> showBookmarks()
			Section.STYLES -> refreshFonts()
			Section.SETTINGS -> setUpSettings()
		}
	}

	/** The contents list, or a search's results in its place. */
	private fun showContents() {
		searchRow.isVisible = publication?.isSearchable == true
		bookInfoButton.isVisible = book != null && publication != null
		contentsTools.isVisible = searchRow.isVisible || bookInfoButton.isVisible
		val searching = searchQuery != null
		searchStatus.isVisible = searching
		searchList.isVisible = searching && searchResults.isNotEmpty()
		tocList.isVisible = !searching
		if (searching) {
			tocEmpty.isVisible = false
			searchIndex.takeIf { it >= 0 }?.let { searchList.scrollToPosition(it) }
			return
		}
		val empty = tocAdapter.itemCount == 0
		tocEmpty.isVisible = empty || showsSections
		when {
			empty -> tocEmpty.setText(if (navigator == null) R.string.no_contents else R.string.no_toc)
			showsSections -> tocEmpty.setText(R.string.toc_sections)
		}
		tocAdapter.activePosition.takeIf { it >= 0 }?.let { tocList.scrollToPosition(it) }
	}

	// --- Book info -------------------------------------------------------------

	/**
	 * The open book's details. Built in one go on the main thread, so the panel draws once: the
	 * only disk work is the file's size and its small package document.
	 */
	private fun showInfo() {
		val selected = book ?: return
		val opened = publication ?: return
		val locator = currentLocator
		val info = BookInfo.build(
			context = this,
			book = selected,
			publication = opened,
			file = library.file(selected.id),
			locator = locator,
			chapter = locator?.let { tocAdapter.entryFor(it) },
			chapterCount = tocAdapter.topLevelCount,
			bookmarkCount = bookmarks.size,
		)
		val content = infoContent
		content.removeAllViews()
		val ink = ContextCompat.getColor(this, R.color.ink)
		fun text(value: String, size: Float, bold: Boolean = false) = TextView(this).apply {
			text = value
			textSize = size
			setTextColor(ink)
			textDirection = View.TEXT_DIRECTION_FIRST_STRONG
			textAlignment = View.TEXT_ALIGNMENT_VIEW_START
			if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
		}
		val wide = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT) }

		// Back to Contents, where the panel was opened from.
		content.addView(
			LinearLayout(this).apply {
				orientation = LinearLayout.HORIZONTAL
				gravity = Gravity.CENTER_VERTICAL
				addView(
					ImageView(this@MainActivity, null, 0, R.style.Squidread_Button).apply {
						setImageResource(R.drawable.ic_back)
						imageTintList = ContextCompat.getColorStateList(context, R.color.button_text)
						scaleType = ImageView.ScaleType.CENTER
						setPadding(0, 0, 0, 0)
						contentDescription = getString(R.string.back)
						setOnClickListener { showSection(Section.CONTENTS) }
					},
					LinearLayout.LayoutParams(dp(46), dp(46)),
				)
				addView(
					heading(R.string.book_info).apply { setPadding(dp(12), 0, 0, 0) },
					LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
				)
			},
			wide(),
		)

		// The cover beside the title and authors.
		val cover = ImageView(this).apply {
			scaleType = ImageView.ScaleType.FIT_START
			adjustViewBounds = true
			importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
		}
		val cached = app.covers.cached(selected.id)
		if (cached != null) {
			cover.setImageBitmap(cached)
		} else {
			cover.isVisible = false
			lifecycleScope.launch {
				app.covers.load(selected.id, library.coverFile(selected.id))?.let {
					cover.setImageBitmap(it)
					cover.isVisible = true
				}
			}
		}
		content.addView(
			LinearLayout(this).apply {
				orientation = LinearLayout.HORIZONTAL
				setPadding(0, dp(16), 0, dp(8))
				addView(cover, LinearLayout.LayoutParams(dp(96), ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(14) })
				addView(
					LinearLayout(this@MainActivity).apply {
						orientation = LinearLayout.VERTICAL
						addView(text(info.title, 20f, bold = true))
						info.byline?.let { addView(text(it, 15f).apply { setPadding(0, dp(6), 0, 0) }) }
					},
					LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
				)
			},
			wide(),
		)

		// The description, six lines at first; More shows the rest when there is more.
		info.description?.let { description ->
			val body = text(description, 15f).apply {
				maxLines = DESCRIPTION_LINES
				ellipsize = android.text.TextUtils.TruncateAt.END
				setLineSpacing(0f, 1.3f)
				setPadding(0, dp(8), 0, dp(8))
			}
			val more = button(getString(R.string.info_more)) {}.apply { isVisible = false }
			more.setOnClickListener {
				val open = body.maxLines == DESCRIPTION_LINES
				body.maxLines = if (open) Int.MAX_VALUE else DESCRIPTION_LINES
				more.setText(if (open) R.string.info_less else R.string.info_more)
			}
			body.post {
				val layout = body.layout ?: return@post
				more.isVisible = layout.lineCount > 0 && layout.getEllipsisCount(layout.lineCount - 1) > 0
			}
			content.addView(body, wide())
			content.addView(more, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		}

		// Book, Reading and File, each under a rule: labels at the start, values beside them.
		info.groups.forEach { group ->
			content.addView(
				text(getString(group.title), 16f, bold = true).apply {
					setBackgroundResource(R.drawable.border_top)
					setPadding(0, dp(12), 0, dp(6))
				},
				wide().apply { topMargin = dp(16) },
			)
			group.rows.forEach { row ->
				content.addView(
					LinearLayout(this).apply {
						orientation = LinearLayout.HORIZONTAL
						setPadding(0, dp(5), 0, dp(5))
						addView(text(getString(row.label), 14f), LinearLayout.LayoutParams(dp(112), ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(12) })
						addView(text(row.value, 14f), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
					},
					wide(),
				)
			}
		}
		(content.parent as? View)?.scrollTo(0, 0)
	}

	// --- Bookmarks -------------------------------------------------------------

	private fun bookmarkRows(): List<BookmarkRow> {
		val rows = bookmarks.map { locator -> BookmarkRow(tocAdapter.entryFor(locator)?.title, bookmarkText(locator)) }
		// The footer's chapter lookup was borrowed; put it back.
		currentLocator?.let { tocAdapter.entryFor(it) }
		return rows
	}

	private fun showBookmarks() {
		bookmarkList.layoutDirection = tocList.layoutDirection
		bookmarkAdapter.submit(bookmarkRows())
	}

	/** The tab shows while the book has bookmarks; removing the last one goes back to Contents. */
	private fun updateBookmarksTab() {
		tabViews.getValue(Section.BOOKMARKS).isVisible = bookmarks.isNotEmpty()
		if (bookmarks.isEmpty() && section == Section.BOOKMARKS) {
			if (menu.isVisible) showSection(Section.CONTENTS) else section = Section.CONTENTS
		}
	}

	/** Adds a bookmark at the first word on the page, or removes the one the page has. */
	private fun toggleBookmark() {
		val nav = navigator ?: return
		val here = currentLocator ?: return
		val current = book ?: return
		pageBookmarkJob?.cancel()
		if (pageBookmark >= 0) {
			saveBookmarks(bookmarks.filterIndexed { index, _ -> index != pageBookmark })
			setPageBookmark(-1)
			return
		}
		pageBookmarkJob = lifecycleScope.launch {
			val words = runCatching { nav.evaluateJavascript(PAGE_WORD_SCRIPT) }.getOrNull()
				?.let { runCatching { JSONObject(it) }.getOrNull() }
			if (navigator !== nav || book !== current) return@launch
			// A page without words, such as a picture, is kept by its place in the chapter.
			val text = words?.let {
				Locator.Text(before = it.optString("before"), highlight = it.optString("highlight"), after = it.optString("after"))
			} ?: Locator.Text()
			val added = here.copy(text = text)
			val sorted = (bookmarks + added).sortedWith(
				compareBy({ it.locations.totalProgression ?: 0.0 }, { it.locations.progression ?: 0.0 }),
			)
			saveBookmarks(sorted)
			setPageBookmark(sorted.indexOf(added))
		}
	}

	private fun saveBookmarks(list: List<Locator>) {
		bookmarks = list
		book?.let { library.saveBookmarks(it.id, list.map { locator -> locator.toJSON().toString() }) }
		updateBookmarksTab()
		if (menu.isVisible && section == Section.BOOKMARKS) showBookmarks()
	}

	private fun removeBookmark(index: Int) {
		if (index !in bookmarks.indices) return
		saveBookmarks(bookmarks.filterIndexed { each, _ -> each != index })
		checkPageBookmark()
	}

	/** Looks for a bookmark on the page showing. Chapters without bookmarks cost nothing. */
	private fun checkPageBookmark(locator: Locator? = currentLocator) {
		pageBookmarkJob?.cancel()
		pageBookmarkJob = null
		val nav = navigator
		val chapter = locator?.href?.removeFragment()
		val candidates = if (nav == null || chapter == null) {
			emptyList()
		} else {
			bookmarks.withIndex().filter { it.value.href.removeFragment().isEquivalent(chapter) }
		}
		val (withWords, withoutWords) = candidates.partition { !it.value.text.highlight.isNullOrBlank() }
		// A page without words is known by its place in the chapter.
		val progression = locator?.locations?.progression
		withoutWords.firstOrNull { each ->
			val at = each.value.locations.progression
			progression != null && at != null && abs(at - progression) < SAME_PLACE
		}?.let { return setPageBookmark(it.index) }
		if (nav == null || withWords.isEmpty()) return setPageBookmark(-1)
		pageBookmarkJob = lifecycleScope.launch {
			val found = runCatching { nav.evaluateJavascript(pageBookmarkScript(withWords.map { it.value.text })) }
				.getOrNull()?.toIntOrNull()
			if (navigator !== nav) return@launch
			setPageBookmark(found?.let { withWords.getOrNull(it)?.index } ?: -1)
		}
	}

	private fun setPageBookmark(index: Int) {
		pageBookmark = index
		bookmarkToggle.isSelected = index >= 0
		bookmarkToggle.contentDescription = getString(if (index >= 0) R.string.bookmark_remove else R.string.bookmark_add)
	}

	/** Turns to a bookmark's words, still under the menu, which closes once the page is ready. */
	private fun goToBookmark(index: Int) {
		val target = bookmarks.getOrNull(index) ?: return
		val nav = navigator ?: return
		// A jump to a bookmark starts a new trail; Back no longer returns to old links.
		linkHistory.clear()
		showEnd(false)
		val here = currentLocator?.href?.removeFragment()
		val sameChapter = here != null && here.isEquivalent(target.href.removeFragment())
		val before = pageChanges
		pendingJump?.cancel()
		nav.go(target, animated = false)
		pendingJump = lifecycleScope.launch {
			// A move to the same page shows no new page.
			withTimeoutOrNull(if (sameChapter) SAME_CHAPTER_JUMP_TIMEOUT_MS else JUMP_TIMEOUT_MS) {
				while (pageChanges == before) delay(MATCH_LOOKUP_MS)
			}
			// Readium goes to where the page was; after a font change the words may be on another.
			if (!target.text.highlight.isNullOrBlank()) {
				val script = revealBookmarkScript(target.text)
				for (attempt in 1..MATCH_LOOKUPS) {
					if (runCatching { nav.evaluateJavascript(script) }.getOrNull()?.toDoubleOrNull() != null) break
					delay(MATCH_LOOKUP_MS)
				}
			}
			closeMenu()
		}
	}

	// --- Search ----------------------------------------------------------------

	/** Finds [text] in the whole book, in the background, and lists where it is. */
	private fun search(text: String) {
		val query = text.trim().replace(WHITESPACE, " ")
		if (query.isEmpty()) return endSearch()
		val opened = publication ?: return
		hideKeyboard()
		clearResult()
		searchJob?.cancel()
		searchQuery = query
		searchResults = emptyList()
		searchAdapter.submit(emptyList())
		searchStatus.setText(R.string.search_searching)
		showContents()
		searchJob = lifecycleScope.launch {
			var failed = false
			val found = withContext(Dispatchers.IO) {
				val results = mutableListOf<Locator>()
				val iterator = runCatching { opened.search(query) }.getOrNull()
				if (iterator == null) {
					failed = true
					return@withContext results
				}
				try {
					while (results.size < MAX_SEARCH_RESULTS) {
						val next = iterator.next()
						if (next.isFailure) {
							failed = true
							break
						}
						val page = next.getOrNull() ?: break
						results += page.locators
					}
				} finally {
					iterator.close()
				}
				results.take(MAX_SEARCH_RESULTS)
			}
			if (publication !== opened) return@launch
			searchResults = found.map { locator -> SearchResult(locator, tocAdapter.entryFor(locator)?.title) }
			// The footer's chapter lookup was borrowed; put it back.
			currentLocator?.let { tocAdapter.entryFor(it) }
			searchAdapter.submit(searchResults)
			searchStatus.text = when {
				found.isEmpty() && failed -> getString(R.string.search_failed)
				found.isEmpty() -> getString(R.string.search_none, query)
				found.size >= MAX_SEARCH_RESULTS -> resources.getQuantityString(R.plurals.search_capped, MAX_SEARCH_RESULTS, MAX_SEARCH_RESULTS)
				else -> resources.getQuantityString(R.plurals.search_count, found.size, found.size)
			}
			showContents()
			searchList.scrollToPosition(0)
		}
	}

	/**
	 * Turns to a result and marks it there; the bar offers the others. Readium can land a page
	 * short of the match, so once it has moved the page is corrected, still under the menu when
	 * the result was chosen from the list, which closes then.
	 */
	private fun showResult(index: Int) {
		val result = searchResults.getOrNull(index) ?: return
		val nav = navigator ?: return
		// A jump to a result starts a new trail; Back no longer returns to old links.
		linkHistory.clear()
		showEnd(false)
		val here = currentLocator?.href?.removeFragment()
		val sameChapter = here != null && here.isEquivalent(result.locator.href.removeFragment())
		searchIndex = index
		val before = pageChanges
		pendingJump?.cancel()
		pendingJump = null
		nav.go(result.locator, animated = false)
		markResult(result)
		updateSearchBar()
		pendingJump = lifecycleScope.launch {
			// A move to the same page shows no new page.
			withTimeoutOrNull(if (sameChapter) SAME_CHAPTER_JUMP_TIMEOUT_MS else JUMP_TIMEOUT_MS) {
				while (pageChanges == before) delay(MATCH_LOOKUP_MS)
			}
			repeat(MATCH_LOOKUPS) {
				val position = runCatching { nav.evaluateJavascript(REVEAL_MATCH_SCRIPT) }.getOrNull()?.toDoubleOrNull()
				if (position != null) {
					placeSearchBar(position)
					closeMenu()
					return@launch
				}
				delay(MATCH_LOOKUP_MS)
			}
			closeMenu()
		}
	}

	private fun markResult(result: SearchResult) {
		val nav = navigator ?: return
		lifecycleScope.launch {
			nav.applyDecorations(listOf(Decoration(SEARCH_MATCH_ID, result.locator, SearchMatch())), SEARCH_GROUP)
		}
	}

	private fun clearResult() {
		searchIndex = -1
		searchBar.isVisible = false
		val nav = navigator ?: return
		lifecycleScope.launch { nav.applyDecorations(emptyList(), SEARCH_GROUP) }
	}

	private fun updateSearchBar() {
		val query = searchQuery ?: return
		searchPosition.setTextIfChanged(getString(R.string.search_position, searchIndex + 1, searchResults.size, query))
		searchPrevious.isEnabled = searchIndex > 0
		searchNext.isEnabled = searchIndex < searchResults.lastIndex
		searchBar.isVisible = true
	}

	/** Looks for the match on the page showing, a few times, as it is drawn a moment after the page. */
	private fun placeSearchBar() {
		val nav = navigator ?: return
		val index = searchIndex
		lifecycleScope.launch {
			repeat(MATCH_LOOKUPS) {
				val position = runCatching { nav.evaluateJavascript(MATCH_POSITION_SCRIPT) }.getOrNull()?.toDoubleOrNull()
				if (searchIndex != index || navigator !== nav) return@launch
				if (position != null) return@launch placeSearchBar(position)
				delay(MATCH_LOOKUP_MS)
			}
		}
	}

	/** Moves the bar to the top of the page when the match is low on it, where the bar would cover it. */
	private fun placeSearchBar(position: Double) {
		val gravity = if (position > LOW_MATCH) Gravity.TOP else Gravity.BOTTOM
		searchBar.updateLayoutParams<FrameLayout.LayoutParams> {
			if (this.gravity != gravity) this.gravity = gravity
		}
	}

	/** Back to the contents list, and to reading without a mark on the page. */
	private fun endSearch() {
		hideKeyboard()
		resetSearch()
		if (menu.isVisible && section == Section.CONTENTS) showContents()
	}

	private fun resetSearch() {
		searchJob?.cancel()
		searchJob = null
		clearResult()
		searchQuery = null
		searchResults = emptyList()
		searchAdapter.submit(emptyList())
		if (searchField.text.isNotEmpty()) searchField.text.clear()
	}

	private fun hideKeyboard() {
		val field = listOf(searchField, librarySearchField).firstOrNull { it.hasFocus() } ?: return
		field.clearFocus()
		getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(field.windowToken, 0)
	}

	private fun changeFontSize(delta: Double) = setFontSize(style.fontSize + delta)

	private fun setFontSize(value: Double) {
		// Round to one decimal so repeated steps don't drift.
		val size = ((value * 10).roundToInt() / 10.0)
			.coerceIn(ReaderPreferences.MIN_FONT_SIZE, ReaderPreferences.MAX_FONT_SIZE)
		if (size == style.fontSize) return
		style.fontSize = size
		restyle()
		updateFontSizeLabel()
	}

	/** Applies changed text settings, staying on the words that began the page. */
	private fun restyle() {
		val nav = navigator ?: return
		lifecycleScope.launch {
			restyling.withLock {
				val kept = runCatching { nav.evaluateJavascript(KEEP_PLACE_SCRIPT) }.getOrNull() == "true"
				nav.submitPreferences(epubPreferences())
				if (kept) runCatching { nav.evaluateJavascript(RESTORE_PLACE_SCRIPT) }
			}
		}
	}

	/** The size shows by the font size icon, like the line spacing and margins by theirs. */
	private fun updateFontSizeLabel() {
		val size = "${(style.fontSize * 100).roundToInt()}%"
		fontSizeValue.setTextIfChanged(size)
		ViewCompat.setStateDescription(fontSizeValue, size)
	}

	/** One step from the book's own line height starts from about Readium's default. */
	private fun changeLineHeight(delta: Double) =
		setLineHeight((style.lineHeight ?: ReaderPreferences.BOOK_LINE_HEIGHT) + delta)

	/** Sets the line height, or null for the book's own. */
	private fun setLineHeight(value: Double?) {
		val height = value?.let {
			((it * 10).roundToInt() / 10.0).coerceIn(ReaderPreferences.MIN_LINE_HEIGHT, ReaderPreferences.MAX_LINE_HEIGHT)
		}
		if (height == style.lineHeight) return
		style.lineHeight = height
		restyle()
		updateLayoutControls()
	}

	private fun changePageMargins(delta: Double) = setPageMargins(style.pageMargins + delta)

	private fun setPageMargins(value: Double) {
		val margins = ((value * 10).roundToInt() / 10.0)
			.coerceIn(ReaderPreferences.MIN_PAGE_MARGINS, ReaderPreferences.MAX_PAGE_MARGINS)
		if (margins == style.pageMargins) return
		style.pageMargins = margins
		restyle()
		updateLayoutControls()
	}

	/** Sets the text alignment, or null to leave it to the book. */
	private fun setAlignment(value: Alignment?) {
		if (value == style.alignment) return
		style.alignment = value
		restyle()
		updateLayoutControls()
	}

	/**
	 * Moves the open book to This book (its own style) or back to All books. The first time on This
	 * book, it starts as a copy of the All books style; back on All books, the copy is kept, so This
	 * book again brings it back.
	 */
	private fun setOwnStyle(own: Boolean) {
		val selected = book ?: return
		if (selected.ownStyle == own) return
		val kept = selected.style ?: if (own) prefs.readingStyle() else null
		library.saveStyle(selected.id, own, kept)
		updateStyleControls()
		val family = currentFontFamily()
		if (family != null && family !in declaredFamilies) reloadNavigator() else restyle()
	}

	/** Every Aa control, for the style now in use. */
	private fun updateStyleControls() {
		updateOwnStyleSwitch()
		updateFontSizeLabel()
		updateLayoutControls()
		updateFontPicker()
	}

	/** Hidden until there is a second book to differ from; then the selected side is the style in use. */
	private fun updateOwnStyleSwitch() {
		val selected = book
		ownStyleRow.isVisible = selected != null && library.all().size > 1
		val own = selected?.ownStyle == true
		ownStyleAll.isSelected = !own
		ownStyleBook.isSelected = own
	}

	/** The line spacing and margins show their values; tapping one goes back to the default. */
	private fun updateLayoutControls() {
		val lineHeight = style.lineHeight?.toString() ?: getString(R.string.style_book)
		lineHeightValue.setTextIfChanged(lineHeight)
		ViewCompat.setStateDescription(lineHeightValue, lineHeight)
		val margins = "${(style.pageMargins * 100).roundToInt()}%"
		pageMarginsValue.setTextIfChanged(margins)
		ViewCompat.setStateDescription(pageMarginsValue, margins)
		alignmentButtons.forEach { (value, view) -> view.isSelected = value == style.alignment }
	}

	/** Shows the fonts known so far right away, then again if listing the folder finds changes. */
	private fun refreshFonts() {
		updateFontPicker()
		lifecycleScope.launch {
			val before = epubPreferences().fontFamily
			fonts.scan()
			updateFontPicker()
			// A chosen font removed from the folder falls back to the book's fonts.
			if (epubPreferences().fontFamily != before) navigator?.submitPreferences(epubPreferences())
		}
	}

	/** The family in use: null for the book's own fonts, or when the chosen one is gone. */
	private fun currentFontFamily(): String? = style.fontFamily?.takeIf { fonts.family(it) != null }

	private fun fontOptions(): List<String?> = listOf(null) + fonts.families.map { it.family }

	private fun updateFontPicker() {
		val families = fonts.families
		val access = fonts.hasAccess()
		fontName.setTextIfChanged(
			when {
				families.isNotEmpty() -> currentFontFamily() ?: getString(R.string.book_font)
				access -> getString(R.string.fonts_empty)
				else -> getString(R.string.fonts_allow)
			},
		)
		centerFontIcon()
		// Nothing to step through without fonts: the middle button takes the whole row.
		val arrows = if (families.isNotEmpty()) View.VISIBLE else View.GONE
		if (fontPrevious.visibility != arrows) fontPrevious.visibility = arrows
		if (fontNext.visibility != arrows) fontNext.visibility = arrows
	}

	/** Keeps the font icon beside the name, centred together, rather than at the button's edge. */
	private fun centerFontIcon() {
		val icon = fontName.compoundDrawablesRelative[0] ?: return
		val content = icon.intrinsicWidth + fontName.compoundDrawablePadding +
			fontName.paint.measureText(fontName.text.toString()).roundToInt()
		val side = ((fontName.width - content) / 2).coerceAtLeast((12 * resources.displayMetrics.density).roundToInt())
		if (fontName.paddingStart != side || fontName.paddingEnd != side) {
			fontName.setPaddingRelative(side, fontName.paddingTop, side, fontName.paddingBottom)
		}
	}

	private fun cycleFont(step: Int) {
		val options = fontOptions()
		val index = options.indexOf(currentFontFamily())
		setFontFamily(options[(index + step).mod(options.size)])
	}

	private fun chooseFont() {
		val options = fontOptions()
		val labels = options.map { it ?: getString(R.string.book_font) }.toTypedArray()
		AlertDialog.Builder(this)
			.setTitle(R.string.font)
			.setSingleChoiceItems(labels, options.indexOf(currentFontFamily())) { dialog, which ->
				dialog.dismiss()
				setFontFamily(options[which])
			}
			.setNeutralButton(R.string.fonts_change) { _, _ -> chooseFontsFolder() }
			.show()
	}

	/** Opens the folder picker, at the current fonts folder when there is one. */
	private fun chooseFontsFolder() {
		try {
			pickFontsFolder.launch(fonts.folder ?: fonts.initialFolder)
		} catch (error: ActivityNotFoundException) {
			toast(R.string.open_failed)
		}
	}

	private fun setFontFamily(family: String?) {
		style.fontFamily = family
		updateFontPicker()
		if (family != null && family !in declaredFamilies) reloadNavigator() else restyle()
	}

	private fun cycleZone(index: Int) {
		val zones = prefs.zones.toMutableList()
		zones[index] = ZoneAction.entries[(zones[index].ordinal + 1) % ZoneAction.entries.size]
		prefs.zones = zones
		updateZoneButtons()
	}

	private fun chooseTheme(mode: ThemeMode) {
		if (prefs.theme == mode) return
		prefs.theme = mode
		updateThemeButtons()
		// Screens whose colours change are rebuilt, through onConfigurationChanged.
		app.applyTheme()
	}

	private fun updateThemeButtons() {
		themeButtons.forEach { (mode, view) -> view.isSelected = mode == prefs.theme }
	}

	private fun isNightMode() =
		resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

	private fun updateZoneButtons() {
		prefs.zones.forEachIndexed { index, action ->
			zoneButtons.getOrNull(index)?.setText(
				when (action) {
					ZoneAction.PREV -> R.string.zone_prev
					ZoneAction.MENU -> R.string.zone_menu
					ZoneAction.NEXT -> R.string.zone_next
				},
			)
		}
	}

	// --- Helpers ---------------------------------------------------------------

	/**
	 * Opens a web or mail link in another app. Links come from books, so anything else (other
	 * apps' own schemes, the book's internal addresses, absurdly long URLs) is ignored.
	 */
	private fun openExternal(uri: Uri) {
		if (uri.scheme?.lowercase() !in EXTERNAL_SCHEMES || isInBook(uri)) return
		if (uri.toString().length > MAX_LINK_LENGTH) return
		try {
			startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
		} catch (error: ActivityNotFoundException) {
			toast(R.string.open_failed)
		} catch (error: RuntimeException) {
			Log.w(TAG, "Cannot open link: ${error.javaClass.simpleName}")
			toast(R.string.open_failed)
		}
	}

	private fun toast(message: Int) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

	private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

	private fun heading(text: Int) = TextView(this, null, 0, R.style.Squidread_Heading).apply { setText(text) }

	private fun label(text: Int) = label(getString(text))

	private fun label(text: String) = TextView(this).apply {
		this.text = text
		setTextColor(ContextCompat.getColor(context, R.color.ink))
		textSize = 15f
		gravity = android.view.Gravity.CENTER
		setPadding(0, dp(12), 0, dp(8))
	}

	private fun button(text: String, onClick: () -> Unit) =
		TextView(this, null, 0, R.style.Squidread_Button).apply {
			this.text = text
			setOnClickListener { onClick() }
		}

	private companion object {
		const val TAG = "Squidread"
		const val NAVIGATOR_TAG = "navigator"
		const val MENU_SECTION = "menuSection"
		const val LICENSES_ASSET = "licenses.txt"
		const val LOADING_TIMEOUT_MS = 10_000L
		const val COVER_WAIT_MS = 150L
		const val LIBRARY_WAIT_MS = 300L
		const val COVER_PRELOAD_DELAY_MS = 2_000L
		const val JUMP_TIMEOUT_MS = 3_000L
		const val SAME_CHAPTER_JUMP_TIMEOUT_MS = 500L
		/** Enough for any real search; a word as common as "the" stops here. */
		const val MAX_SEARCH_RESULTS = 500
		const val SEARCH_GROUP = "search"
		const val SEARCH_MATCH_ID = "match"
		/** A match lower than this share of the page would be under the search bar. */
		const val LOW_MATCH = 0.8
		const val MATCH_LOOKUPS = 10
		const val MATCH_LOOKUP_MS = 100L
		/** How close two places in a chapter are to be the same page. */
		const val SAME_PLACE = 1e-6
		/** Where a section's first heading is looked for: its opening bytes. */
		const val SECTION_HEADING_BYTES = 16_384L
		const val KEY_REPEAT_MS = 250L
		const val BAR_CONTROL_TIMEOUT_MS = 100L
		const val RENDERER_RETRY_MS = 10_000L
		const val LINK_TAP_WINDOW_MS = 1_500L
		const val MAX_PENDING_TAPS = 2
		const val MAX_LINK_HISTORY = 20
		const val MAX_LINK_LENGTH = 4096
		const val MAX_NOTE_LENGTH = 16 * 1024
		const val MAX_LOADED_READERS = 3
		const val LIBRARY_COLUMN_DP = 140
		const val LIBRARY_TITLE_DP = 48
		const val DESCRIPTION_LINES = 6
		val EXTERNAL_SCHEMES = setOf("http", "https", "mailto")
		val WHITESPACE = Regex("\\s+")
		val EPUB_MIME_TYPES = arrayOf("application/epub+zip", "application/octet-stream", "application/zip")

		/** Boox devices are made by Onyx; their library sets the default reader its own way. */
		val isBoox = Build.MANUFACTURER.equals("ONYX", ignoreCase = true) || Build.BRAND.equals("BOOX", ignoreCase = true)
	}
}
