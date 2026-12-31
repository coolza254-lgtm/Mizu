package com.mizu.app.updater

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Pure-Kotlin in-app APK downloader & native Android package installer trigger.
 * Downloads directly from GitHub Releases (following HTTPS redirects), validates the APK header,
 * reports live download progress to JS, and launches Android's system update dialog via FileProvider.
 */
class InAppUpdaterModule(private val reactCtx: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactCtx) {

  private val executor = Executors.newSingleThreadExecutor()
  private val downloading = AtomicBoolean(false)
  private val cancelled = AtomicBoolean(false)

  @Volatile
  private var pendingApkPath: String? = null

  override fun getName(): String = "MizuInAppUpdater"

  private fun updatesDir(): File {
    val dir = File(reactCtx.cacheDir, "updates")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun emitProgress(
    status: String,
    downloaded: Long = 0L,
    total: Long = -1L,
    progress: Double = 0.0,
    message: String? = null
  ) {
    try {
      val map = Arguments.createMap().apply {
        putString("status", status)
        putDouble("downloaded", downloaded.toDouble())
        putDouble("total", total.toDouble())
        putDouble("progress", progress.coerceIn(0.0, 1.0))
        if (message != null) putString("message", message)
      }
      reactCtx
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("MizuUpdateProgress", map)
    } catch (_: Exception) {
    }
  }

  private fun hasInstallPermission(): Boolean {
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
      reactCtx.packageManager.canRequestPackageInstalls()
  }

  @ReactMethod
  fun canInstallPackages(promise: Promise) {
    try {
      promise.resolve(hasInstallPermission())
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${reactCtx.packageName}")
        ).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactCtx.startActivity(intent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("E_SETTINGS", e.message, e)
    }
  }

  @ReactMethod
  fun cleanupCache(promise: Promise) {
    executor.execute {
      try {
        val dir = updatesDir()
        dir.listFiles()?.forEach { file ->
          if (file.absolutePath != pendingApkPath) {
            file.delete()
          }
        }
        promise.resolve(true)
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun cancelDownload() {
    cancelled.set(true)
  }

  @ReactMethod
  fun installPending(promise: Promise) {
    val path = pendingApkPath
    if (path.isNullOrBlank()) {
      promise.resolve("no_file")
      return
    }
    val file = File(path)
    if (!file.exists() || file.length() < MIN_APK_BYTES) {
      pendingApkPath = null
      promise.resolve("no_file")
      return
    }
    if (!hasInstallPermission()) {
      promise.resolve("needs_permission")
      return
    }
    try {
      launchInstaller(file)
      emitProgress("installing", file.length(), file.length(), 1.0)
      promise.resolve("installing")
    } catch (e: Exception) {
      promise.reject("E_INSTALL", e.message, e)
    }
  }

  @ReactMethod
  fun downloadAndInstall(urlStr: String, fileName: String, promise: Promise) {
    if (!downloading.compareAndSet(false, true)) {
      promise.reject("E_BUSY", "กำลังดาวน์โหลดอัปเดตอยู่แล้ว")
      return
    }
    cancelled.set(false)

    executor.execute {
      val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "Mizu-update.apk" }
      val dir = updatesDir()
      val tmpFile = File(dir, "$safeName.tmp")
      val apkFile = File(dir, safeName)

      var conn: HttpURLConnection? = null
      try {
        // Clean older APK caches before downloading the new version
        dir.listFiles()?.forEach { it.delete() }
        emitProgress("downloading", 0L, -1L, 0.0)

        conn = openWithRedirects(urlStr, maxRedirects = 6)
        val code = conn.responseCode
        if (code !in 200..299) {
          throw IllegalStateException("เซิร์ฟเวอร์ตอบกลับรหัส $code")
        }

        val total = conn.contentLengthLong
        var downloaded = 0L
        var lastEmitMs = 0L
        var lastPct = -1

        BufferedInputStream(conn.inputStream, 16 * 1024).use { input ->
          FileOutputStream(tmpFile).use { output ->
            val buf = ByteArray(16 * 1024)
            while (true) {
              if (cancelled.get()) {
                tmpFile.delete()
                emitProgress("cancelled", downloaded, total, 0.0)
                promise.resolve("cancelled")
                return@execute
              }
              val read = input.read(buf)
              if (read == -1) break
              output.write(buf, 0, read)
              downloaded += read

              val now = System.currentTimeMillis()
              val pct = if (total > 0) ((downloaded * 100) / total).toInt().coerceIn(0, 100) else -1
              if (now - lastEmitMs >= 110L || (pct >= 0 && pct - lastPct >= 2)) {
                lastEmitMs = now
                lastPct = pct
                val frac = if (total > 0) downloaded.toDouble() / total.toDouble() else 0.0
                emitProgress("downloading", downloaded, total, frac)
              }
            }
            output.flush()
          }
        }

        // Verify the downloaded file is a real APK (valid ZIP header PK\x03\x04 and >= 1 MB)
        if (!isValidApkFile(tmpFile)) {
          tmpFile.delete()
          throw IllegalStateException("ไฟล์อัปเดตไม่สมบูรณ์ กรุณาลองใหม่อีกครั้ง")
        }

        if (apkFile.exists()) apkFile.delete()
        if (!tmpFile.renameTo(apkFile)) {
          tmpFile.copyTo(apkFile, overwrite = true)
          tmpFile.delete()
        }

        pendingApkPath = apkFile.absolutePath
        emitProgress("downloaded", downloaded, maxOf(total, downloaded), 1.0)

        if (!hasInstallPermission()) {
          emitProgress("needs_permission", downloaded, maxOf(total, downloaded), 1.0)
          promise.resolve("needs_permission")
          return@execute
        }

        launchInstaller(apkFile)
        emitProgress("installing", downloaded, maxOf(total, downloaded), 1.0)
        promise.resolve("installing")
      } catch (e: Exception) {
        tmpFile.delete()
        val msg = e.message ?: "ดาวน์โหลดไม่สำเร็จ"
        emitProgress("error", 0L, -1L, 0.0, msg)
        promise.reject("E_UPDATE", msg, e)
      } finally {
        try {
          conn?.disconnect()
        } catch (_: Exception) {
        }
        downloading.set(false)
      }
    }
  }

  private fun openWithRedirects(initialUrl: String, maxRedirects: Int): HttpURLConnection {
    var currentUrl = initialUrl
    var redirects = 0
    while (redirects <= maxRedirects) {
      val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15_000
        readTimeout = 30_000
        setRequestProperty("User-Agent", "Mizu-Android-Updater")
        setRequestProperty("Accept", "application/octet-stream, */*")
      }
      val code = conn.responseCode
      if (code in 301..303 || code == 307 || code == 308) {
        val loc = conn.getHeaderField("Location")
        conn.disconnect()
        if (loc.isNullOrBlank()) throw IllegalStateException("ลิงก์เปลี่ยนเส้นทางไม่ถูกต้อง")
        currentUrl = URL(URL(currentUrl), loc).toString()
        redirects++
        continue
      }
      return conn
    }
    throw IllegalStateException("เปลี่ยนเส้นทางดาวน์โหลดมากเกินไป")
  }

  private fun isValidApkFile(file: File): Boolean {
    if (!file.exists() || file.length() < MIN_APK_BYTES) return false
    val header = ByteArray(4)
    val read = file.inputStream().use { it.read(header) }
    return read == 4 &&
      header[0] == 0x50.toByte() && // 'P'
      header[1] == 0x4B.toByte() && // 'K'
      header[2] == 0x03.toByte() &&
      header[3] == 0x04.toByte()
  }

  private fun launchInstaller(apkFile: File) {
    val authority = "${reactCtx.packageName}.mizu_updater_provider"
    val apkUri = FileProvider.getUriForFile(reactCtx, authority, apkFile)
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(apkUri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    reactCtx.startActivity(intent)
  }

  // Required by React Native NativeEventEmitter
  @ReactMethod
  fun addListener(eventName: String) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

  companion object {
    private const val MIN_APK_BYTES = 1_000_000L
  }
}
