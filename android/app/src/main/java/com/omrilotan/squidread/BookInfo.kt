package com.omrilotan.squidread

import android.content.Context
import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.core.text.HtmlCompat
import org.readium.r2.shared.publication.Contributor
import org.readium.r2.shared.publication.Layout
import org.readium.r2.shared.publication.Locator
import org.readium.r2.shared.publication.Publication
import org.readium.r2.shared.publication.ReadingProgression
import java.io.File
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.roundToInt
import kotlin.time.ExperimentalTime

class InfoRow(val label: Int, val value: String)

class InfoGroup(val title: Int, val rows: List<InfoRow>)

/** What the info panel shows about the open book. Rows without a value are left out. */
class BookInfo(
	val title: String,
	val byline: String?,
	/** Plain text; books often give it as HTML. */
	val description: String?,
	val groups: List<InfoGroup>,
) {
	companion object {
		/** Runs off the main thread: it reads the file's size and package document. */
		fun build(
			context: Context,
			book: Book,
			publication: Publication,
			file: File,
			locator: Locator?,
			chapter: TocEntry?,
			chapterCount: Int,
			bookmarkCount: Int,
		): BookInfo {
			val metadata = publication.metadata
			fun names(list: List<Contributor>) = list.mapNotNull { Library.cleanTitle(it.name) }.distinct().joinToString(", ")
			fun MutableList<InfoRow>.add(label: Int, value: String?) {
				value?.trim()?.takeIf { it.isNotEmpty() }?.let { add(InfoRow(label, it)) }
			}

			val authors = book.author?.takeIf { it.isNotBlank() } ?: names(metadata.authors)
			val bookRows = mutableListOf<InfoRow>().apply {
				add(R.string.info_author, authors)
				add(R.string.info_translator, names(metadata.translators))
				add(R.string.info_editor, names(metadata.editors))
				add(R.string.info_illustrator, names(metadata.illustrators + metadata.artists))
				add(R.string.info_narrator, names(metadata.narrators))
				add(R.string.info_contributor, names(metadata.contributors))
				add(R.string.info_publisher, names(metadata.publishers))
				add(R.string.info_published, publishedDate(metadata))
				add(R.string.info_language, metadata.languages.map(::languageName).distinct().joinToString(", "))
				add(
					R.string.info_series,
					metadata.belongsToSeries.mapNotNull { series ->
						val name = Library.cleanTitle(series.name) ?: return@mapNotNull null
						series.position?.let { context.getString(R.string.info_series_number, name, number(it)) } ?: name
					}.joinToString("; "),
				)
				add(R.string.info_subjects, metadata.subjects.mapNotNull { Library.cleanTitle(it.name) }.distinct().joinToString("; "))
				add(R.string.info_identifier, metadata.identifier)
				add(R.string.info_rights, (metadata.otherMetadata[DC_RIGHTS] as? String))
				add(R.string.info_updated, modifiedDate(context, metadata))
			}

			val readingRows = mutableListOf<InfoRow>().apply {
				add(R.string.info_progress, locator?.locations?.totalProgression?.let { "${(it * 100).roundToInt()}%" })
				add(
					R.string.info_chapter,
					chapter?.let {
						if (chapterCount > 0) context.getString(R.string.info_chapter_of, it.title, it.number, chapterCount) else it.title
					},
				)
				if (bookmarkCount > 0) add(R.string.info_bookmarks, bookmarkCount.toString())
				add(R.string.info_added, dateTime(context, book.addedAt))
				add(R.string.info_last_opened, dateTime(context, book.lastOpened))
			}

			val layout = context.getString(if (metadata.layout == Layout.FIXED) R.string.info_fixed_layout else R.string.info_reflowable)
			val format = Library.epubVersion(file)?.let { "EPUB $it, $layout" } ?: "EPUB, $layout"
			val fileRows = mutableListOf<InfoRow>().apply {
				add(R.string.info_file_name, book.fileName)
				add(R.string.info_size, file.length().takeIf { it > 0 }?.let { Formatter.formatShortFileSize(context, it) })
				add(R.string.info_format, format)
				add(
					R.string.info_direction,
					when (metadata.readingProgression) {
						ReadingProgression.RTL -> context.getString(R.string.info_rtl)
						ReadingProgression.LTR -> context.getString(R.string.info_ltr)
						else -> null
					},
				)
				add(R.string.info_sha256, book.sha256?.chunked(16)?.joinToString(" "))
			}

			val description = metadata.description
				?.let { HtmlCompat.fromHtml(it, HtmlCompat.FROM_HTML_MODE_COMPACT).toString() }
				?.replace(BLANK_LINES, "\n\n")
				?.trim()
				?.takeIf { it.isNotEmpty() }

			return BookInfo(
				title = book.title,
				byline = authors.takeIf { it.isNotBlank() },
				description = description,
				groups = listOf(
					InfoGroup(R.string.info_book, bookRows),
					InfoGroup(R.string.info_reading, readingRows),
					InfoGroup(R.string.info_file, fileRows),
				).filter { it.rows.isNotEmpty() },
			)
		}

		private const val DC_RIGHTS = "http://purl.org/dc/elements/1.1/rights"
		private val BLANK_LINES = Regex("\\n\\s*\\n+")

		private fun languageName(tag: String): String {
			val locale = Locale.forLanguageTag(tag)
			return locale.getDisplayName(Locale.getDefault()).takeIf { it.isNotBlank() && locale.language.isNotEmpty() } ?: tag
		}

		/** 2 rather than 2.0. */
		private fun number(value: Double) = if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()

		/**
		 * The publication date. Books often give only a year, which Readium reads as the first
		 * of January; that shows as the year alone.
		 */
		@OptIn(ExperimentalTime::class)
		private fun publishedDate(metadata: org.readium.r2.shared.publication.Metadata): String? {
			val millis = metadata.published?.toEpochMilliseconds() ?: return null
			val calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = millis }
			val firstOfYear = calendar.get(Calendar.DAY_OF_YEAR) == 1 && calendar.get(Calendar.HOUR_OF_DAY) == 0
			return if (firstOfYear) calendar.get(Calendar.YEAR).toString() else formatDate(millis)
		}

		@OptIn(ExperimentalTime::class)
		private fun modifiedDate(context: Context, metadata: org.readium.r2.shared.publication.Metadata): String? =
			metadata.modified?.toEpochMilliseconds()?.let { DateUtils.formatDateTime(context, it, DATE_FLAGS) }

		private fun formatDate(millis: Long) =
			java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(millis)

		private fun dateTime(context: Context, millis: Long): String? {
			if (millis <= 0) return null
			return DateUtils.formatDateTime(context, millis, DATE_FLAGS or DateUtils.FORMAT_SHOW_TIME)
		}

		private const val DATE_FLAGS = DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_YEAR or DateUtils.FORMAT_ABBREV_MONTH
	}
}
