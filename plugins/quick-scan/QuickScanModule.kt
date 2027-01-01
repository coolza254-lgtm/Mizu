package com.mizu.app.shortcut

import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Native Android bridge for fast-access scan shortcuts:
 * - Toggle Power-button double-press camera alias (STILL_IMAGE_CAMERA)
 * - Toggle dedicated "สแกนตาชั่ง" launcher alias (for Samsung Side button / Xiaomi / OPPO / Back-Tap)
 * - Pin 1-tap Home Screen scan icon
 * - Request adding Quick Settings tile (Android 13+)
 * - Open device button / gesture shortcut settings
 */
class QuickScanModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  companion object {
    private const val POWER_CAMERA_ALIAS = "com.mizu.app.shortcut.PowerCameraScanAlias"
    private const val LAUNCHER_ALIAS = "com.mizu.app.shortcut.QuickScanAppAlias"
    private const val TILE_CLASS = "com.mizu.app.shortcut.ScanTileService"
    private const val PINNED_SHORTCUT_ID = "mizu_quick_scan_pinned"
  }

  override fun getName(): String = "MizuQuickScan"

  private fun isComponentEnabled(className: String): Boolean {
    val cn = ComponentName(ctx.packageName, className)
    return ctx.packageManager.getComponentEnabledSetting(cn) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
  }

  private fun setComponentEnabled(className: String, enabled: Boolean) {
    val cn = ComponentName(ctx.packageName, className)
    val state = if (enabled) {
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    } else {
      PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    }
    ctx.packageManager.setComponentEnabledSetting(cn, state, PackageManager.DONT_KILL_APP)
  }

  @ReactMethod
  fun getState(promise: Promise) {
    try {
      val canPin = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val sm = ctx.getSystemService(ShortcutManager::class.java)
        sm?.isRequestPinShortcutSupported == true
      } else {
        false
      }
      val map = Arguments.createMap().apply {
        putBoolean("powerCameraEnabled", isComponentEnabled(POWER_CAMERA_ALIAS))
        putBoolean("launcherAliasEnabled", isComponentEnabled(LAUNCHER_ALIAS))
        putBoolean("canPinShortcut", canPin)
        putBoolean("canRequestTile", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
      }
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("SHORTCUT_STATE_ERR", e.message, e)
    }
  }

  @ReactMethod
  fun setPowerCameraEnabled(enabled: Boolean, promise: Promise) {
    try {
      setComponentEnabled(POWER_CAMERA_ALIAS, enabled)
      promise.resolve(enabled)
    } catch (e: Throwable) {
      promise.reject("POWER_ALIAS_ERR", e.message, e)
    }
  }

  @ReactMethod
  fun setLauncherAliasEnabled(enabled: Boolean, promise: Promise) {
    try {
      setComponentEnabled(LAUNCHER_ALIAS, enabled)
      promise.resolve(enabled)
    } catch (e: Throwable) {
      promise.reject("LAUNCHER_ALIAS_ERR", e.message, e)
    }
  }

  @ReactMethod
  fun pinHomeShortcut(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      promise.resolve(false)
      return
    }
    try {
      val sm = ctx.getSystemService(ShortcutManager::class.java)
      if (sm == null || !sm.isRequestPinShortcutSupported) {
        promise.resolve(false)
        return
      }
      val launchIntent = Intent(ctx, ScanShortcutActivity::class.java).apply {
        action = Intent.ACTION_VIEW
      }
      val iconRes = ctx.resources.getIdentifier("ic_mizu_scan_shortcut", "drawable", ctx.packageName)
      val icon = if (iconRes != 0) {
        Icon.createWithResource(ctx, iconRes)
      } else {
        Icon.createWithResource(ctx, ctx.applicationInfo.icon)
      }
      val info = ShortcutInfo.Builder(ctx, PINNED_SHORTCUT_ID)
        .setShortLabel("สแกนตาชั่ง")
        .setLongLabel("สแกนตาชั่ง Mizu")
        .setIcon(icon)
        .setIntent(launchIntent)
        .build()
      val requested = sm.requestPinShortcut(info, null)
      promise.resolve(requested)
    } catch (e: Throwable) {
      promise.reject("PIN_SHORTCUT_ERR", e.message, e)
    }
  }

  @ReactMethod
  fun requestQuickSettingsTile(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      promise.resolve("manual")
      return
    }
    try {
      val sbm = ctx.getSystemService(StatusBarManager::class.java)
      if (sbm == null) {
        promise.resolve("manual")
        return
      }
      val iconRes = ctx.resources.getIdentifier("ic_mizu_scan_tile", "drawable", ctx.packageName)
      val icon = if (iconRes != 0) {
        Icon.createWithResource(ctx, iconRes)
      } else {
        Icon.createWithResource(ctx, ctx.applicationInfo.icon)
      }
      sbm.requestAddTileService(
        ComponentName(ctx.packageName, TILE_CLASS),
        "สแกนตาชั่ง",
        icon,
        ctx.mainExecutor
      ) { resultCode ->
        val label = when (resultCode) {
          StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED -> "added"
          StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> "already_added"
          StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED -> "declined"
          else -> "manual"
        }
        promise.resolve(label)
      }
    } catch (_: Throwable) {
      promise.resolve("manual")
    }
  }

  @ReactMethod
  fun openPowerButtonSettings(promise: Promise) {
    val candidates = listOf(
      // Samsung One UI Side button settings
      Intent().setComponent(ComponentName("com.android.settings", "com.android.settings.Settings\$FunctionKeySettingsActivity")),
      // Xiaomi / HyperOS Button shortcuts
      Intent().setComponent(ComponentName("com.android.settings", "com.android.settings.Settings\$KeySettingsActivity")),
      // Stock Android / Pixel Gestures
      Intent("android.settings.GESTURE_SETTINGS"),
      // General System Settings fallback
      Intent(Settings.ACTION_SETTINGS)
    )

    for (intent in candidates) {
      try {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (intent.resolveActivity(ctx.packageManager) != null) {
          ctx.startActivity(intent)
          promise.resolve(true)
          return
        }
      } catch (_: Throwable) {
        // Try next candidate
      }
    }
    promise.resolve(false)
  }
}
