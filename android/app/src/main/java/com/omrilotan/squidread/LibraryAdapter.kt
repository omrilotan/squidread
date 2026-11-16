package com.omrilotan.squidread

import android.annotation.SuppressLint
import android.graphics.Typeface
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible
import androidx.recyclerview.widget.RecyclerView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.text.Collator
import java.text.Normalizer
import java.util.Locale

/**
 * The books in the chosen [sort] order, then the "Add EPUB" tile. While there are no books, a
 * tile suggesting free books comes before it, and [emptyHint] follows across the whole row.
 * With a [query], only the books whose title or author has every word of it, or a note that none do.
 */
class LibraryAdapter(
	private val library: Library,
	private val covers: CoverCache,
	private val scope: CoroutineScope,
	private val onAdd: () -> Unit,
	private val onOpen: (Book) -> Unit,
	private val onDelete: (Book) -> Unit,
	/** Opens one of the suggestion tile's links, given as a string resource. */
	private val onLink: (Int) -> Unit,
	private val emptyHint: CharSequence,
) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
	private var books: List<Book> = emptyList()
	private var currentId: String? = null
	private var filtering = false

	var sort = LibrarySort.READ
		private set

	/** Whether [sort] runs against its own direction. */
	var reversed = false
		private set

	/** Orders the books; call [refresh] to show them. */
	fun setOrder(sort: LibrarySort, reversed: Boolean) {
		this.sort = sort
		this.reversed = reversed
	}

	/** Words to find in the title or author, ignoring case and accents. */
	var query = ""
		set(value) {
			field = value
			refresh(currentId)
		}

	// The order follows the last opened book and the open book's title is marked, so most tiles
	// can move or change. With item animations off, one full rebind is a single redraw, which is
	// what e-ink wants; working out the smallest change would cost more than it saves.
	@SuppressLint("NotifyDataSetChanged")
	fun refresh(current: String?) {
		val all = ordered()
		val words = fold(query).split(' ').filter { it.isNotEmpty() }
		filtering = words.isNotEmpty() && all.isNotEmpty()
		books = if (filtering) {
			all.filter { book ->
				val text = fold("${book.title} ${book.author.orEmpty()}")
				words.all { it in text }
			}
		} else {
			all
		}
		currentId = current
		notifyDataSetChanged()
	}

	/**
	 * Decodes the covers of the first [count] books ahead of time, so the library draws with its
	 * covers in place rather than filling them in one refresh at a time.
	 */
	suspend fun preload(count: Int) = coroutineScope {
		ordered().take(count).map { book -> async { covers.load(book.id, library.coverFile(book.id)) } }.awaitAll()
		Unit
	}

	/** Every book, in the chosen order. */
	fun ordered(): List<Book> {
		val collator = Collator.getInstance().apply { strength = Collator.PRIMARY }
		val byName = compareBy<String, String>(collator) { it }
		val sorted = when (sort) {
			// The library keeps its books by when they were last opened, latest first.
			LibrarySort.READ -> library.all()
			LibrarySort.ADDED -> library.all().sortedByDescending { it.addedAt }
			LibrarySort.TITLE -> library.all().sortedWith(compareBy(byName) { sortableTitle(it.title) })
			// Books without an author go last, whichever way the rest run.
			LibrarySort.AUTHOR -> library.all().sortedWith(
				compareBy<Book> { it.author.isNullOrBlank() }
					.thenBy(byName) { surname(it.author.orEmpty()) }
					.thenBy(byName) { it.author.orEmpty() }
					.thenBy(byName) { sortableTitle(it.title) },
			)
		}
		if (!reversed) return sorted
		if (sort != LibrarySort.AUTHOR) return sorted.asReversed()
		val (unnamed, named) = sorted.partition { it.author.isNullOrBlank() }
		return named.asReversed() + unnamed
	}

	override fun getItemCount() = when {
		filtering -> books.size.coerceAtLeast(1)
		books.isEmpty() -> 3
		else -> books.size + 1
	}

	override fun getItemViewType(position: Int) = when {
		filtering -> if (books.isEmpty()) TYPE_HINT else TYPE_BOOK
		books.isNotEmpty() -> if (position < books.size) TYPE_BOOK else TYPE_ADD
		position == 0 -> TYPE_SUGGESTION
		position == 1 -> TYPE_ADD
		else -> TYPE_HINT
	}

	/** Whether the item at [position] takes a whole row of the grid. */
	fun isFullRow(position: Int) = getItemViewType(position) == TYPE_HINT

	override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
		val inflater = LayoutInflater.from(parent.context)
		if (viewType == TYPE_HINT) {
			return HintHolder(inflater.inflate(R.layout.item_library_hint, parent, false) as TextView)
		}
		if (viewType == TYPE_SUGGESTION) {
			val view = inflater.inflate(R.layout.item_library_suggestion, parent, false)
			view.findViewById<View>(R.id.suggest_example).setOnClickListener { onLink(R.string.gutenberg_example_url) }
			view.findViewById<View>(R.id.suggest_more).setOnClickListener { onLink(R.string.gutenberg_url) }
			return object : RecyclerView.ViewHolder(view) {}
		}
		val view = inflater.inflate(R.layout.item_library, parent, false)
		return if (viewType == TYPE_ADD) AddHolder(view) else BookHolder(view)
	}

	override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
		when (holder) {
			is HintHolder -> holder.hint.text = if (filtering) {
				holder.hint.context.getString(R.string.library_search_none, query.trim())
			} else {
				emptyHint
			}
			is AddHolder -> holder.bind()
			is BookHolder -> holder.bind(books[position])
		}
	}

	private class HintHolder(val hint: TextView) : RecyclerView.ViewHolder(hint)

	private inner class AddHolder(view: View) : RecyclerView.ViewHolder(view) {
		fun bind() {
			// The label stays at the bottom when a taller tile beside it stretches the row.
			itemView.findViewById<LinearLayout>(R.id.book).gravity = Gravity.BOTTOM
			itemView.findViewById<TextView>(R.id.title).setText(R.string.add_epub)
			itemView.findViewById<View>(R.id.delete).isVisible = false
			itemView.findViewById<CoverView>(R.id.cover).setImageDrawable(null)
			itemView.findViewById<View>(R.id.book).setOnClickListener { onAdd() }
		}
	}

	private inner class BookHolder(view: View) : RecyclerView.ViewHolder(view) {
		private val cover = view.findViewById<CoverView>(R.id.cover)
		private val title = view.findViewById<TextView>(R.id.title)
		private val frame = view.findViewById<View>(R.id.book)
		private val delete = view.findViewById<View>(R.id.delete)
		private var coverJob: Job? = null

		fun bind(book: Book) {
			title.text = book.title
			// The open book is marked with a heavier title rather than a grey tint.
			title.setTypeface(null, if (book.id == currentId) Typeface.BOLD else Typeface.NORMAL)
			frame.setOnClickListener { onOpen(book) }
			delete.isVisible = true
			delete.setOnClickListener { onDelete(book) }

			// A recycled tile stops decoding the cover of the book it showed before.
			coverJob?.cancel()
			val cached = covers.cached(book.id)
			cover.setImageBitmap(cached)
			if (cached == null) {
				coverJob = scope.launch {
					covers.load(book.id, library.coverFile(book.id))?.let(cover::setImageBitmap)
				}
			}
		}
	}

	private companion object {
		val MARKS = Regex("\\p{Mn}+")
		val SPACES = Regex("\\s+")

		val ARTICLES = Regex("^(the|a|an)\\s+", RegexOption.IGNORE_CASE)

		/** The title without a leading "The", "A" or "An", which titles sort without. */
		fun sortableTitle(title: String) = title.trim().replace(ARTICLES, "")

		/**
		 * The first author's last name, the last word of the name. Books seldom say how a name
		 * sorts, and the library keeps the names only as shown.
		 */
		fun surname(authors: String) = authors.substringBefore(',').trim().substringAfterLast(' ')

		/** Lower case, without accents or vowel points, on one line. */
		fun fold(text: String) = Normalizer.normalize(text, Normalizer.Form.NFD)
			.replace(MARKS, "")
			.replace(SPACES, " ")
			.lowercase(Locale.ROOT)

		const val TYPE_ADD = 0
		const val TYPE_BOOK = 1
		const val TYPE_HINT = 2
		const val TYPE_SUGGESTION = 3
	}
}
