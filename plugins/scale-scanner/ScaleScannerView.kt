package com.mizu.app.scanner

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.util.Size
import android.view.MotionEvent
import android.widget.FrameLayout
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.uimanager.events.RCTEventEmitter
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class ScaleScannerView(private val reactContext: ReactContext) : FrameLayout(reactContext) {

  private val previewView = PreviewView(reactContext).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    scaleType = PreviewView.ScaleType.FILL_CENTER
    implementationMode = PreviewView.ImplementationMode.PERFORMANCE
  }

  private val analysisExecutor = Executors.newSingleThreadExecutor()
  // Two independent ML Kit clients run concurrently:
  // 1. croppedRecognizer -> tight native-res LCD crop (sticky grayscale / stroke-closed binary)
  // 2. rawRecognizer     -> raw full-viewfinder color crop (zero panel-detection dependency + box cross-cueing!)
  private val croppedRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  private val rawRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  private val mlCroppedBusy = AtomicBoolean(false)
  private val mlRawBusy = AtomicBoolean(false)

  private var cameraProvider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var isBound = false
  private var isActive = true
  private var isTorchOn = false
  private var targetZoom = 1.65f
  @Volatile
  private var currentAutoZoom = 1.65f

  // Full-screen scanning (no static focus box!)
  private var roiWidthFrac = 1.0f
  private var roiHeightFrac = 0.88f
  private var roiCenterYFrac = 0.50f

  // Maximum throughput loop: 7-seg (~40 fps), Cropped ML Kit (back-to-back ~20 ms), Raw ML Kit (~60 ms)
  private val minFrameIntervalMs = 16L
  private val minCroppedMlIntervalMs = 20L
  private val minRawMlIntervalMs = 60L
  @Volatile
  private var lastFrameMs = 0L
  @Volatile
  private var lastCroppedMlMs = 0L
  @Volatile
  private var lastRawMlMs = 0L
  @Volatile
  private var lastExposureAdjustMs = 0L
  @Volatile
  private var lastAutoFocusMs = 0L
  @Volatile
  private var lastAutoZoomMs = 0L
  private var lastAfNormX = 0.5f
  private var lastAfNormY = 0.5f
  private var currentExposureIdx = 0

  // Reusable YUV plane scratch buffers (single-threaded on analysisExecutor -> zero per-frame GC!)
  private var yBytes = ByteArray(0)
  private var uBytes = ByteArray(0)
  private var vBytes = ByteArray(0)

  // Temporal panel tracking (shared between 7-seg panel finder & Raw ML Kit cross-cueing)
  @Volatile
  private var trackedUprightRect: FloatArray? = null // [x0, y0, x1, y1] in upright image pixels
  @Volatile
  private var trackedKind: SevenSegDecoder.PanelKind = SevenSegDecoder.PanelKind.FALLBACK
  @Volatile
  private var trackedAtMs = 0L
  private var trackedMissCount = 0

  // Sticky-adaptive ML Kit crop mode: sticks to whichever mode is actively producing readings!
  @Volatile
  private var preferredCropMode = SevenSegDecoder.MlBitmapMode.GRAYSCALE

  init {
    addView(previewView)
    previewView.setOnTouchListener { _, event ->
      if (event.action == MotionEvent.ACTION_UP) {
        focusAt(event.x, event.y)
      }
      true
    }
  }

  fun setActive(active: Boolean) {
    if (isActive == active) return
    isActive = active
    if (active) {
      startCameraIfReady()
    } else {
      stopCamera()
    }
  }

  fun setTorch(enabled: Boolean) {
    isTorchOn = enabled
    camera?.cameraControl?.enableTorch(enabled)
  }

  fun setZoom(zoom: Float) {
    targetZoom = zoom.coerceIn(1.0f, 3.0f)
    currentAutoZoom = targetZoom
    applyZoom(currentAutoZoom)
  }

  fun setRoiWidth(w: Float) {
    roiWidthFrac = w.coerceIn(0.2f, 1.0f)
  }

  fun setRoiHeight(h: Float) {
    roiHeightFrac = h.coerceIn(0.05f, 1.0f)
  }

  fun setRoiCenterY(y: Float) {
    roiCenterYFrac = y.coerceIn(0.1f, 0.9f)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (isActive) {
      startCameraIfReady()
    }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    stopCamera()
  }

  override fun requestLayout() {
    super.requestLayout()
    post {
      measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
      )
      layout(left, top, right, bottom)
    }
  }

  private fun hasCameraPermission(): Boolean {
    return ContextCompat.checkSelfPermission(
      reactContext,
      Manifest.permission.CAMERA
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun startCameraIfReady() {
    if (isBound || !isAttachedToWindow || !isActive || !hasCameraPermission()) return
    val lifecycleOwner = reactContext.currentActivity as? LifecycleOwner ?: return

    val providerFuture = ProcessCameraProvider.getInstance(reactContext)
    providerFuture.addListener({
      try {
        if (!isAttachedToWindow || !isActive || isBound) return@addListener
        val provider = providerFuture.get()
        cameraProvider = provider

        val preview = Preview.Builder()
          .build()
          .also { it.surfaceProvider = previewView.surfaceProvider }

        // Request 1440p (falls back seamlessly to 1080p) so even far-away small LCD digits stay razor sharp!
        val resolutionSelector = ResolutionSelector.Builder()
          .setResolutionStrategy(
            ResolutionStrategy(
              Size(2560, 1440),
              ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
            )
          )
          .build()

        val imageAnalysis = ImageAnalysis.Builder()
          .setResolutionSelector(resolutionSelector)
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .build()
          .also { analysis ->
            analysis.setAnalyzer(analysisExecutor) { imageProxy ->
              processFrame(imageProxy)
            }
          }

        provider.unbindAll()
        val cam = provider.bindToLifecycle(
          lifecycleOwner,
          CameraSelector.DEFAULT_BACK_CAMERA,
          preview,
          imageAnalysis
        )
        camera = cam
        isBound = true
        currentExposureIdx = 0
        currentAutoZoom = targetZoom
        trackedUprightRect = null
        trackedMissCount = 0
        preferredCropMode = SevenSegDecoder.MlBitmapMode.GRAYSCALE

        applyZoom(currentAutoZoom)
        if (isTorchOn) {
          cam.cameraControl.enableTorch(true)
        }

        // Fast initial center AF/AE lock
        previewView.postDelayed({
          focusAt(previewView.width * 0.5f, previewView.height * roiCenterYFrac)
        }, 60)
      } catch (_: Exception) {
      }
    }, ContextCompat.getMainExecutor(reactContext))
  }

  private fun applyZoom(zoom: Float) {
    val cam = camera ?: return
    val zState = cam.cameraInfo.zoomState.value
    val minZ = zState?.minZoomRatio ?: 1.0f
    val maxZ = zState?.maxZoomRatio ?: 3.5f
    cam.cameraControl.setZoomRatio(zoom.coerceIn(minZ, maxZ))
  }

  /**
   * Automatic distance framing: smoothly zooms in if the detected LCD/digits are far away
   * and gently backs off if too close, so the user never needs manual zoom buttons!
   */
  private fun maybeAutoZoom(normViewBox: FloatArray, now: Long) {
    if (now - lastAutoZoomMs < 420L) return
    val boxW = normViewBox[2] - normViewBox[0]
    val boxH = normViewBox[3] - normViewBox[1]
    val nextZoom = when {
      boxW in 0.03f..0.24f && boxH < 0.14f && currentAutoZoom < 2.65f ->
        min(2.65f, currentAutoZoom + 0.38f)
      (boxW > 0.84f || boxH > 0.42f) && currentAutoZoom > 1.15f ->
        max(1.15f, currentAutoZoom - 0.30f)
      else -> return
    }
    if (abs(nextZoom - currentAutoZoom) < 0.05f) return
    currentAutoZoom = nextZoom
    lastAutoZoomMs = now
    // Clear tracked rect briefly so next frame re-locks cleanly at the new zoom scale
    trackedUprightRect = null
    previewView.post { applyZoom(nextZoom) }
  }

  private fun focusAt(x: Float, y: Float) {
    val cam = camera ?: return
    if (previewView.width <= 0 || previewView.height <= 0) return
    try {
      val pt = previewView.meteringPointFactory.createPoint(x, y)
      val action = FocusMeteringAction.Builder(
        pt,
        FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE
      )
        .setAutoCancelDuration(2500, TimeUnit.MILLISECONDS)
        .build()
      cam.cameraControl.startFocusAndMetering(action)
      lastAutoFocusMs = System.currentTimeMillis()
      lastAfNormX = (x / previewView.width.toFloat()).coerceIn(0f, 1f)
      lastAfNormY = (y / previewView.height.toFloat()).coerceIn(0f, 1f)
    } catch (_: Exception) {
    }
  }

  private fun maybeFocusOnPanel(normViewBox: FloatArray, sharpness: Float, now: Long) {
    if (now - lastAutoFocusMs < 1800L) return
    val cx = (normViewBox[0] + normViewBox[2]) * 0.5f
    val cy = (normViewBox[1] + normViewBox[3]) * 0.5f
    val moved = hypot((cx - lastAfNormX).toDouble(), (cy - lastAfNormY).toDouble()).toFloat()
    if (moved > 0.12f || sharpness < 15f) {
      lastAutoFocusMs = now
      previewView.post {
        if (previewView.width > 0 && previewView.height > 0) {
          focusAt(cx * previewView.width, cy * previewView.height)
        }
      }
    }
  }

  private fun adjustExposureIfClipped(panelP95Luma: Int, panelKind: SevenSegDecoder.PanelKind) {
    val cam = camera ?: return
    val now = System.currentTimeMillis()
    if (now - lastExposureAdjustMs < 650L) return
    val exp = cam.cameraInfo.exposureState
    if (!exp.isExposureCompensationSupported) return
    val range = exp.exposureCompensationRange

    var next = currentExposureIdx
    if (panelKind != SevenSegDecoder.PanelKind.INVERTED_DARK &&
      panelP95Luma >= 246 &&
      currentExposureIdx > max(range.lower, -4)
    ) {
      next = currentExposureIdx - 1
    } else if (panelP95Luma < 170 && currentExposureIdx < min(range.upper, 0)) {
      next = currentExposureIdx + 1
    }

    if (next != currentExposureIdx) {
      currentExposureIdx = next
      lastExposureAdjustMs = now
      cam.cameraControl.setExposureCompensationIndex(next)
    }
  }

  private fun stopCamera() {
    try {
      camera?.cameraControl?.enableTorch(false)
      cameraProvider?.unbindAll()
    } catch (_: Exception) {
    }
    camera = null
    isBound = false
    currentExposureIdx = 0
    trackedUprightRect = null
    trackedMissCount = 0
  }

  private class YuvSnapshot(
    val yBytes: ByteArray,
    val uBytes: ByteArray,
    val vBytes: ByteArray,
    val yLen: Int,
    val uLen: Int,
    val vLen: Int,
    val yRowStride: Int,
    val yPixStride: Int,
    val uRowStride: Int,
    val uPixStride: Int,
    val vRowStride: Int,
    val vPixStride: Int,
    val srcW: Int,
    val srcH: Int,
    val rot: Int,
    val uprightW: Int,
    val uprightH: Int,
    val visX0: Float,
    val visY0: Float,
    val visW: Float,
    val visH: Float,
    val roiBoxX0: Float,
    val roiBoxY0: Float,
    val roiBoxW: Float,
    val roiBoxH: Float
  )

  private class CropChannels(
    val r: IntArray,
    val b: IntArray,
    val y: IntArray,
    val w: Int,
    val h: Int,
    val uprightX0: Float,
    val uprightY0: Float,
    val uprightW: Float,
    val uprightH: Float,
    val viewX0: Float,
    val viewY0: Float,
    val viewW: Float,
    val viewH: Float
  )

  private fun snapshotYuv(imageProxy: ImageProxy): YuvSnapshot? {
    val planes = imageProxy.planes
    if (planes.size < 3) return null
    val yPlane = planes[0]
    val uPlane = planes[1]
    val vPlane = planes[2]

    val yBuf = yPlane.buffer
    val uBuf = uPlane.buffer
    val vBuf = vPlane.buffer

    val yLen = yBuf.remaining()
    val uLen = uBuf.remaining()
    val vLen = vBuf.remaining()
    if (yLen <= 0 || uLen <= 0 || vLen <= 0) return null

    if (yBytes.size < yLen) yBytes = ByteArray(yLen)
    if (uBytes.size < uLen) uBytes = ByteArray(uLen)
    if (vBytes.size < vLen) vBytes = ByteArray(vLen)

    yBuf.get(yBytes, 0, yLen)
    uBuf.get(uBytes, 0, uLen)
    vBuf.get(vBytes, 0, vLen)

    val srcW = imageProxy.width
    val srcH = imageProxy.height
    val rot = ((imageProxy.imageInfo.rotationDegrees % 360) + 360) % 360
    val uprightW = if (rot == 90 || rot == 270) srcH else srcW
    val uprightH = if (rot == 90 || rot == 270) srcW else srcH

    val viewW = if (previewView.width > 0) previewView.width.toFloat() else uprightW.toFloat()
    val viewH = if (previewView.height > 0) previewView.height.toFloat() else uprightH.toFloat()
    val viewAspect = viewW / viewH
    val imgAspect = uprightW.toFloat() / uprightH.toFloat()

    val visW: Float
    val visH: Float
    val visX0: Float
    val visY0: Float
    if (imgAspect > viewAspect) {
      visH = uprightH.toFloat()
      visW = visH * viewAspect
      visX0 = (uprightW - visW) * 0.5f
      visY0 = 0f
    } else {
      visW = uprightW.toFloat()
      visH = visW / viewAspect
      visX0 = 0f
      visY0 = (uprightH - visH) * 0.5f
    }

    val padW = if (roiWidthFrac >= 0.99f) 0f else roiWidthFrac * 0.08f
    val padH = if (roiHeightFrac >= 0.99f) 0f else roiHeightFrac * 0.14f
    val boxW = (visW * (roiWidthFrac + padW)).coerceIn(48f, uprightW.toFloat())
    val boxH = (visH * (roiHeightFrac + padH)).coerceIn(32f, uprightH.toFloat())
    val boxX0 = (visX0 + visW * 0.5f - boxW * 0.5f).coerceIn(0f, uprightW - boxW)
    val boxY0 = (visY0 + visH * roiCenterYFrac - boxH * 0.5f).coerceIn(0f, uprightH - boxH)

    return YuvSnapshot(
      yBytes = yBytes,
      uBytes = uBytes,
      vBytes = vBytes,
      yLen = yLen,
      uLen = uLen,
      vLen = vLen,
      yRowStride = yPlane.rowStride,
      yPixStride = yPlane.pixelStride,
      uRowStride = uPlane.rowStride,
      uPixStride = uPlane.pixelStride,
      vRowStride = vPlane.rowStride,
      vPixStride = vPlane.pixelStride,
      srcW = srcW,
      srcH = srcH,
      rot = rot,
      uprightW = uprightW,
      uprightH = uprightH,
      visX0 = visX0,
      visY0 = visY0,
      visW = visW,
      visH = visH,
      roiBoxX0 = boxX0,
      roiBoxY0 = boxY0,
      roiBoxW = boxW,
      roiBoxH = boxH
    )
  }

  private fun extractCrop(
    snap: YuvSnapshot,
    boxX0: Float,
    boxY0: Float,
    boxW: Float,
    boxH: Float,
    maxTargetW: Int
  ): CropChannels {
    val cx0 = boxX0.coerceIn(0f, (snap.uprightW - 16).toFloat())
    val cy0 = boxY0.coerceIn(0f, (snap.uprightH - 16).toFloat())
    val cw = boxW.coerceIn(16f, snap.uprightW - cx0)
    val ch = boxH.coerceIn(16f, snap.uprightH - cy0)

    val targetW = min(maxTargetW, cw.roundToInt()).coerceAtLeast(32)
    val scale = targetW.toFloat() / cw
    val targetH = (ch * scale).roundToInt().coerceAtLeast(24)
    val invScale = 1f / scale

    val total = targetW * targetH
    val rOut = IntArray(total)
    val bOut = IntArray(total)
    val yOut = IntArray(total)

    val yArr = snap.yBytes
    val uArr = snap.uBytes
    val vArr = snap.vBytes
    val yLim = snap.yLen
    val uLim = snap.uLen
    val vLim = snap.vLen
    val yRS = snap.yRowStride
    val yPS = snap.yPixStride
    val uRS = snap.uRowStride
    val uPS = snap.uPixStride
    val vRS = snap.vRowStride
    val vPS = snap.vPixStride
    val srcW = snap.srcW
    val srcH = snap.srcH
    val rot = snap.rot
    val upWMax = snap.uprightW - 1
    val upHMax = snap.uprightH - 1

    val uxTable = IntArray(targetW) { dx -> (cx0 + dx * invScale).toInt().coerceIn(0, upWMax) }

    for (dy in 0 until targetH) {
      val uy = (cy0 + dy * invScale).toInt().coerceIn(0, upHMax)
      val rowOff = dy * targetW
      when (rot) {
        90 -> {
          val sx = uy
          val uvx = sx shr 1
          for (dx in 0 until targetW) {
            val sy = srcH - 1 - uxTable[dx]
            val yIdx = sy * yRS + sx * yPS
            val uvy = sy shr 1
            val uIdx = uvy * uRS + uvx * uPS
            val vIdx = uvy * vRS + uvx * vPS
            val yVal = if (yIdx in 0 until yLim) yArr[yIdx].toInt() and 0xFF else 128
            val uVal = if (uIdx in 0 until uLim) (uArr[uIdx].toInt() and 0xFF) - 128 else 0
            val vVal = if (vIdx in 0 until vLim) (vArr[vIdx].toInt() and 0xFF) - 128 else 0
            val dst = rowOff + dx
            yOut[dst] = yVal
            rOut[dst] = (yVal + ((1436 * vVal) shr 10)).coerceIn(0, 255)
            bOut[dst] = (yVal + ((1814 * uVal) shr 10)).coerceIn(0, 255)
          }
        }
        270 -> {
          val sx = srcW - 1 - uy
          val uvx = sx shr 1
          for (dx in 0 until targetW) {
            val sy = uxTable[dx]
            val yIdx = sy * yRS + sx * yPS
            val uvy = sy shr 1
            val uIdx = uvy * uRS + uvx * uPS
            val vIdx = uvy * vRS + uvx * vPS
            val yVal = if (yIdx in 0 until yLim) yArr[yIdx].toInt() and 0xFF else 128
            val uVal = if (uIdx in 0 until uLim) (uArr[uIdx].toInt() and 0xFF) - 128 else 0
            val vVal = if (vIdx in 0 until vLim) (vArr[vIdx].toInt() and 0xFF) - 128 else 0
            val dst = rowOff + dx
            yOut[dst] = yVal
            rOut[dst] = (yVal + ((1436 * vVal) shr 10)).coerceIn(0, 255)
            bOut[dst] = (yVal + ((1814 * uVal) shr 10)).coerceIn(0, 255)
          }
        }
        180 -> {
          val sy = srcH - 1 - uy
          val uvy = sy shr 1
          val yRow = sy * yRS
          val uRow = uvy * uRS
          val vRow = uvy * vRS
          for (dx in 0 until targetW) {
            val sx = srcW - 1 - uxTable[dx]
            val uvx = sx shr 1
            val yIdx = yRow + sx * yPS
            val uIdx = uRow + uvx * uPS
            val vIdx = vRow + uvx * vPS
            val yVal = if (yIdx in 0 until yLim) yArr[yIdx].toInt() and 0xFF else 128
            val uVal = if (uIdx in 0 until uLim) (uArr[uIdx].toInt() and 0xFF) - 128 else 0
            val vVal = if (vIdx in 0 until vLim) (vArr[vIdx].toInt() and 0xFF) - 128 else 0
            val dst = rowOff + dx
            yOut[dst] = yVal
            rOut[dst] = (yVal + ((1436 * vVal) shr 10)).coerceIn(0, 255)
            bOut[dst] = (yVal + ((1814 * uVal) shr 10)).coerceIn(0, 255)
          }
        }
        else -> {
          val sy = uy
          val uvy = sy shr 1
          val yRow = sy * yRS
          val uRow = uvy * uRS
          val vRow = uvy * vRS
          for (dx in 0 until targetW) {
            val sx = uxTable[dx]
            val uvx = sx shr 1
            val yIdx = yRow + sx * yPS
            val uIdx = uRow + uvx * uPS
            val vIdx = vRow + uvx * vPS
            val yVal = if (yIdx in 0 until yLim) yArr[yIdx].toInt() and 0xFF else 128
            val uVal = if (uIdx in 0 until uLim) (uArr[uIdx].toInt() and 0xFF) - 128 else 0
            val vVal = if (vIdx in 0 until vLim) (vArr[vIdx].toInt() and 0xFF) - 128 else 0
            val dst = rowOff + dx
            yOut[dst] = yVal
            rOut[dst] = (yVal + ((1436 * vVal) shr 10)).coerceIn(0, 255)
            bOut[dst] = (yVal + ((1814 * uVal) shr 10)).coerceIn(0, 255)
          }
        }
      }
    }

    val vx0 = ((cx0 - snap.visX0) / snap.visW).coerceIn(0f, 1f)
    val vy0 = ((cy0 - snap.visY0) / snap.visH).coerceIn(0f, 1f)
    val vw = (cw / snap.visW).coerceIn(0f, 1f)
    val vh = (ch / snap.visH).coerceIn(0f, 1f)
    return CropChannels(rOut, bOut, yOut, targetW, targetH, cx0, cy0, cw, ch, vx0, vy0, vw, vh)
  }

  private fun processFrame(imageProxy: ImageProxy) {
    val now = System.currentTimeMillis()
    if (!isActive || now - lastFrameMs < minFrameIntervalMs) {
      imageProxy.close()
      return
    }
    lastFrameMs = now

    val wantCroppedMl = (now - lastCroppedMlMs >= minCroppedMlIntervalMs) && mlCroppedBusy.compareAndSet(false, true)
    val wantRawMl = (now - lastRawMlMs >= minRawMlIntervalMs) && mlRawBusy.compareAndSet(false, true)

    val snap = try {
      snapshotYuv(imageProxy)
    } catch (_: Exception) {
      null
    } finally {
      imageProxy.close()
    }

    if (snap == null) {
      if (wantCroppedMl) mlCroppedBusy.set(false)
      if (wantRawMl) mlRawBusy.set(false)
      return
    }

    // Engine 3 (Concurrent Raw Full-Viewfinder ML Kit): runs completely independently of LCD panel detection!
    // Reads ANY display type/color/angle directly from crisp full-center camera image & cross-cues tracked box!
    if (wantRawMl) {
      val rawW = snap.roiBoxW * 0.90f
      val rawH = snap.roiBoxH * 0.68f
      val rawX0 = snap.roiBoxX0 + (snap.roiBoxW - rawW) * 0.5f
      val rawY0 = snap.roiBoxY0 + (snap.roiBoxH - rawH) * 0.5f
      val rawCrop = extractCrop(snap, rawX0, rawY0, rawW, rawH, maxTargetW = 760)
      val rawBmp = try {
        SevenSegDecoder.buildRawContrastBitmap(rawCrop.r, rawCrop.b, rawCrop.y, rawCrop.w, rawCrop.h)
      } catch (_: Exception) {
        null
      }
      if (rawBmp != null) {
        lastRawMlMs = now
        val input = InputImage.fromBitmap(rawBmp, 0)
        rawRecognizer.process(input)
          .addOnSuccessListener { visionText ->
            val mlRes = filterBestNumericLineInBitmap(visionText, rawCrop.w, rawCrop.h, 0, 0, 1f, 0)
            if (mlRes.text.isNotBlank()) {
              val screenBox = mlRes.boxInCrop?.let { cropToViewBox(rawCrop, it[0], it[1], it[2], it[3]) }
              if (screenBox != null) {
                maybeAutoZoom(screenBox, System.currentTimeMillis())
                maybeFocusOnPanel(screenBox, 16f, System.currentTimeMillis())
              }
              // Cross-cue: seed tracked upright rect from Raw ML Kit's detected digits so 7-seg & Cropped ML Kit lock on!
              val b = mlRes.boxInCrop
              if (b != null && (trackedUprightRect == null || System.currentTimeMillis() - trackedAtMs > 280L)) {
                val ux0 = rawCrop.uprightX0 + b[0] * rawCrop.uprightW
                val uy0 = rawCrop.uprightY0 + b[1] * rawCrop.uprightH
                val ux1 = rawCrop.uprightX0 + b[2] * rawCrop.uprightW
                val uy1 = rawCrop.uprightY0 + b[3] * rawCrop.uprightH
                if (ux1 - ux0 >= 24f && uy1 - uy0 >= 14f) {
                  trackedUprightRect = floatArrayOf(ux0, uy0, ux1, uy1)
                  trackedKind = SevenSegDecoder.PanelKind.FALLBACK
                  trackedAtMs = System.currentTimeMillis()
                }
              }
              emitReading(mlRes.text, "mlkit_raw", mlRes.confidence, screenBox)
            }
          }
          .addOnCompleteListener {
            rawBmp.recycle()
            mlRawBusy.set(false)
          }
      } else {
        mlRawBusy.set(false)
      }
    }

    val cropMlMode = if (wantCroppedMl) preferredCropMode else SevenSegDecoder.MlBitmapMode.NONE

    var fineCrop: CropChannels? = null
    var res: SevenSegDecoder.DecodeResult? = null

    // Fast path: temporal panel tracking directly at 1:1 native resolution
    val tracked = trackedUprightRect
    if (tracked != null && now - trackedAtMs <= 650L) {
      val tw = tracked[2] - tracked[0]
      val th = tracked[3] - tracked[1]
      // Generous padding so glare at LCD edges never clips first/last digit
      val padX = max(24f, tw * 0.22f)
      val padY = max(18f, th * 0.28f)
      val crop = extractCrop(
        snap,
        tracked[0] - padX,
        tracked[1] - padY,
        tw + padX * 2f,
        th + padY * 2f,
        maxTargetW = 680
      )
      val hint = if (trackedKind == SevenSegDecoder.PanelKind.FALLBACK) null else trackedKind
      val decoded = safeDecode(crop, cropMlMode, hint)
      if (!decoded.text.isNullOrBlank() || (hint != null && decoded.panelKind == hint && decoded.sharpness >= 11f)) {
        fineCrop = crop
        res = decoded
        trackedMissCount = 0
        if (!decoded.text.isNullOrBlank()) {
          updateTrackedPanel(crop, decoded, now)
        }
      } else if (hint == null && wantCroppedMl && decoded.mlKitBitmap != null) {
        // Tracked via Raw ML Kit cross-cue -> keep crop for Cropped ML Kit verification!
        fineCrop = crop
        res = decoded
        trackedMissCount++
        if (trackedMissCount >= 3) {
          trackedUprightRect = null
          trackedMissCount = 0
        }
      } else {
        decoded.mlKitBitmap?.recycle()
        trackedMissCount++
        if (trackedMissCount >= 2) {
          trackedUprightRect = null
          trackedMissCount = 0
        }
      }
    }

    // Stage 1 -> Stage 2 coarse-to-fine scan at crisp 360px coarse width (spots far-away LCDs immediately!)
    if (res == null || fineCrop == null) {
      val coarse = extractCrop(
        snap,
        snap.roiBoxX0,
        snap.roiBoxY0,
        snap.roiBoxW,
        snap.roiBoxH,
        maxTargetW = 360
      )
      val panelRect = try {
        SevenSegDecoder.locatePanel(coarse.r, coarse.b, coarse.y, coarse.w, coarse.h)
      } catch (_: Exception) {
        null
      }

      if (panelRect != null) {
        val sx = coarse.uprightW / coarse.w.toFloat()
        val sy = coarse.uprightH / coarse.h.toFloat()
        val px0 = coarse.uprightX0 + panelRect.x0 * sx
        val py0 = coarse.uprightY0 + panelRect.y0 * sy
        val pw = panelRect.w * sx
        val ph = panelRect.h * sy
        val padX = max(24f, pw * 0.20f)
        val padY = max(18f, ph * 0.26f)

        val crop = extractCrop(
          snap,
          px0 - padX,
          py0 - padY,
          pw + padX * 2f,
          ph + padY * 2f,
          maxTargetW = 680
        )
        val decoded = safeDecode(crop, cropMlMode, panelRect.kind)
        fineCrop = crop
        res = decoded
        updateTrackedPanel(crop, decoded, now)

        // Drive auto-zoom immediately when a far-away LCD panel is spotted!
        val panelScreenBox = cropToViewBox(
          crop,
          decoded.panelX0.toFloat() / crop.w.toFloat(),
          decoded.panelY0.toFloat() / crop.h.toFloat(),
          (decoded.panelX0 + decoded.panelW).toFloat() / crop.w.toFloat(),
          (decoded.panelY0 + decoded.panelH).toFloat() / crop.h.toFloat()
        )
        maybeAutoZoom(panelScreenBox, now)
      } else {
        // No panel found: Engine 3 (Raw ML Kit) is already scanning full center view; release cropped slot cleanly
        if (wantCroppedMl) mlCroppedBusy.set(false)
        return
      }
    }

    val activeCrop = fineCrop
    val activeRes = res
    adjustExposureIfClipped(activeRes.panelP95Luma, activeRes.panelKind)

    // Engine 1 emission: Dedicated 7-Segment Decoder
    if (!activeRes.text.isNullOrBlank() && activeRes.sharpness >= 7.5f) {
      val screenBox = activeRes.normBox?.let { cropToViewBox(activeCrop, it[0], it[1], it[2], it[3]) }
      if (screenBox != null) {
        maybeAutoZoom(screenBox, now)
        maybeFocusOnPanel(screenBox, activeRes.sharpness, now)
      }
      emitReading(activeRes.text, "7seg", activeRes.confidence, screenBox)
    }

    // Engine 2 emission: Sticky-Adaptive Cropped LCD ML Kit
    if (wantCroppedMl) {
      val bmp = activeRes.mlKitBitmap
      if (bmp == null) {
        mlCroppedBusy.set(false)
        return
      }
      val usedMode = cropMlMode
      lastCroppedMlMs = now
      val inputImage = InputImage.fromBitmap(bmp, 0)
      croppedRecognizer.process(inputImage)
        .addOnSuccessListener { visionText ->
          val mlRes = filterBestNumericLineInBitmap(
            visionText,
            activeCrop.w,
            activeCrop.h,
            activeRes.panelX0,
            activeRes.panelY0,
            activeRes.mlScale,
            activeRes.mlPad
          )
          if (mlRes.text.isNotBlank()) {
            // Sticky: stay on the winning preprocessing mode for maximum speed!
            preferredCropMode = usedMode
            val screenBox = mlRes.boxInCrop?.let { cropToViewBox(activeCrop, it[0], it[1], it[2], it[3]) }
            if (screenBox != null) {
              maybeAutoZoom(screenBox, System.currentTimeMillis())
            }
            emitReading(mlRes.text, "mlkit", mlRes.confidence, screenBox)
          } else {
            // Missed -> immediately flip to the complementary mode on the very next frame!
            preferredCropMode = if (usedMode == SevenSegDecoder.MlBitmapMode.GRAYSCALE) {
              SevenSegDecoder.MlBitmapMode.CLOSED_BINARY
            } else {
              SevenSegDecoder.MlBitmapMode.GRAYSCALE
            }
          }
        }
        .addOnFailureListener {
          preferredCropMode = if (usedMode == SevenSegDecoder.MlBitmapMode.GRAYSCALE) {
            SevenSegDecoder.MlBitmapMode.CLOSED_BINARY
          } else {
            SevenSegDecoder.MlBitmapMode.GRAYSCALE
          }
        }
        .addOnCompleteListener {
          bmp.recycle()
          mlCroppedBusy.set(false)
        }
    }
  }

  private fun safeDecode(
    crop: CropChannels,
    mlMode: SevenSegDecoder.MlBitmapMode,
    hintKind: SevenSegDecoder.PanelKind?
  ): SevenSegDecoder.DecodeResult {
    return try {
      SevenSegDecoder.decode(
        crop.r,
        crop.b,
        crop.y,
        crop.w,
        crop.h,
        mlMode = mlMode,
        panelHintKind = hintKind
      )
    } catch (_: Exception) {
      SevenSegDecoder.DecodeResult(
        null, 0f, null, 0, 0, crop.w, crop.h,
        SevenSegDecoder.PanelKind.FALLBACK, 1f, 0, null, 128, 0f
      )
    }
  }

  private fun updateTrackedPanel(crop: CropChannels, res: SevenSegDecoder.DecodeResult, now: Long) {
    if (res.panelKind == SevenSegDecoder.PanelKind.FALLBACK) return
    val sx = crop.uprightW / crop.w.toFloat()
    val sy = crop.uprightH / crop.h.toFloat()
    val nx0 = crop.uprightX0 + res.panelX0 * sx
    val ny0 = crop.uprightY0 + res.panelY0 * sy
    val nx1 = nx0 + res.panelW * sx
    val ny1 = ny0 + res.panelH * sy
    if (nx1 - nx0 < 24f || ny1 - ny0 < 14f) return

    val prev = trackedUprightRect
    trackedUprightRect = if (prev != null && now - trackedAtMs < 400L) {
      floatArrayOf(
        prev[0] * 0.35f + nx0 * 0.65f,
        prev[1] * 0.35f + ny0 * 0.65f,
        prev[2] * 0.35f + nx1 * 0.65f,
        prev[3] * 0.35f + ny1 * 0.65f
      )
    } else {
      floatArrayOf(nx0, ny0, nx1, ny1)
    }
    trackedKind = res.panelKind
    trackedAtMs = now
  }

  private fun cropToViewBox(crop: CropChannels, l: Float, t: Float, r: Float, b: Float): FloatArray {
    return floatArrayOf(
      (crop.viewX0 + l * crop.viewW).coerceIn(0f, 1f),
      (crop.viewY0 + t * crop.viewH).coerceIn(0f, 1f),
      (crop.viewX0 + r * crop.viewW).coerceIn(0f, 1f),
      (crop.viewY0 + b * crop.viewH).coerceIn(0f, 1f)
    )
  }

  private data class MlLineResult(val text: String, val confidence: Float, val boxInCrop: FloatArray?)

  /**
   * Groups ML Kit elements into horizontal lines, rejects brand/unit/spec lines,
   * selects the single tallest numeric line, and maps ONLY its numeric elements' bounding box back.
   */
  private fun filterBestNumericLineInBitmap(
    result: Text,
    cropW: Int,
    cropH: Int,
    panelX0: Int,
    panelY0: Int,
    mlScale: Float,
    mlPad: Int
  ): MlLineResult {
    data class BoxEl(
      val left: Int,
      val top: Int,
      val right: Int,
      val bottom: Int,
      val height: Int,
      val text: String
    ) {
      val cy get() = (top + bottom) * 0.5f
    }

    val allEls = ArrayList<BoxEl>()
    for (block in result.textBlocks) {
      for (line in block.lines) {
        for (el in line.elements) {
          val box = el.boundingBox ?: continue
          val t = el.text.trim()
          if (t.isNotEmpty()) {
            allEls.add(BoxEl(box.left, box.top, box.right, box.bottom, max(1, box.height()), t))
          }
        }
      }
    }
    if (allEls.isEmpty()) return MlLineResult("", 0f, null)

    val sortedByY = allEls.sortedBy { it.cy }
    val rows = ArrayList<MutableList<BoxEl>>()
    for (el in sortedByY) {
      var placed = false
      for (row in rows) {
        val refCy = row.map { it.cy }.average().toFloat()
        val refH = row.maxOf { it.height }.toFloat()
        if (abs(el.cy - refCy) <= max(refH, el.height.toFloat()) * 0.52f) {
          row.add(el)
          placed = true
          break
        }
      }
      if (!placed) rows.add(mutableListOf(el))
    }

    val specWords = Regex("(?i)\\b(max|min|unit|tare|zero|pcs|simplus|tanita|dretec|hario|timemore|d=)\\b")
    var bestText = ""
    var bestConf = 0f
    var bestEls: List<BoxEl>? = null
    var bestScore = -1f

    for (row in rows) {
      row.sortBy { it.left }
      val rowFull = row.joinToString(" ") { it.text }
      if (specWords.containsMatchIn(rowFull) && rowFull.contains('/')) continue

      val numericEls = row.filter { el -> el.text.any { it.isDigit() } }
      if (numericEls.isEmpty()) continue

      val maxH = numericEls.maxOf { it.height }
      val minH = (maxH * 0.46f).toInt()

      val kept = ArrayList<BoxEl>(row.size)
      for (el in row) {
        val t = el.text
        val isUnit = t.equals("g", true) || t.equals("gr", true) || t.equals("oz", true) ||
          t.equals("ml", true) || t.equals("lb", true) || t.equals("kg", true) || t.equals("tare", true)
        if (isUnit) continue
        val isDot = (t == "." || t == ",") && el.bottom >= numericEls.maxOf { it.bottom } - maxH * 0.35f
        val isMinus = t == "-" && el.cy in (numericEls.minOf { it.top }.toFloat())..(numericEls.maxOf { it.bottom }.toFloat())
        if (isDot || isMinus || (el.height >= minH && hasNumericChars(t))) {
          kept.add(el)
        }
      }
      if (kept.isEmpty()) continue

      val sb = StringBuilder()
      for (i in kept.indices) {
        if (i > 0) {
          val prev = kept[i - 1]
          val cur = kept[i]
          val gap = cur.left - prev.right
          val isTightPunct = cur.text == "." || cur.text == "," || prev.text == "." || prev.text == "," || prev.text == "-"
          if (!isTightPunct && gap > maxH * 0.52f) {
            sb.append(' ')
          }
        }
        sb.append(kept[i].text)
      }
      val candidate = sb.toString().trim()
      val digitCount = candidate.count { it.isDigit() }
      if (digitCount == 0) continue

      val nonSpaceLen = candidate.count { !it.isWhitespace() && it != '.' && it != ',' && it != '-' }
      val digitRatio = if (nonSpaceLen > 0) digitCount.toFloat() / nonSpaceLen.toFloat() else 0f
      if (digitRatio < 0.5f) continue

      val medH = kept.map { it.height }.sorted()[kept.size / 2].toFloat()
      val pureBonus = if (digitRatio >= 0.99f) 1.35f else 0.85f
      val score = medH.pow(1.4f) * digitRatio * pureBonus * min(1.3f, 0.85f + digitCount * 0.12f)
      if (score > bestScore) {
        bestScore = score
        bestText = candidate
        bestConf = if (digitRatio >= 0.99f) 0.92f else 0.78f
        bestEls = kept
      }
    }

    val chosen = bestEls ?: return MlLineResult("", 0f, null)
    val uL = chosen.minOf { it.left }
    val uT = chosen.minOf { it.top }
    val uR = chosen.maxOf { it.right }
    val uB = chosen.maxOf { it.bottom }
    val s = if (mlScale > 0f) mlScale else 1f
    val rx0 = (panelX0 + (uL / s) - mlPad) / cropW.toFloat()
    val ry0 = (panelY0 + (uT / s) - mlPad) / cropH.toFloat()
    val rx1 = (panelX0 + (uR / s) - mlPad) / cropW.toFloat()
    val ry1 = (panelY0 + (uB / s) - mlPad) / cropH.toFloat()
    val norm = floatArrayOf(
      rx0.coerceIn(0f, 1f),
      ry0.coerceIn(0f, 1f),
      rx1.coerceIn(0f, 1f),
      ry1.coerceIn(0f, 1f)
    )
    return MlLineResult(bestText, bestConf, norm)
  }

  private fun hasNumericChars(s: String): Boolean {
    for (ch in s) {
      if (ch.isDigit() || ch == '.' || ch == ',' || ch == '-' ||
        ch == 'O' || ch == 'o' || ch == 'I' || ch == 'l' || ch == 'S' || ch == 'B' || ch == 'Z'
      ) {
        return true
      }
    }
    return false
  }

  private fun emitReading(text: String, source: String, confidence: Float, box: FloatArray?) {
    val event = Arguments.createMap().apply {
      putString("text", text)
      putString("source", source)
      putDouble("confidence", confidence.toDouble())
      if (box != null && box.size == 4) {
        val bMap = Arguments.createMap().apply {
          putDouble("x", box[0].toDouble())
          putDouble("y", box[1].toDouble())
          putDouble("w", (box[2] - box[0]).coerceAtLeast(0.01f).toDouble())
          putDouble("h", (box[3] - box[1]).coerceAtLeast(0.01f).toDouble())
        }
        putMap("box", bMap)
      }
    }
    reactContext
      .getJSModule(RCTEventEmitter::class.java)
      .receiveEvent(id, "topScaleText", event)
  }

  fun cleanup() {
    stopCamera()
    try {
      croppedRecognizer.close()
    } catch (_: Exception) {
    }
    try {
      rawRecognizer.close()
    } catch (_: Exception) {
    }
    analysisExecutor.shutdownNow()
  }
}
