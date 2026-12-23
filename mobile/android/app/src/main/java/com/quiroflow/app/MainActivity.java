package com.quiroflow.app;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins: Capacitor finds packaged ones by itself.
        registerPlugin(HomeWidgetPlugin.class);
        registerPlugin(HabitRemindersPlugin.class);
        super.onCreate(savedInstanceState);
        makeRoomForKeyboard();
    }

    /**
     * Shrinks the WebView while the keyboard is up, on Android 15 and later.
     *
     * The manifest's adjustResize used to do it. From Android 15 apps are drawn
     * edge to edge and the system no longer resizes the window: it only reports
     * the keyboard as an inset. Capacitor's own handler
     * (adjustMarginsForEdgeToEdge) reads the system bars and not the keyboard,
     * so the keyboard covered the Inbox's message box.
     *
     * The room is made on the WebView's parent, and only for the part of the
     * keyboard above the system bars: Capacitor already leaves theirs as a
     * margin on the WebView. Older versions still resize by themselves.
     */
    private void makeRoomForKeyboard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        if (getBridge() == null) return;
        View container = (View) getBridge().getWebView().getParent();
        ViewCompat.setOnApplyWindowInsetsListener(container, (view, insets) -> {
            int keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            int bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()).bottom;
            view.setPadding(0, 0, 0, Math.max(0, keyboard - bars));
            // Passed on untouched: Capacitor's margins come from these too.
            return insets;
        });
    }
}
