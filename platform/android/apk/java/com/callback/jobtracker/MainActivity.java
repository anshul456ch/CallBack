package com.callback.jobtracker;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Parcelable;
import android.util.Base64;
import android.util.SparseArray;
import org.bloodlang.ui.BloodView;

public class MainActivity extends Activity {
    private static final String PREFS = "callback_m0";
    private static final String KEY_SNAPSHOT = "snapshot_b64";

    static {
        System.loadLibrary("callback");
    }

    private BloodView bloodView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bloodView = new BloodView(this, BloodView.Blending.SRGB);
        bloodView.setId(R.id.blood);
        bloodView.setDarkStatusBarIcons(false);

        if (savedInstanceState == null) {
            byte[] persisted = loadPersistedSnapshot();
            if (persisted != null && persisted.length > 0) {
                Bundle restore = new Bundle();
                restore.putByteArray("snapshot", persisted);
                SparseArray<Parcelable> container = new SparseArray<>();
                container.put(R.id.blood, restore);
                bloodView.restoreHierarchyState(container);
            }
        }
        setContentView(bloodView);
    }

    @Override
    protected void onPause() {
        persistSnapshot();
        super.onPause();
    }

    @Override
    protected void onStop() {
        persistSnapshot();
        super.onStop();
    }

    private byte[] loadPersistedSnapshot() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String b64 = prefs.getString(KEY_SNAPSHOT, null);
        if (b64 == null || b64.isEmpty()) {
            return null;
        }
        try {
            return Base64.decode(b64, Base64.NO_WRAP);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private void persistSnapshot() {
        if (bloodView == null) {
            return;
        }
        SparseArray<Parcelable> container = new SparseArray<>();
        bloodView.saveHierarchyState(container);
        Parcelable state = container.get(R.id.blood);
        if (state instanceof Bundle) {
            byte[] snap = ((Bundle) state).getByteArray("snapshot");
            if (snap != null) {
                String b64 = Base64.encodeToString(snap, Base64.NO_WRAP);
                getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putString(KEY_SNAPSHOT, b64)
                    .commit();
            }
        }
    }
}
