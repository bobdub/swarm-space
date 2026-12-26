package network.swarmspace.browser;

import android.app.Application;
import android.webkit.WebView;

public class SwarmApp extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        // The process for members' sites must never open the folder that holds the account.
        if (getProcessName().endsWith(":site")) WebView.setDataDirectorySuffix("site");
    }
}
