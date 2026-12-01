package com.maanfa.wetravel.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "PairScanner",
    permissions = @Permission(alias = "camera", strings = Manifest.permission.CAMERA)
)
public class PairScannerPlugin extends Plugin {
    private static final String CAMERA = "camera";
    // Accessed only on the main thread, including permission and activity callbacks.
    private boolean scanInFlight;

    @PluginMethod
    public void scan(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (scanInFlight) {
                call.reject(getContext().getString(R.string.pair_scan_busy));
                return;
            }
            if (getActivity().isFinishing() || getActivity().isDestroyed()) {
                call.reject(getContext().getString(R.string.pair_scan_launch_failed));
                return;
            }
            if (!getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                call.reject(getContext().getString(R.string.pair_scan_camera_missing));
                return;
            }

            scanInFlight = true;
            PermissionState permission = getPermissionState(CAMERA);
            if (permission == PermissionState.GRANTED) {
                launchScanner(call);
            } else if (permission == PermissionState.DENIED) {
                rejectScan(call, R.string.pair_scan_permission_denied);
            } else {
                try {
                    requestPermissionForAlias(CAMERA, call, "cameraPermissionResult");
                } catch (RuntimeException ignored) {
                    rejectScan(call, R.string.pair_scan_permission_failed);
                }
            }
        });
    }

    @PermissionCallback
    private void cameraPermissionResult(PluginCall call) {
        if (call == null) {
            scanInFlight = false;
        } else if (getPermissionState(CAMERA) == PermissionState.GRANTED) {
            launchScanner(call);
        } else {
            rejectScan(call, R.string.pair_scan_permission_denied);
        }
    }

    private void launchScanner(PluginCall call) {
        try {
            startActivityForResult(call, new Intent(getActivity(), PairScanActivity.class), "scannerResult");
        } catch (RuntimeException ignored) {
            rejectScan(call, R.string.pair_scan_launch_failed);
        }
    }

    @ActivityCallback
    private void scannerResult(PluginCall call, ActivityResult result) {
        scanInFlight = false;
        // After process death the original JS promise is gone; don't broadcast its QR value.
        if (call == null || PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) {
            return;
        }

        switch (result.getResultCode()) {
            case Activity.RESULT_CANCELED:
                call.resolve(new JSObject());
                return;
            case Activity.RESULT_OK:
                Intent data = result.getData();
                String value = data == null ? null : data.getStringExtra(PairScanActivity.EXTRA_VALUE);
                if (value == null || value.isEmpty()) {
                    call.reject(getContext().getString(R.string.pair_scan_result_failed));
                } else {
                    call.resolve(new JSObject().put("value", value));
                }
                return;
            case PairScanActivity.RESULT_PERMISSION_DENIED:
                call.reject(getContext().getString(R.string.pair_scan_permission_denied));
                return;
            case PairScanActivity.RESULT_CAMERA_ERROR:
                call.reject(getContext().getString(R.string.pair_scan_camera_failed));
                return;
            default:
                call.reject(getContext().getString(R.string.pair_scan_result_failed));
        }
    }

    private void rejectScan(PluginCall call, int messageId) {
        scanInFlight = false;
        call.reject(getContext().getString(messageId));
    }
}
