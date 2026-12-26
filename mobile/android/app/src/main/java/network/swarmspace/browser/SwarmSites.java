package network.swarmspace.browser;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Opens a member's site in SiteActivity, and says once it is closed what went wrong in it and which link the member chose to open. */
@CapacitorPlugin(name = "SwarmSites")
public class SwarmSites extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String html = call.getString("html");
        if (html == null) {
            call.reject("No site");
            return;
        }
        try {
            // A file, because Android limits what one screen can hand another.
            File page = File.createTempFile("site", ".html", getContext().getCacheDir());
            try (FileOutputStream out = new FileOutputStream(page)) {
                out.write(html.getBytes(StandardCharsets.UTF_8));
            }
            Intent site = new Intent(getContext(), SiteActivity.class)
                .putExtra(SiteActivity.PAGE, page.getPath())
                .putExtra(SiteActivity.TITLE, call.getString("title", ""));
            startActivityForResult(call, site, "closed");
        } catch (IOException error) {
            call.reject("The site could not be opened", error);
        }
    }

    @ActivityCallback
    private void closed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        List<String> errors = data == null ? null : data.getStringArrayListExtra(SiteActivity.ERRORS);
        JSObject answer = new JSObject().put("errors", new JSArray(errors == null ? List.of() : errors));
        String link = data == null ? null : data.getStringExtra(SiteActivity.LINK);
        call.resolve(link == null ? answer : answer.put("link", link));
    }
}
