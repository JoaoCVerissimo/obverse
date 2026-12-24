package app.obverse

import android.content.Context
import androidx.core.content.edit
import java.net.URI

/** The computer that runs Obverse, as the code in its Settings describes it. */
data class Computer(val link: String) {
    private val origin = originOf(URI(link))

    /** Whether a page is Obverse's own. Everything else opens in the phone's browser. */
    fun owns(url: String): Boolean = runCatching { originOf(URI(url)) == origin }.getOrDefault(false)

    fun save(context: Context) = settings(context).edit { putString(LINK, link) }

    companion object {
        private const val LINK = "link"
        private val TOKEN = Regex("token=[\\w-]{20,}")
        private val HOME_ADDRESS = Regex("(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))(\\.\\d{1,3}){2}")

        private fun settings(context: Context) = context.getSharedPreferences("computer", Context.MODE_PRIVATE)

        fun saved(context: Context): Computer? = settings(context).getString(LINK, null)?.let(::fromCode)

        /**
         * Null for a code that is not Obverse's. Only addresses inside a home network
         * count, because the connection has no encryption and the link is the key.
         */
        fun fromCode(text: String): Computer? {
            val uri = runCatching { URI(text) }.getOrNull() ?: return null
            val fits = uri.scheme == "http" && uri.userInfo == null && uri.path == "/pair" &&
                HOME_ADDRESS.matches(uri.host.orEmpty()) && TOKEN.matches(uri.query.orEmpty())
            return if (fits) Computer(text) else null
        }

        private fun originOf(uri: URI) = Triple(uri.scheme, uri.host, uri.port)
    }
}
