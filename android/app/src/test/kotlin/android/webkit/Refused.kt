package android.webkit

/** Android lets nobody else make a WebResourceError, so this one lives in its package. */
class Refused : WebResourceError() {
    override fun getErrorCode() = -6
    override fun getDescription() = "refused"
}
