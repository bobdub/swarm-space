package network.swarmspace.browser;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.widget.Toast;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** Saves files the page made, where the member chooses. Called by assets/swarm/page.js. */
@CapacitorPlugin(name = "SwarmFiles")
public class SwarmFiles extends Plugin {

    private record Saving(Uri file, OutputStream out) {}

    private final Map<String, Saving> open = new ConcurrentHashMap<>();

    @PluginMethod
    public void start(PluginCall call) {
        Intent ask = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "swarm-file"));
        startActivityForResult(call, ask, "chosen");
    }

    @ActivityCallback
    private void chosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri file = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (file == null) {
            call.resolve();
            return;
        }
        try {
            String id = UUID.randomUUID().toString();
            OutputStream out = getContext().getContentResolver().openOutputStream(file, "wt");
            if (out == null) throw new IOException("No access");
            open.put(id, new Saving(file, out));
            call.resolve(new JSObject().put("id", id));
        } catch (IOException | SecurityException error) {
            tell(R.string.file_not_saved);
            call.reject("The file could not be opened", error);
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        Saving saving = open.get(call.getString("id", ""));
        String data = call.getString("data");
        if (saving == null || data == null) {
            call.reject("No such file");
            return;
        }
        try {
            saving.out.write(Base64.decode(data, Base64.DEFAULT));
            call.resolve();
        } catch (IOException | IllegalArgumentException error) {
            call.reject("The file could not be written", new IOException(error));
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        Saving saving = open.get(call.getString("id", ""));
        if (saving == null) {
            call.reject("No such file");
            return;
        }
        try {
            saving.out.close();
        } catch (IOException error) {
            call.reject("The file could not be finished", error);
            return;
        }
        open.remove(call.getString("id", ""));
        tell(R.string.file_saved);
        call.resolve();
    }

    /** Half a backup is worse than none: remove what was written. */
    @PluginMethod
    public void abandon(PluginCall call) {
        Saving saving = open.remove(call.getString("id", ""));
        if (saving != null) {
            try {
                saving.out.close();
            } catch (IOException ignored) {
                // It is about to go.
            }
            try {
                DocumentsContract.deleteDocument(getContext().getContentResolver(), saving.file);
            } catch (Exception ignored) {
                // Some places don't allow it. The message below still says it failed.
            }
            tell(R.string.file_not_saved);
        }
        call.resolve();
    }

    private void tell(int message) {
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show());
    }
}
