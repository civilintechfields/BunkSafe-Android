package io.github.civilintechfields.bunksafe;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;
import java.util.Locale;

/**
 * Home-screen widget: today's classes with Present / Absent buttons.
 *
 * The web app owns the data. It hands the widget a small JSON snapshot (BunkWidgetPlugin.setToday).
 * A tap on P or A updates the widget at once and queues the mark; the app applies the queue the next
 * time it is opened (it is the only place that can write to the database and the offline store).
 */
public class BunkWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "bunksafe_widget";
    static final String KEY_TODAY = "today";
    static final String KEY_PENDING = "pending";
    static final String ACTION_MARK = "io.github.civilintechfields.bunksafe.WIDGET_MARK";
    private static final int MAX_ROWS = 5;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            render(context, manager, id);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_MARK.equals(intent.getAction())) {
            handleMark(context, intent);
            refreshAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    /** Redraws every placed widget. */
    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, BunkWidgetProvider.class));
        for (int id : ids) {
            render(context, manager, id);
        }
    }

    // ------------------------------------------------------------------ taps

    private void handleMark(Context context, Intent intent) {
        String date = intent.getStringExtra("date");
        String slotId = intent.getStringExtra("slotId");
        String subjectId = intent.getStringExtra("subjectId");
        String status = intent.getStringExtra("status");
        if (date == null || slotId == null || subjectId == null || status == null) {
            return;
        }
        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try {
            // show the new status on the widget right away
            JSONObject today = new JSONObject(sp.getString(KEY_TODAY, "{}"));
            JSONArray classes = today.optJSONArray("classes");
            if (classes == null || !date.equals(today.optString("date"))) {
                return;
            }
            boolean found = false;
            for (int i = 0; i < classes.length(); i++) {
                JSONObject c = classes.getJSONObject(i);
                if (slotId.equals(c.optString("slotId"))) {
                    if (status.equals(c.optString("status"))) {
                        return; // already shown as that: nothing to do
                    }
                    c.put("status", status);
                    found = true;
                    break;
                }
            }
            if (!found) {
                return;
            }

            // queue it for the app; a newer tap on the same class replaces an older one
            JSONArray old = new JSONArray(sp.getString(KEY_PENDING, "[]"));
            JSONArray pending = new JSONArray();
            for (int i = 0; i < old.length(); i++) {
                JSONObject p = old.getJSONObject(i);
                if (!(date.equals(p.optString("date")) && slotId.equals(p.optString("slotId")))) {
                    pending.put(p);
                }
            }
            JSONObject action = new JSONObject();
            action.put("date", date);
            action.put("slotId", slotId);
            action.put("subjectId", subjectId);
            action.put("status", status);
            pending.put(action);

            sp.edit().putString(KEY_TODAY, today.toString()).putString(KEY_PENDING, pending.toString()).apply();
        } catch (JSONException ignored) {
            // corrupt snapshot: the app rewrites it the next time it opens
        }
    }

    // ---------------------------------------------------------------- drawing

    private static String todayIso() {
        Calendar c = Calendar.getInstance();
        return String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private static int idOf(Context ctx, String name) {
        return ctx.getResources().getIdentifier(name, "id", ctx.getPackageName());
    }

    private static PendingIntent openApp(Context ctx) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent markIntent(Context ctx, int requestCode, String date, String slotId, String subjectId, String status) {
        Intent it = new Intent(ctx, BunkWidgetProvider.class);
        it.setAction(ACTION_MARK);
        // a unique data URI keeps each button's PendingIntent separate (extras are not compared)
        it.setData(Uri.parse("bunksafe://mark/" + date + "/" + slotId + "/" + status));
        it.putExtra("date", date);
        it.putExtra("slotId", slotId);
        it.putExtra("subjectId", subjectId);
        it.putExtra("status", status);
        return PendingIntent.getBroadcast(ctx, requestCode, it, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void render(Context ctx, AppWidgetManager manager, int appWidgetId) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_today);
        PendingIntent open = openApp(ctx);
        v.setOnClickPendingIntent(R.id.w_root, open);
        v.setOnClickPendingIntent(R.id.w_header, open);

        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject today = null;
        try {
            today = new JSONObject(sp.getString(KEY_TODAY, "{}"));
        } catch (JSONException ignored) {
            // treated as "no data"
        }

        String date = today == null ? "" : today.optString("date");
        boolean fresh = today != null && date.equals(todayIso());
        JSONArray classes = fresh ? today.optJSONArray("classes") : null;
        int count = classes == null ? 0 : classes.length();

        v.setTextViewText(R.id.w_title, fresh && !today.optString("label").isEmpty() ? today.optString("label") : "BunkSafe");
        if (fresh && !today.isNull("overall")) {
            v.setTextViewText(R.id.w_overall, Math.round(today.optDouble("overall")) + "%");
            v.setViewVisibility(R.id.w_overall, View.VISIBLE);
        } else {
            v.setViewVisibility(R.id.w_overall, View.GONE);
        }

        // message shown instead of the rows
        String msg = null;
        if (!fresh) {
            msg = "Open BunkSafe to load today's classes";
        } else if (count == 0) {
            String note = today.isNull("note") ? "" : today.optString("note");
            msg = note.isEmpty() ? "No classes today" : note + ". No classes to mark.";
        }
        if (msg != null) {
            v.setTextViewText(R.id.w_msg, msg);
            v.setViewVisibility(R.id.w_msg, View.VISIBLE);
        } else {
            v.setViewVisibility(R.id.w_msg, View.GONE);
        }

        int green = ctx.getColor(R.color.widget_green);
        int red = ctx.getColor(R.color.widget_red);
        int text = ctx.getColor(R.color.widget_text);
        int muted = ctx.getColor(R.color.widget_muted);
        int white = ctx.getColor(R.color.widget_on_color);

        for (int i = 0; i < MAX_ROWS; i++) {
            int n = i + 1;
            int row = idOf(ctx, "r" + n);
            if (row == 0) {
                continue;
            }
            JSONObject c = (i < count) ? classes.optJSONObject(i) : null;
            if (c == null) {
                v.setViewVisibility(row, View.GONE);
                continue;
            }
            String slotId = c.optString("slotId");
            String subjectId = c.optString("subjectId");
            String status = c.optString("status", "unmarked");

            String name = c.optString("name", "Class");
            if ("cancelled".equals(status)) {
                name = name + " (cancelled)";
            } else if ("od_pending".equals(status)) {
                name = name + " (OD)";
            }
            v.setViewVisibility(row, View.VISIBLE);
            v.setTextViewText(idOf(ctx, "r" + n + "_time"), c.optString("time"));
            v.setTextViewText(idOf(ctx, "r" + n + "_name"), name);
            v.setTextColor(idOf(ctx, "r" + n + "_name"), "cancelled".equals(status) ? muted : text);
            v.setOnClickPendingIntent(row, open);

            int p = idOf(ctx, "r" + n + "_p");
            int a = idOf(ctx, "r" + n + "_a");
            boolean isPresent = "present".equals(status);
            boolean isAbsent = "absent".equals(status);
            v.setInt(p, "setBackgroundResource", isPresent ? R.drawable.widget_btn_present : R.drawable.widget_btn_off);
            v.setInt(a, "setBackgroundResource", isAbsent ? R.drawable.widget_btn_absent : R.drawable.widget_btn_off);
            v.setTextColor(p, isPresent ? white : green);
            v.setTextColor(a, isAbsent ? white : red);
            v.setOnClickPendingIntent(p, markIntent(ctx, n * 2, date, slotId, subjectId, "present"));
            v.setOnClickPendingIntent(a, markIntent(ctx, n * 2 + 1, date, slotId, subjectId, "absent"));
        }

        if (count > MAX_ROWS) {
            v.setTextViewText(R.id.w_more, "+" + (count - MAX_ROWS) + " more in the app");
            v.setViewVisibility(R.id.w_more, View.VISIBLE);
        } else {
            v.setViewVisibility(R.id.w_more, View.GONE);
        }

        manager.updateAppWidget(appWidgetId, v);
    }
}
