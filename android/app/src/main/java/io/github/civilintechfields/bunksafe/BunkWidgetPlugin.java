package io.github.civilintechfields.bunksafe;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

/**
 * Bridge between the web app and the home-screen widget.
 *  - setToday(json): the app stores today's classes and the widgets redraw.
 *  - takePending():  marks tapped on the widget since the app last looked (then cleared).
 */
@CapacitorPlugin(name = "BunkWidget")
public class BunkWidgetPlugin extends Plugin {

    @PluginMethod
    public void setToday(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is missing");
            return;
        }
        Context ctx = getContext();
        ctx.getSharedPreferences(BunkWidgetProvider.PREFS, Context.MODE_PRIVATE)
            .edit().putString(BunkWidgetProvider.KEY_TODAY, json).apply();
        BunkWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(BunkWidgetProvider.PREFS, Context.MODE_PRIVATE);
        String raw = sp.getString(BunkWidgetProvider.KEY_PENDING, "[]");
        sp.edit().remove(BunkWidgetProvider.KEY_PENDING).apply();
        JSObject ret = new JSObject();
        JSArray actions;
        try {
            actions = new JSArray(raw);
        } catch (JSONException e) {
            actions = new JSArray();
        }
        ret.put("actions", actions);
        call.resolve(ret);
    }
}
