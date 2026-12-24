package app.obverse

import android.Manifest.permission.CAMERA
import android.app.Activity.RESULT_CANCELED
import android.app.Activity.RESULT_OK
import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Looper
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
import android.webkit.Refused
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient.FileChooserParams
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.TextView
import androidx.core.net.toUri
import androidx.core.view.isVisible
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric.buildActivity
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment.getApplication
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/** The app around the page. What the page itself does is tested with the server. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [29, 36])
class MainActivityTest {
    private val home = "http://192.168.1.20:4748"
    private val link = "$home/pair?token=Jq3v-0xT_kWm8ZsYb1cRu5NfPa7LhGdE"
    private val app: Application = getApplication()

    private fun open() = buildActivity(MainActivity::class.java).setup().get()
    private val MainActivity.page get() = findViewById<ViewGroup>(R.id.root).getChildAt(0) as WebView
    private val MainActivity.heading get() = findViewById<TextView>(R.id.title).text.toString()
    private val MainActivity.notice get() = findViewById<View>(R.id.notice).isVisible
    private fun MainActivity.sees(id: Int) = findViewById<View>(id).isVisible
    private fun after(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))
    private fun MainActivity.loads(path: String = "/") {
        page.webViewClient.onPageStarted(page, home + path, null)
        page.webViewClient.onPageCommitVisible(page, home + path)
    }

    private fun request(url: String, main: Boolean = true) = object : WebResourceRequest {
        override fun getUrl(): Uri = url.toUri()
        override fun isForMainFrame() = main
        override fun isRedirect() = false
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    @Before
    fun connected() = Computer(link).save(app)

    @Test
    fun `asks for the code the first time, and remembers it`() {
        app.getSharedPreferences("computer", 0).edit().clear().commit()
        shadowOf(app).grantPermissions(CAMERA)
        val activity = open()
        assertEquals("Connect to your computer", activity.heading)
        assertNull(shadowOf(activity.page).lastLoadedUrl)

        activity.findViewById<View>(R.id.scan).performClick()
        val asked = shadowOf(activity).nextStartedActivityForResult
        assertEquals(ScanActivity::class.java.name, asked.intent.component?.className)
        shadowOf(activity).receiveResult(asked.intent, RESULT_OK, Intent().putExtra(ScanActivity.CODE, link))
        assertEquals(link, shadowOf(activity.page).lastLoadedUrl)
        assertEquals(link, shadowOf(open().page).lastLoadedUrl)
    }

    @Test
    fun `shows the page once it is there`() {
        val activity = open()
        assertTrue(activity.notice)
        activity.loads()
        assertFalse(activity.notice)
        after(60)
        assertFalse(activity.notice)
    }

    @Test
    fun `says so when the computer does not answer`() {
        val activity = open()
        after(11)
        assertEquals("Your computer does not answer", activity.heading)
        activity.findViewById<View>(R.id.again).performClick()
        assertEquals("Connecting to your computer…", activity.heading)
        activity.page.webViewClient.onReceivedError(activity.page, request(link), Refused())
        // The browser engine shows an error page of its own, which stays behind the notice.
        activity.loads()
        assertEquals("Your computer does not answer", activity.heading)
        assertTrue(activity.notice)
    }

    @Test
    fun `asks for a new code after it was turned off on the computer`() {
        val activity = open()
        activity.loads()
        val refused = { status: Int -> WebResourceResponse("text/plain", "utf-8", status, "No", emptyMap(), null) }
        activity.page.webViewClient.onReceivedHttpError(activity.page, request("$home/api/coins", main = false), refused(401))
        assertEquals("Connecting to your computer…", activity.heading)
        activity.page.webViewClient.onReceivedHttpError(activity.page, request(link), refused(403))
        activity.loads()
        assertEquals("This phone is not connected any more", activity.heading)
        assertTrue(activity.notice && activity.sees(R.id.scan))
        assertFalse(activity.sees(R.id.again))
    }

    @Test
    fun `gives the page a photo from the camera, or always an answer`() {
        shadowOf(app).grantPermissions(CAMERA)
        val activity = open()
        activity.loads()
        val answers = mutableListOf<List<Uri>?>()
        val ask = {
            activity.page.webChromeClient!!.onShowFileChooser(activity.page, { answers += it?.toList() }, object : FileChooserParams() {
                override fun getMode() = MODE_OPEN
                override fun getAcceptTypes() = arrayOf("image/*")
                override fun isCaptureEnabled() = true
                override fun getTitle() = null
                override fun getFilenameHint() = null
                override fun createIntent() = Intent()
            })
            shadowOf(activity).nextStartedActivityForResult.intent
        }

        val camera = ask()
        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, camera.action)
        val photo = camera.getParcelableExtra<Uri>(MediaStore.EXTRA_OUTPUT)
        assertEquals("app.obverse.photos", photo?.authority)
        shadowOf(activity).receiveResult(camera, RESULT_OK, null)
        assertEquals(listOf(listOf(photo)), answers)

        shadowOf(activity).receiveResult(ask(), RESULT_CANCELED, null)
        assertEquals(listOf(listOf(photo), null), answers)
    }

    @Test
    fun `opens other sites in the browser`() {
        val activity = open()
        val client = activity.page.webViewClient
        assertFalse(client.shouldOverrideUrlLoading(activity.page, request("$home/coins/1")))
        assertNull(shadowOf(activity).nextStartedActivity)
        assertTrue(client.shouldOverrideUrlLoading(activity.page, request("https://www.cgb.fr/coin")))
        assertEquals("https://www.cgb.fr/coin", shadowOf(activity).nextStartedActivity.dataString)
        assertTrue(client.shouldOverrideUrlLoading(activity.page, request("intent://anything")))
        assertNull(shadowOf(activity).nextStartedActivity)
    }

    @Test
    fun `keeps the screen on during an examination`() {
        val activity = open()
        val awake = { activity.window.attributes.flags and FLAG_KEEP_SCREEN_ON != 0 }
        activity.page.webViewClient.doUpdateVisitedHistory(activity.page, "$home/examine/1", false)
        assertTrue(awake())
        activity.page.webViewClient.doUpdateVisitedHistory(activity.page, "$home/coins/1", false)
        assertFalse(awake())
    }

    @Test
    fun `starts over when Android stops the page, but not without end when it crashes`() {
        val activity = open()
        activity.loads()
        fun gone(crashed: Boolean) = object : RenderProcessGoneDetail() {
            override fun didCrash() = crashed
            override fun rendererPriorityAtExit() = 0
        }
        val first = activity.page
        assertTrue(first.webViewClient.onRenderProcessGone(first, gone(crashed = false)))
        assertNotSame(first, activity.page)
        assertEquals(link, shadowOf(activity.page).lastLoadedUrl)

        val second = activity.page
        assertTrue(second.webViewClient.onRenderProcessGone(second, gone(crashed = true)))
        assertEquals("The page stopped", activity.heading)
        assertNull(shadowOf(activity.page).lastLoadedUrl)
        activity.findViewById<View>(R.id.again).performClick()
        assertNotNull(shadowOf(activity.page).lastLoadedUrl)
    }
}
