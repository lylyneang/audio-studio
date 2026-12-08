package com.samneang.audiostudio;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

/**
 * Sam Audio Studio — thin WebView wrapper around the live web app at
 * https://lylyneang.github.io/audio-studio/ . The web app is the single
 * source of truth, so future web updates reach this APK automatically
 * (no rebuild needed for web-side changes).
 *
 * File upload (<input type="file"> for MP3/WAV) works via
 * WebChromeClient.onShowFileChooser + ActivityResultLauncher.
 */
public class MainActivity extends AppCompatActivity {

    private static final String APP_URL = "https://lylyneang.github.io/audio-studio/";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean loadFailed = false;

    // Shown inside the app when the live page cannot load (no/slow network),
    // so a failed load never looks like a dead app. The RETRY link reloads
    // the live URL in this same WebView.
    private static final String ERROR_PAGE =
            "<html><head><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            + "<style>body{background:#141414;color:#f5f5f5;font-family:sans-serif;text-align:center;"
            + "padding:60px 24px}h1{color:#f5c542;font-size:22px}a{display:inline-block;margin-top:24px;"
            + "background:#f5c542;color:#141414;font-size:18px;font-weight:bold;text-decoration:none;"
            + "padding:14px 36px;border-radius:10px}</style></head><body>"
            + "<h1>មិនអាចបើក App បានទេ</h1>"
            + "<p>សូមពិនិត្យអ៊ីនធឺណិតរបស់អ្នក រួចចុចខាងក្រោម។</p>"
            + "<p>Could not load Sam Audio Studio.<br>Check your internet connection and retry.</p>"
            + "<a href=\"https://lylyneang.github.io/audio-studio/\">ព្យាយាមម្តងទៀត • RETRY</a>"
            + "</body></html>";

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(
                    new ActivityResultContracts.StartActivityForResult(),
                    result -> {
                        if (filePathCallback == null) {
                            return;
                        }
                        Uri[] results = null;
                        if (result.getResultCode() == Activity.RESULT_OK
                                && result.getData() != null) {
                            Intent data = result.getData();
                            if (data.getData() != null) {
                                results = new Uri[]{data.getData()};
                            } else if (data.getClipData() != null) {
                                int count = data.getClipData().getItemCount();
                                results = new Uri[count];
                                for (int i = 0; i < count; i++) {
                                    results[i] = data.getClipData().getItemAt(i).getUri();
                                }
                            }
                        }
                        filePathCallback.onReceiveValue(results);
                        filePathCallback = null;
                    });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        // Keep all navigation inside the app. On a failed load (no/slow
        // network) show an in-app error page with a RETRY button instead of
        // the blank default error page.
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url != null && url.startsWith(APP_URL)) {
                    loadFailed = false;
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame() && !loadFailed) {
                    loadFailed = true;
                    view.loadDataWithBaseURL(APP_URL, ERROR_PAGE,
                            "text/html", "UTF-8", null);
                }
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int errorCode,
                                        String description, String failingUrl) {
                super.onReceivedError(view, errorCode, description, failingUrl);
                if (!loadFailed) {
                    loadFailed = true;
                    view.loadDataWithBaseURL(APP_URL, ERROR_PAGE,
                            "text/html", "UTF-8", null);
                }
            }
        });

        // File chooser so <input type="file"> (MP3/WAV upload) works.
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView,
                                             ValueCallback<Uri[]> filePathCallback,
                                             FileChooserParams fileChooserParams) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("audio/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "audio/mpeg", "audio/wav", "audio/x-wav",
                        "audio/mp4", "audio/ogg", "audio/flac", "audio/*"
                });
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                fileChooserLauncher.launch(
                        Intent.createChooser(intent, "Choose audio file"));
                return true;
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_URL);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
