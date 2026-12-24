package app.obverse

import android.Manifest.permission.CAMERA
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import java.io.File

/**
 * Shows the pages that the computer serves, and hands them photos from this phone.
 * The examining, the prices and the collection all stay on the computer.
 */
class MainActivity : ComponentActivity() {
    private lateinit var page: WebView
    private lateinit var notice: View
    private var computer: Computer? = null

    /** Where the page waits for a photo. It must always get an answer, or it never asks again. */
    private var waiting: ValueCallback<Array<Uri>>? = null
    private var photo: Uri? = null
    private var onceAllowed: (() -> Unit)? = null

    private val askForCamera = registerForActivityResult(RequestPermission()) { allowed ->
        if (allowed) onceAllowed?.invoke()
        else {
            say(R.string.camera_refused)
            answer(null)
        }
    }
    private val takePhoto = registerForActivityResult(TakePicture()) { taken -> answer(photo.takeIf { taken }) }
    private val choosePhoto = registerForActivityResult(PickVisualMedia()) { chosen -> answer(chosen) }
    private val scan = registerForActivityResult(StartActivityForResult()) { result ->
        result.data?.getStringExtra(ScanActivity.CODE)?.let(Computer::fromCode)?.let {
            it.save(this)
            computer = it
            connect()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContentView(R.layout.main)
        page = findViewById(R.id.page)
        notice = findViewById(R.id.notice)
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.root)) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        findViewById<View>(R.id.again).setOnClickListener { connect() }
        findViewById<View>(R.id.scan).setOnClickListener { withCamera { scan.launch(Intent(this, ScanActivity::class.java)) } }
        onBackPressedDispatcher.addCallback(this) { if (page.canGoBack() && !notice.isVisible) page.goBack() else moveTaskToBack(true) }
        preparePage()

        // Photos already sent. The computer keeps its own copy.
        if (savedInstanceState == null) photoFolder().listFiles()?.forEach(File::delete)
        computer = Computer.saved(this)
        if (computer == null) show(R.string.welcome_title, R.string.welcome_text) else connect()
    }

    override fun onStart() {
        super.onStart()
        // Coming back after starting the computer should not need another tap.
        if (canRetry) connect()
    }

    override fun onDestroy() {
        super.onDestroy()
        page.destroy()
    }

    // ------------------------------------------------------------ notices

    private var connecting = false
    private var canRetry = false
    private val giveUp = Runnable { unreachable() }

    /** Opens the link from the code every time, which also renews the page's access. */
    private fun connect() {
        val link = computer?.link ?: return
        show(R.string.connecting_title)
        connecting = true
        // Away from home nothing answers at all, and the browser engine would wait for minutes.
        page.postDelayed(giveUp, 10_000)
        page.loadUrl(link)
    }

    private fun connected() {
        connecting = false
        page.clearHistory()
        notice.isVisible = false
    }

    private fun unreachable() {
        show(R.string.unreachable_title, R.string.unreachable_text)
        canRetry = true
    }

    private fun show(title: Int, text: Int? = null) {
        connecting = false
        canRetry = false
        page.removeCallbacks(giveUp)
        page.stopLoading()
        findViewById<TextView>(R.id.title).setText(title)
        findViewById<TextView>(R.id.text).text = text?.let(::getString)
        val again = findViewById<View>(R.id.again)
        val scan = findViewById<Button>(R.id.scan)
        again.isVisible = title == R.string.unreachable_title || title == R.string.stopped_title
        scan.isVisible = text != null
        // One copper button: whichever is the thing to do next.
        scan.setBackgroundResource(if (again.isVisible) R.drawable.button_plain else R.drawable.button)
        scan.setTextColor(getColor(if (again.isVisible) R.color.ink else R.color.on_copper))
        notice.isVisible = true
    }

    private fun say(message: Int) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    // ------------------------------------------------------------ the page

    // The scripts are Obverse's own: no other site is ever opened in here.
    @SuppressLint("SetJavaScriptEnabled")
    private fun preparePage() {
        page.settings.javaScriptEnabled = true
        page.settings.allowFileAccess = false
        page.setBackgroundColor(getColor(R.color.page))
        page.webViewClient = object : WebViewClient() {
            // The computer answered, so from here on slow is not the same as absent.
            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                page.removeCallbacks(giveUp)
            }

            override fun onPageCommitVisible(view: WebView, url: String) {
                if (connecting) connected()
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (computer?.owns(request.url.toString()) == true) return false
                if (request.url.scheme == "https" || request.url.scheme == "http") openElsewhere(request.url)
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) unreachable()
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (response.statusCode == 403 && request.isForMainFrame) show(R.string.forgotten_title, R.string.forgotten_text)
                // Turned off while a page was open. The link tells whether this phone may still come in.
                if (response.statusCode == 401 && !notice.isVisible) connect()
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                // An examination takes a minute or two, and a sleeping phone would lose track of it.
                if (url.toUri().path.orEmpty().startsWith("/examine/")) window.addFlags(FLAG_KEEP_SCREEN_ON) else window.clearFlags(FLAG_KEEP_SCREEN_ON)
            }

            // Android may stop the page to free memory while the camera is open. A page that
            // crashed waits for a tap instead, or it could crash and reload without end.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                answer(null)
                val place = page.parent as ViewGroup
                place.removeView(page)
                page.destroy()
                page = WebView(this@MainActivity)
                place.addView(page, 0, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                preparePage()
                if (detail.didCrash()) show(R.string.stopped_title, R.string.stopped_text) else connect()
                return true
            }
        }
        page.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                answer(null)
                waiting = callback
                if (params.isCaptureEnabled) camera() else ask()
                return true
            }
        }
    }

    private fun openElsewhere(url: Uri) = try {
        startActivity(Intent(Intent.ACTION_VIEW, url))
    } catch (_: ActivityNotFoundException) {
        say(R.string.nothing_opens)
    }

    // ------------------------------------------------------------ photos

    private fun photoFolder() = File(cacheDir, "photos").apply { mkdirs() }

    private fun ask() {
        AlertDialog.Builder(this)
            .setItems(R.array.photo_from) { _, choice -> if (choice == 0) camera() else choosePhoto.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }
            .setOnCancelListener { answer(null) }
            .show()
    }

    private fun camera() = withCamera {
        val file = File.createTempFile("coin", ".jpg", photoFolder())
        photo = FileProvider.getUriForFile(this, "$packageName.photos", file)
        try {
            takePhoto.launch(photo!!)
        } catch (_: ActivityNotFoundException) {
            say(R.string.nothing_opens)
            answer(null)
        }
    }

    private fun answer(uri: Uri?) {
        waiting?.onReceiveValue(uri?.let { arrayOf(it) })
        waiting = null
    }

    /** Android asks the owner the first time. Even the phone's own camera app needs it, because Obverse scans codes too. */
    private fun withCamera(action: () -> Unit) {
        if (checkSelfPermission(CAMERA) == PERMISSION_GRANTED) return action()
        onceAllowed = action
        askForCamera.launch(CAMERA)
    }
}
