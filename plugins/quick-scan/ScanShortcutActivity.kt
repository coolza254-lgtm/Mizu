package com.mizu.app.shortcut

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Invisible zero-latency trampoline Activity launched by:
 * - Power button double-press (PowerCameraScanAlias / QuickScanAppAlias)
 * - Quick Settings tile (ScanTileService)
 * - Pinned home-screen icon & long-press app shortcut
 *
 * Immediately routes MainActivity straight into Expo Router's `/scan` screen via `mizu://scan`.
 * Calls finish() inside onCreate() as required by Theme.NoDisplay.
 */
class ScanShortcutActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val uri = Uri.parse("mizu://scan?src=shortcut&t=${System.currentTimeMillis()}")
    val launch = Intent(Intent.ACTION_VIEW, uri).apply {
      setPackage(packageName)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
      )
    }

    try {
      startActivity(launch)
    } catch (_: Throwable) {
      // Fallback to standard launcher intent if deep link fails for any reason
      packageManager.getLaunchIntentForPackage(packageName)?.let { fallback ->
        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(fallback)
      }
    }

    finish()
  }
}
