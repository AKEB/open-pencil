package studio.pilot
import android.app.Activity
import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceRequest

// Instrument only this disposable debug APK on an isolated emulator.
class Phone : Activity() {
 override fun onCreate(savedInstanceState: Bundle?) {
  super.onCreate(savedInstanceState)
  if (android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.MODEL.contains("sdk")) {
   WebView.setWebContentsDebuggingEnabled(true)
   setContentView(WebView(this).apply {
    settings.javaScriptEnabled = true
    settings.allowFileAccess = false
    settings.allowContentAccess = false
    webViewClient = object : WebViewClient() {
     override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
      request.url.host != "127.0.0.1" || request.url.port != 28498 || request.url.scheme != "http"
    }
    loadUrl("http://127.0.0.1:28498/")
   })
  }
 }
}
