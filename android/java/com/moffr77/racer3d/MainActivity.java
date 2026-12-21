package com.moffr77.racer3d;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.ValueCallback;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    // Asked once per back press. A page that never loaded, or one whose script
    // threw, answers 'exit' so the app can always be closed.
    private static final String BACK_JS =
        "(function(){try{return String(window.__racerBack?window.__racerBack():'exit');}catch(e){return 'exit';}})()";

    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUi();

        web = new WebView(this);
        web.setBackgroundColor(0xFF05060A);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);
        web.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) { return true; }
        });
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    private void hideSystemUi() {
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        hideSystemUi();
    }

    // The back key belongs to the game. Calling finish() here quit the app in
    // the middle of a race: the run was lost to a thumb on the wrong edge of the
    // phone. So every press is offered to the page first, and only the page's
    // answer 'exit' closes the activity. The page pauses the race, closes a card
    // or steps back to the level list, and says what it did.
    private boolean backPending;

    @Override
    public void onBackPressed() {
        if (web == null) {
            finish();
            return;
        }
        // A page that cannot answer must never trap the player inside the app:
        // a second press while the first is still unanswered exits.
        if (backPending) {
            finish();
            return;
        }
        backPending = true;
        try {
            web.evaluateJavascript(BACK_JS, new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    backPending = false;
                    String state = value == null ? "" : value.replace("\"", "");
                    if (state.isEmpty() || state.equals("exit")) finish();
                }
            });
        } catch (Throwable t) {
            backPending = false;
            finish();
        }
    }
}
