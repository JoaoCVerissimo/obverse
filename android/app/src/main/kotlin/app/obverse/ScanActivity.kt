package app.obverse

import android.content.Intent
import android.os.Bundle
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.camera.core.ImageProxy
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors

/** Reads the code on the computer's screen. Opened only once the camera is allowed. */
class ScanActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val reader = QRCodeReader()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContentView(R.layout.scan)
        val hint = findViewById<TextView>(R.id.hint)
        val space = hint.paddingBottom
        ViewCompat.setOnApplyWindowInsetsListener(hint) { view, insets ->
            view.updatePadding(bottom = space + insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom)
            insets
        }

        val camera = LifecycleCameraController(this)
        camera.setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
        camera.setImageAnalysisAnalyzer(worker) { image ->
            val text = image.use(::read) ?: return@setImageAnalysisAnalyzer
            runOnUiThread {
                if (Computer.fromCode(text) == null) hint.setText(R.string.scan_other)
                else if (!isFinishing) {
                    setResult(RESULT_OK, Intent().putExtra(CODE, text))
                    finish()
                }
            }
        }
        camera.bindToLifecycle(this)
        findViewById<PreviewView>(R.id.preview).controller = camera
    }

    override fun onDestroy() {
        super.onDestroy()
        worker.shutdown()
    }

    /** The first plane of a camera picture is its brightness, which is all a code needs. */
    private fun read(image: ImageProxy): String? {
        val plane = image.planes[0]
        val brightness = ByteArray(plane.buffer.remaining()).also(plane.buffer::get)
        val picture = PlanarYUVLuminanceSource(brightness, plane.rowStride, brightness.size / plane.rowStride, 0, 0, image.width, minOf(image.height, brightness.size / plane.rowStride), false)
        return try {
            reader.decode(BinaryBitmap(HybridBinarizer(picture))).text
        } catch (_: ReaderException) {
            null
        } finally {
            reader.reset()
        }
    }

    companion object {
        const val CODE = "code"
    }
}
