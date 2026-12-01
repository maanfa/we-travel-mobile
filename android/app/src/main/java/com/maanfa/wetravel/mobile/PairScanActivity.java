package com.maanfa.wetravel.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.FrameLayout;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.zxing.BarcodeFormat;
import com.journeyapps.barcodescanner.CameraPreview;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;
import com.journeyapps.barcodescanner.DefaultDecoderFactory;
import java.util.Collections;

public class PairScanActivity extends AppCompatActivity {
    static final String EXTRA_VALUE = "com.maanfa.wetravel.mobile.PAIR_SCAN_VALUE";
    static final int RESULT_CAMERA_ERROR = RESULT_FIRST_USER;
    static final int RESULT_PERMISSION_DENIED = RESULT_FIRST_USER + 1;
    private DecoratedBarcodeView scanner;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_SECURE);

        scanner = new DecoratedBarcodeView(this);
        scanner.setStatusText(getString(R.string.pair_scan_prompt));
        scanner.setDecoderFactory(new DefaultDecoderFactory(Collections.singletonList(BarcodeFormat.QR_CODE)));
        scanner.getBarcodeView().addStateListener(new CameraPreview.StateListener() {
            @Override
            public void cameraError(Exception ignored) {
                finishWithResult(RESULT_CAMERA_ERROR, null);
            }

            @Override
            public void previewSized() {}

            @Override
            public void previewStarted() {}

            @Override
            public void previewStopped() {}

            @Override
            public void cameraClosed() {}
        });
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(Color.BLACK);
        content.addView(scanner, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));
        // SDK 35 may draw under the system bars; leave the scanner prompt inside the safe area.
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            var safeArea = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safeArea.left, safeArea.top, safeArea.right, safeArea.bottom);
            return insets;
        });
        setContentView(content);
        scanner.decodeSingle(result -> finishWithResult(RESULT_OK, new Intent().putExtra(EXTRA_VALUE, result.getText())));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            finishWithResult(RESULT_PERMISSION_DENIED, null);
            return;
        }
        try {
            scanner.resume();
        } catch (SecurityException ignored) {
            finishWithResult(RESULT_PERMISSION_DENIED, null);
        } catch (RuntimeException ignored) {
            finishWithResult(RESULT_CAMERA_ERROR, null);
        }
    }

    @Override
    protected void onPause() {
        scanner.pauseAndWait();
        super.onPause();
    }

    private void finishWithResult(int resultCode, Intent data) {
        if (!isFinishing()) {
            setResult(resultCode, data);
            finish();
        }
    }
}
