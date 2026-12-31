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
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class ScaleScannerView(private val reactContext: ReactContext) : FrameLayout(reactContext) {

  private val previewView = PreviewView(reactContext).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    scaleType = PreviewView.ScaleType.FILL_CENTER
    // SurfaceView mode is faster and renders crisper than TextureView on Android
    implementationMode = PreviewView.ImplementationMode.PERFORMANCE
  }

  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  private val mlBusy = AtomicBoolean(false)

  private var cameraProvider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var isBound = false
  private var isActive = true
  private var isTorchOn = false
  private var targetZoom = 1.5f

  // Full-screen scanning (no static focus box!)
  private var roiWidthFrac = 1.0f
  private var roiHeightFrac = 0.86f
  private var roiCenterYFrac = 0.50f

  // High-rate loop: 7-seg decoder runs ~25-30 fps; ML Kit runs concurrently whenever idle
  private val minFrameIntervalMs = 25L
  private val minMlIntervalMs = 110L
  @Volatile
  private var lastFrameMs = 0L
  @Volatile
  private var lastMlDispatchMs = 0L
  @Volatile
  private var lastExposureAdjustMs = 0L
  private var currentExposureIdx = 0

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
    applyZoom()
  }

  fun setRoiWidth(w: Float) {
    roiWidthFrac = w.coerceIn(0.2f, 1.0f)
  }

  fun setRoiHeight(h: Float) {
    roiHeightFrac = h.coerceIn(0.05f, 0.8f)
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

        // Higher analysis resolution keeps crisp 7-segment gaps even from 15-30 cm away
        val resolutionSelector = ResolutionSelector.Builder()
          .setResolutionStrategy(
            ResolutionStrategy(
              Size(1920, 1080),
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

        applyZoom()
        if (isTorchOn) {
          cam.cameraControl.enableTorch(true)
        }

        // Persistent center AF/AE metering locked to the LCD viewfinder box
        previewView.postDelayed({
          focusAt(previewView.width * 0.5f, previewView.height * roiCenterYFrac)
        }, 200)
      } catch (_: Exception) {
      }
    }, ContextCompat.getMainExecutor(reactContext))
  }

  private fun applyZoom() {
    val cam = camera ?: return
    val zState = cam.cameraInfo.zoomState.value
    val minZ = zState?.minZoomRatio ?: 1.0f
    val maxZ = zState?.maxZoomRatio ?: 3.0f
    cam.cameraControl.setZoomRatio(targetZoom.coerceIn(minZ, maxZ))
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
        // Auto-cancel after 4s returns CameraX to smooth continuous autofocus as you move closer/farther
        .setAutoCancelDuration(4, TimeUnit.SECONDS)
        .build()
      cam.cameraControl.startFocusAndMetering(action)
    } catch (_: Exception) {
    }
  }

  private fun adjustExposureIfClipped(roiP95Luma: Int) {
    val cam = camera ?: return
    val now = System.currentTimeMillis()
    if (now - lastExposureAdjustMs < 900L) return
    val exp = cam.cameraInfo.exposureState
    if (!exp.isExposureCompensationSupported) return
    val range = exp.exposureCompensationRange

    var next = currentExposureIdx
    if (roiP95Luma >= 246 && currentExposureIdx > max(range.lower, -4)) {
      // Backlit LCD is blowing out -> step exposure down gently to sharpen dark segments
      next = currentExposureIdx - 1
    } else if (roiP95Luma < 175 && currentExposureIdx < min(range.upper, 0)) {
      // Got darker -> nudge back toward 0 EV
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
  }

  private fun processFrame(imageProxy: ImageProxy) {
    val now = System.currentTimeMillis()
    if (!isActive || now - lastFrameMs < minFrameIntervalMs) {
      imageProxy.close()
      return
    }
    lastFrameMs = now

    val wantMl = (now - lastMlDispatchMs >= minMlIntervalMs) && mlBusy.compareAndSet(false, true)
    val roi = try {
      extractRoiChannels(imageProxy)
    } catch (_: Exception) {
      null
    } finally {
      // Immediately release frame so CameraX stays fast and never backs up
      imageProxy.close()
    }

    if (roi == null) {
      if (wantMl) mlBusy.set(false)
      return
    }

    // Engine 1: Dedicated ultra-fast 7-segment decoder (< 4 ms)
    val res = try {
      SevenSegDecoder.decode(
        roi.r,
        roi.b,
        roi.y,
        roi.w,
        roi.h,
        buildMlKitBitmap = wantMl
      )
    } catch (_: Exception) {
      SevenSegDecoder.DecodeResult(null, 0f, null, 0, 0, roi.w, roi.h, 1f, 0, null, 128)
    }

    adjustExposureIfClipped(res.roiP95Luma)

    if (!res.text.isNullOrBlank()) {
      val screenBox = res.normBox?.let { roiToViewBox(roi, it[0], it[1], it[2], it[3]) }
      emitReading(res.text, "7seg", res.confidence, screenBox)
    }

    // Engine 2: Upgraded ML Kit OCR on the tightly cropped, stroke-closed LCD bitmap
    if (wantMl) {
      val bmp = res.mlKitBitmap
      if (bmp == null) {
        mlBusy.set(false)
        return
      }
      lastMlDispatchMs = now
      val inputImage = InputImage.fromBitmap(bmp, 0)
      recognizer.process(inputImage)
        .addOnSuccessListener { visionText ->
          val (filtered, boxInRoi) = filterTallDigitsWithBox(visionText, res, roi.w, roi.h)
          if (filtered.isNotBlank()) {
            val screenBox = boxInRoi?.let { roiToViewBox(roi, it[0], it[1], it[2], it[3]) }
            emitReading(filtered, "mlkit", 0.85f, screenBox)
          }
        }
        .addOnCompleteListener {
          bmp.recycle()
          mlBusy.set(false)
        }
    }
  }

  private fun roiToViewBox(roi: RoiChannels, l: Float, t: Float, r: Float, b: Float): FloatArray {
    return floatArrayOf(
      (roi.viewX0 + l * roi.viewW).coerceIn(0f, 1f),
      (roi.viewY0 + t * roi.viewH).coerceIn(0f, 1f),
      (roi.viewX0 + r * roi.viewW).coerceIn(0f, 1f),
      (roi.viewY0 + b * roi.viewH).coerceIn(0f, 1f)
    )
  }

  /**
   * Filters ML Kit elements by bounding-box height so only main LCD digits survive,
   * and returns the union bounding box mapped back into normalized ROI coordinates.
   */
  private fun filterTallDigitsWithBox(
    result: Text,
    res: SevenSegDecoder.DecodeResult,
    roiW: Int,
    roiH: Int
  ): Pair<String, FloatArray?> {
    data class BoxText(val left: Int, val top: Int, val right: Int, val bottom: Int, val height: Int, val text: String)
    val items = ArrayList<BoxText>()
    for (block in result.textBlocks) {
      for (line in block.lines) {
        for (el in line.elements) {
          val box = el.boundingBox ?: continue
          val t = el.text.trim()
          if (t.isNotEmpty()) {
            items.add(BoxText(box.left, box.top, box.right, box.bottom, box.height(), t))
          }
        }
      }
    }
    if (items.isEmpty()) return result.text to null
    val maxH = items.maxOf { it.height }
    val minH = (maxH * 0.52f).toInt()
    val kept = items.filter { it.height >= minH }.sortedBy { it.left }
    if (kept.isEmpty()) return result.text to null

    val uL = kept.minOf { it.left }
    val uT = kept.minOf { it.top }
    val uR = kept.maxOf { it.right }
    val uB = kept.maxOf { it.bottom }
    val s = if (res.mlScale > 0f) res.mlScale else 1f
    val rx0 = (res.panelX0 + (uL / s) - res.mlPad) / roiW.toFloat()
    val ry0 = (res.panelY0 + (uT / s) - res.mlPad) / roiH.toFloat()
    val rx1 = (res.panelX0 + (uR / s) - res.mlPad) / roiW.toFloat()
    val ry1 = (res.panelY0 + (uB / s) - res.mlPad) / roiH.toFloat()
    val norm = floatArrayOf(rx0.coerceIn(0f, 1f), ry0.coerceIn(0f, 1f), rx1.coerceIn(0f, 1f), ry1.coerceIn(0f, 1f))
    return kept.joinToString("") { it.text } to norm
  }

  private class RoiChannels(
    val r: IntArray,
    val b: IntArray,
    val y: IntArray,
    val w: Int,
    val h: Int,
    val viewX0: Float,
    val viewY0: Float,
    val viewW: Float,
    val viewH: Float
  )

  /**
   * Extracts upright Y, R, and B planes strictly inside the viewfinder ROI rectangle.
   */
  private fun extractRoiChannels(imageProxy: ImageProxy): RoiChannels? {
    val planes = imageProxy.planes
    if (planes.size < 3) return null
    val yPlane = planes[0]
    val uPlane = planes[1]
    val vPlane = planes[2]

    val yBuf = yPlane.buffer
    val uBuf = uPlane.buffer
    val vBuf = vPlane.buffer

    val yRowStride = yPlane.rowStride
    val yPixStride = yPlane.pixelStride
    val uRowStride = uPlane.rowStride
    val uPixStride = uPlane.pixelStride
    val vRowStride = vPlane.rowStride
    val vPixStride = vPlane.pixelStride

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

    // Store ROI rect in normalized PreviewView coordinates for exact dynamic overlay tracking
    val vx0 = ((boxX0 - visX0) / visW).coerceIn(0f, 1f)
    val vy0 = ((boxY0 - visY0) / visH).coerceIn(0f, 1f)
    val vw = (boxW / visW).coerceIn(0f, 1f)
    val vh = (boxH / visH).coerceIn(0f, 1f)

    // Up to 840px wide when scanning full-screen keeps even small far-away LCDs razor sharp
    val targetW = min(840, boxW.roundToInt()).coerceAtLeast(160)
    val scale = targetW.toFloat() / boxW
    val targetH = (boxH * scale).roundToInt().coerceAtLeast(80)

    val total = targetW * targetH
    val rOut = IntArray(total)
    val bOut = IntArray(total)
    val yOut = IntArray(total)

    val yLim = yBuf.limit()
    val uLim = uBuf.limit()
    val vLim = vBuf.limit()

    for (dy in 0 until targetH) {
      val uy = (boxY0 + dy / scale).toInt().coerceIn(0, uprightH - 1)
      val rowOff = dy * targetW
      for (dx in 0 until targetW) {
        val ux = (boxX0 + dx / scale).toInt().coerceIn(0, uprightW - 1)
        val sx: Int
        val sy: Int
        when (rot) {
          90 -> {
            sx = uy
            sy = srcH - 1 - ux
          }
          180 -> {
            sx = srcW - 1 - ux
            sy = srcH - 1 - uy
          }
          270 -> {
            sx = srcW - 1 - uy
            sy = ux
          }
          else -> {
            sx = ux
            sy = uy
          }
        }
        val yIdx = sy * yRowStride + sx * yPixStride
        val uvx = sx shr 1
        val uvy = sy shr 1
        val uIdx = uvy * uRowStride + uvx * uPixStride
        val vIdx = uvy * vRowStride + uvx * vPixStride

        val yVal = if (yIdx in 0 until yLim) yBuf.get(yIdx).toInt() and 0xFF else 128
        val uVal = if (uIdx in 0 until uLim) (uBuf.get(uIdx).toInt() and 0xFF) - 128 else 0
        val vVal = if (vIdx in 0 until vLim) (vBuf.get(vIdx).toInt() and 0xFF) - 128 else 0

        // Fast integer YUV -> R, B (avoids float overhead)
        val rVal = (yVal + ((1436 * vVal) shr 10)).coerceIn(0, 255)
        val bVal = (yVal + ((1814 * uVal) shr 10)).coerceIn(0, 255)

        val dst = rowOff + dx
        yOut[dst] = yVal
        rOut[dst] = rVal
        bOut[dst] = bVal
      }
    }

    return RoiChannels(rOut, bOut, yOut, targetW, targetH, vx0, vy0, vw, vh)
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
      recognizer.close()
    } catch (_: Exception) {
    }
    analysisExecutor.shutdownNow()
  }
}
