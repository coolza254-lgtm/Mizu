package com.mizu.app.scanner

import android.graphics.Bitmap
import android.graphics.Color
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.tan

/**
 * High-precision, ultra-fast pure-Kotlin 7-segment LCD/LED decoder.
 *
 * Supports:
 * - Cyan/blue backlit LCDs (ON) & slate-blue reflective LCDs (OFF), unified under uneven lighting
 * - 2D connected-component LCD detection (rejects tall blue water bottles & cluttered backgrounds)
 * - Inverted dark-background LCDs & glowing white/red/green/blue LED displays
 * - Neutral grey / greenish / white reflective LCDs (via gradient-strip detection)
 * - Decimal points (0.1g / 0.01g scales), negative sign detection, touching-digit splitting
 * - Hybrid binary + soft-contrast non-overlapping segment scoring + interior hole checks
 * - Independent grayscale & deskewed morphologically-closed bitmaps for dual-engine ML Kit fusion
 */
object SevenSegDecoder {

  enum class PanelKind {
    BRIGHT_BLUE,
    SLATE_BLUE,
    INVERTED_DARK,
    NEUTRAL_LCD,
    FALLBACK,
  }

  enum class MlBitmapMode {
    NONE,
    GRAYSCALE,
    CLOSED_BINARY,
  }

  data class PanelRect(
    val x0: Int,
    val y0: Int,
    val x1: Int,
    val y1: Int,
    val kind: PanelKind
  ) {
    val w get() = x1 - x0 + 1
    val h get() = y1 - y0 + 1
  }

  data class DecodeResult(
    val text: String?,
    val confidence: Float,
    /** Normalized [0..1] digit bounding box inside the input crop (left, top, right, bottom). */
    val normBox: FloatArray?,
    /** Exact panel rectangle inside the input crop (used to map ML Kit boxes back to screen). */
    val panelX0: Int,
    val panelY0: Int,
    val panelW: Int,
    val panelH: Int,
    val panelKind: PanelKind,
    /** Scale factor applied when creating mlKitBitmap (padded by mlPad px). */
    val mlScale: Float,
    val mlPad: Int,
    /** Tightly cropped, deskewed bitmap (grayscale or stroke-closed) for ML Kit fusion. */
    val mlKitBitmap: Bitmap?,
    /** 95th percentile luma of the LCD panel (used to drive dynamic exposure compensation). */
    val panelP95Luma: Int,
    /** Fast edge sharpness metric on the LCD panel (low values indicate motion blur). */
    val sharpness: Float
  )

  private data class Template(val digit: Char, val vec: FloatArray)

  // Segment order: [A:top, B:top-right, C:bottom-right, D:bottom, E:bottom-left, F:top-left, G:middle]
  private val TEMPLATES = arrayOf(
    Template('0', floatArrayOf(1f, 1f, 1f, 1f, 1f, 1f, 0f)),
    Template('1', floatArrayOf(0f, 1f, 1f, 0f, 0f, 0f, 0f)),
    Template('2', floatArrayOf(1f, 1f, 0f, 1f, 1f, 0f, 1f)),
    Template('3', floatArrayOf(1f, 1f, 1f, 1f, 0f, 0f, 1f)),
    Template('4', floatArrayOf(0f, 1f, 1f, 0f, 0f, 1f, 1f)),
    Template('5', floatArrayOf(1f, 0f, 1f, 1f, 0f, 1f, 1f)),
    Template('6', floatArrayOf(1f, 0f, 1f, 1f, 1f, 1f, 1f)),
    Template('6', floatArrayOf(0f, 0f, 1f, 1f, 1f, 1f, 1f)), // 6 without top bar
    Template('7', floatArrayOf(1f, 1f, 1f, 0f, 0f, 0f, 0f)),
    Template('7', floatArrayOf(1f, 1f, 1f, 0f, 0f, 1f, 0f)), // 7 with top-left hook
    Template('8', floatArrayOf(1f, 1f, 1f, 1f, 1f, 1f, 1f)),
    Template('9', floatArrayOf(1f, 1f, 1f, 1f, 0f, 1f, 1f)),
    Template('9', floatArrayOf(1f, 1f, 1f, 0f, 0f, 1f, 1f)), // 9 without bottom bar
  )

  private data class RectI(val x0: Int, val y0: Int, val x1: Int, val y1: Int) {
    val w get() = x1 - x0 + 1
    val h get() = y1 - y0 + 1
  }

  private data class PanelCrop(
    val rect: RectI,
    val mask: BooleanArray,
    val kind: PanelKind,
    val ch: IntArray,
    val isInverted: Boolean
  )

  private data class BinarizeResult(
    val mask: BooleanArray,
    val contrast: FloatArray,
    val p99Diff: Int
  )

  private data class Cluster(val x0: Int, val x1: Int, val y0: Int, val y1: Int)

  private data class SegmentedRow(
    val digits: List<Cluster>,
    val dotAfterIndex: Int?,
    val isNegative: Boolean,
    val rowH: Int
  )

  /**
   * Stage-1 ultra-fast coarse LCD/LED panel locator (< 1.5 ms on 280x380 frames).
   * Uses 2x-subsampled 2D connected components so vertical objects like blue water bottles
   * never swallow or hijack a horizontal LCD panel.
   */
  fun locatePanel(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    w: Int,
    h: Int
  ): PanelRect? {
    if (w < 40 || h < 30) return null
    val step = if (w >= 460 || h >= 560) 2 else 1
    val sw = w / step
    val sh = h / step
    val total = sw * sh
    if (total < 200) return null

    val brightBlueMask = BooleanArray(total)
    val slateBlueMask = BooleanArray(total)
    val darkMask = BooleanArray(total)
    var brightBlueCnt = 0
    var slateBlueCnt = 0
    var darkCnt = 0

    for (sy in 0 until sh) {
      val srcRow = (sy * step) * w
      val dstRow = sy * sw
      for (sx in 0 until sw) {
        val si = srcRow + sx * step
        val r = rCh[si]
        val b = bCh[si]
        val y = yCh[si]
        val blueness = b - r
        // Pass 1A: Glowing cyan/blue-white backlit LCD (cleanly ignores cool-white scale body & unlit slate panels)
        if (blueness > 32 && b > 180) {
          brightBlueMask[dstRow + sx] = true
          brightBlueCnt++
        }
        // Pass 1B: Slate-blue / unlit blue LCD (y < 195 excludes bright white plastic bezel!)
        if (blueness > 14 && b > 65 && y < 195) {
          slateBlueMask[dstRow + sx] = true
          slateBlueCnt++
        }
        if (y < 85) {
          darkMask[dstRow + sx] = true
          darkCnt++
        }
      }
    }

    val minBluePixels = (total * 0.0012f).toInt().coerceAtLeast(32)

    // Pass 1A: Bright backlit blue/cyan LCD (highest priority & razor-sharp edges)
    if (brightBlueCnt >= minBluePixels) {
      val rect = findBestComponentRect(brightBlueMask, sw, sh, minFill = 0.42f, minAspect = 1.15f, maxAspect = 8.0f)
      if (rect != null) {
        val fullRect = scaleRectUp(rect, step, w, h)
        return PanelRect(fullRect.x0, fullRect.y0, fullRect.x1, fullRect.y1, PanelKind.BRIGHT_BLUE)
      }
    }

    // Pass 1B: Slate-blue / backlight-OFF LCD (also handles uneven shading across unlit LCD)
    if (slateBlueCnt >= minBluePixels) {
      val rect = findBestComponentRect(slateBlueMask, sw, sh, minFill = 0.40f, minAspect = 1.15f, maxAspect = 8.0f)
      if (rect != null) {
        val fullRect = scaleRectUp(rect, step, w, h)
        return PanelRect(fullRect.x0, fullRect.y0, fullRect.x1, fullRect.y1, PanelKind.SLATE_BLUE)
      }
    }

    // Pass 2: Inverted dark LCD / glowing LED display (bright digits trapped INSIDE a dark panel)
    if (darkCnt >= minBluePixels) {
      val invRect = findInvertedLedRect(rCh, bCh, yCh, w, h, darkMask, sw, sh, step)
      if (invRect != null) {
        return PanelRect(invRect.x0, invRect.y0, invRect.x1, invRect.y1, PanelKind.INVERTED_DARK)
      }
    }

    // Pass 3: Neutral grey / greenish / white reflective LCD via horizontal gradient strip
    val neutralRect = findNeutralLcdRect(yCh, w, h, step)
    if (neutralRect != null) {
      return PanelRect(neutralRect.x0, neutralRect.y0, neutralRect.x1, neutralRect.y1, PanelKind.NEUTRAL_LCD)
    }

    return null
  }

  /**
   * Full 7-segment decode on an upright ROI or native-resolution panel crop.
   * When [panelHintKind] is provided, the input is assumed to already be cropped close to the LCD.
   */
  fun decode(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    width: Int,
    height: Int,
    mlMode: MlBitmapMode = MlBitmapMode.NONE,
    panelHintKind: PanelKind? = null
  ): DecodeResult {
    val total = width * height
    if (total <= 0 || width < 20 || height < 14) {
      return DecodeResult(null, 0f, null, 0, 0, width, height, PanelKind.FALLBACK, 1f, 0, null, 128, 0f)
    }

    // 1. Refine LCD panel crop & pick optimal contrast channel
    val crop = findLcdPanel(rCh, bCh, yCh, width, height, panelHintKind)
    val pw = crop.rect.w
    val ph = crop.rect.h
    if (pw < 20 || ph < 14) {
      return DecodeResult(null, 0f, null, 0, 0, width, height, crop.kind, 1f, 0, null, 128, 0f)
    }

    val panel = FloatArray(pw * ph)
    val yHist = IntArray(256)
    val px0 = crop.rect.x0
    val py0 = crop.rect.y0
    for (py in 0 until ph) {
      val srcRow = (py0 + py) * width + px0
      val dstRow = py * pw
      for (px in 0 until pw) {
        val srcIdx = srcRow + px
        panel[dstRow + px] = crop.ch[srcIdx].toFloat()
        yHist[yCh[srcIdx].coerceIn(0, 255)]++
      }
    }
    val panelP95 = percentileFromHist(yHist, pw * ph, 0.95f)
    val sharpness = computeSharpness(panel, pw, ph)

    // 2. Masked adaptive local background binarization + continuous contrast map
    val bin = adaptiveBinarize(panel, crop.mask, pw, ph, crop.kind, crop.isInverted)
    val mask = bin.mask
    val contrast = bin.contrast

    // 3. Find main digit row (ignores bezel borders & tiny unit labels)
    val row = findDigitRow(mask, pw, ph)
    var slant = 0f
    var decodedText: String? = null
    var decodedConf = 0f
    var normBox: FloatArray? = null

    if (row != null) {
      val ry0 = row.first
      val ry1 = row.second
      val rh = ry1 - ry0 + 1
      if (rh >= 10) {
        val subMask = BooleanArray(pw * rh)
        val subContrast = FloatArray(pw * rh)
        System.arraycopy(mask, ry0 * pw, subMask, 0, pw * rh)
        System.arraycopy(contrast, ry0 * pw, subContrast, 0, pw * rh)

        // 4. Two-pass italic slant estimation (-10°..+14°, 0.5° precision) & joint deskew
        slant = estimateSlant(subMask, pw, rh)
        val (deskewedMask, deskewedContrast) = deskewPair(subMask, subContrast, pw, rh, slant)

        // 5. Smart column segmentation (decimal points, negative sign, split touching digits)
        val segRow = segmentDigits(deskewedMask, pw, rh)
        if (segRow != null && segRow.digits.isNotEmpty() && segRow.digits.size <= 6 && segRow.rowH >= 10) {
          val cols = segRow.digits
          val rowH = segRow.rowH
          val sb = StringBuilder(cols.size + 2)
          if (segRow.isNegative) sb.append('-')

          var minConf = 1f
          var sumConf = 0f
          var allValid = true

          for (idx in cols.indices) {
            val c = cols[idx]
            val bw = c.x1 - c.x0 + 1
            val bh = c.y1 - c.y0 + 1
            val res = decodeDigit(deskewedMask, deskewedContrast, pw, c.x0, c.y0, bw, bh, rowH)
            if (res == null) {
              allValid = false
              break
            }
            sb.append(res.first)
            if (segRow.dotAfterIndex == idx) sb.append('.')
            if (res.second < minConf) minConf = res.second
            sumConf += res.second
          }

          if (allValid && cols.isNotEmpty()) {
            val meanConf = sumConf / cols.size.toFloat()
            val contrastFactor = ((bin.p99Diff - 10f) / 28f).coerceIn(0.65f, 1.0f)
            val sharpFactor = if (sharpness < 10f) 0.78f else 1.0f
            decodedConf = ((minConf * 0.70f + meanConf * 0.30f) * contrastFactor * sharpFactor).coerceIn(0f, 1f)
            decodedText = sb.toString()

            val bx0 = (px0 + cols.minOf { it.x0 }).toFloat() / width.toFloat()
            val bx1 = (px0 + cols.maxOf { it.x1 } + 1).toFloat() / width.toFloat()
            val by0 = (py0 + ry0 + cols.minOf { it.y0 }).toFloat() / height.toFloat()
            val by1 = (py0 + ry0 + cols.maxOf { it.y1 } + 1).toFloat() / height.toFloat()
            normBox = floatArrayOf(
              bx0.coerceIn(0f, 1f),
              by0.coerceIn(0f, 1f),
              bx1.coerceIn(0f, 1f),
              by1.coerceIn(0f, 1f)
            )
          }
        }
      }
    }

    // 6. Build requested ML Kit bitmap (independent grayscale OR deskewed stroke-closed binary)
    val mlPad = 14
    val rawOutH = ph + mlPad * 2
    val mlScale = if (rawOutH < 128) 128f / rawOutH.toFloat() else 1f
    val mlBitmap = when (mlMode) {
      MlBitmapMode.NONE -> null
      MlBitmapMode.GRAYSCALE -> buildGrayscaleMlKitBitmap(panel, pw, ph, mlPad, crop.isInverted, slant)
      MlBitmapMode.CLOSED_BINARY -> buildClosedMlKitBitmap(panel, mask, pw, ph, mlPad, crop.isInverted, slant)
    }

    return DecodeResult(
      text = decodedText,
      confidence = decodedConf,
      normBox = normBox,
      panelX0 = px0,
      panelY0 = py0,
      panelW = pw,
      panelH = ph,
      panelKind = crop.kind,
      mlScale = mlScale,
      mlPad = mlPad,
      mlKitBitmap = mlBitmap,
      panelP95Luma = panelP95,
      sharpness = sharpness
    )
  }

  private fun computeSharpness(panel: FloatArray, w: Int, h: Int): Float {
    if (w < 6 || h < 6) return 0f
    var sum = 0f
    var maxGrad = 0f
    var cnt = 0
    val stepY = max(1, h / 24)
    val stepX = max(1, w / 48)
    var y = 1
    while (y < h - 1) {
      val off = y * w
      var x = 1
      while (x < w - 1) {
        val g = abs(panel[off + x + 1] - panel[off + x - 1])
        if (g > 12f) {
          sum += g
          cnt++
        }
        if (g > maxGrad) maxGrad = g
        x += stepX
      }
      y += stepY
    }
    if (cnt == 0) return maxGrad * 0.25f
    return (sum / cnt.toFloat()) * 0.6f + maxGrad * 0.4f
  }

  private fun findLcdPanel(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    w: Int,
    h: Int,
    hintKind: PanelKind?
  ): PanelCrop {
    val total = w * h

    // Fast path when Stage 1 already identified an inverted dark panel
    if (hintKind == PanelKind.INVERTED_DARK) {
      val maxCh = IntArray(total) { i -> max(yCh[i], max(rCh[i], bCh[i])) }
      val darkMask = BooleanArray(total) { i -> yCh[i] < 92 }
      val interior = fillRowSpans(darkMask, w, h)
      val rect = findBestComponentRect(interior, w, h, minFill = 0.45f, minAspect = 1.05f, maxAspect = 8.5f)
      if (rect != null) {
        val inset = insetRect(rect, 0.02f, 0.02f)
        return PanelCrop(inset, sliceMask(interior, w, inset), PanelKind.INVERTED_DARK, maxCh, true)
      }
      return PanelCrop(RectI(0, 0, w - 1, h - 1), BooleanArray(total) { true }, PanelKind.INVERTED_DARK, maxCh, true)
    }

    // Tiered blue LCD refinement: bright backlit first (ignores cool white plastic bezel!), then slate-blue OFF
    var brightBlueCnt = 0
    var slateBlueCnt = 0
    for (i in 0 until total) {
      val blueness = bCh[i] - rCh[i]
      if (blueness > 32 && bCh[i] > 180) brightBlueCnt++
      if (blueness > 14 && bCh[i] > 65 && yCh[i] < 195) slateBlueCnt++
    }
    val minBlue = if (hintKind == PanelKind.BRIGHT_BLUE || hintKind == PanelKind.SLATE_BLUE) {
      (total * 0.06f).toInt()
    } else {
      (total * 0.0015f).toInt().coerceAtLeast(60)
    }

    val tryBrightFirst = hintKind != PanelKind.SLATE_BLUE
    if (tryBrightFirst && brightBlueCnt >= minBlue) {
      val mask = BooleanArray(total) { i -> (bCh[i] - rCh[i] > 32) && (bCh[i] > 180) }
      val step = if (w >= 260 || h >= 260) 2 else 1
      val sw = w / step
      val sh = h / step
      val subMask = if (step == 1) mask else BooleanArray(sw * sh) { idx ->
        val sy = idx / sw
        val sx = idx - sy * sw
        mask[(sy * step) * w + sx * step]
      }
      val subRect = findBestComponentRect(subMask, sw, sh, minFill = 0.40f, minAspect = 1.08f, maxAspect = 8.5f)
      if (subRect != null) {
        val fullRect = scaleRectUp(subRect, step, w, h)
        val inset = insetRect(fullRect, 0.025f, 0.06f)
        return PanelCrop(inset, sliceMask(mask, w, inset), PanelKind.BRIGHT_BLUE, rCh, false)
      }
    }

    if (slateBlueCnt >= minBlue) {
      val mask = BooleanArray(total) { i -> (bCh[i] - rCh[i] > 14) && (bCh[i] > 65) && (yCh[i] < 195) }
      val step = if (w >= 260 || h >= 260) 2 else 1
      val sw = w / step
      val sh = h / step
      val subMask = if (step == 1) mask else BooleanArray(sw * sh) { idx ->
        val sy = idx / sw
        val sx = idx - sy * sw
        mask[(sy * step) * w + sx * step]
      }
      val subRect = findBestComponentRect(subMask, sw, sh, minFill = 0.38f, minAspect = 1.08f, maxAspect = 8.5f)
      if (subRect != null) {
        val fullRect = scaleRectUp(subRect, step, w, h)
        val inset = insetRect(fullRect, 0.025f, 0.06f)
        return PanelCrop(inset, sliceMask(mask, w, inset), PanelKind.SLATE_BLUE, rCh, false)
      }
    }

    // Check inverted dark LCD / glowing LED panel
    if (hintKind == null) {
      val step = if (w >= 180 || h >= 180) 2 else 1
      val sw = w / step
      val sh = h / step
      val darkMask = BooleanArray(sw * sh) { idx ->
        val sy = idx / sw
        val sx = idx - sy * sw
        yCh[(sy * step) * w + sx * step] < 85
      }
      val invRect = findInvertedLedRect(rCh, bCh, yCh, w, h, darkMask, sw, sh, step)
      if (invRect != null) {
        val maxCh = IntArray(total) { i -> max(yCh[i], max(rCh[i], bCh[i])) }
        val inset = insetRect(invRect, 0.02f, 0.02f)
        return PanelCrop(inset, BooleanArray(inset.w * inset.h) { true }, PanelKind.INVERTED_DARK, maxCh, true)
      }
    }

    // Neutral grey/green/white LCD
    if (hintKind == PanelKind.NEUTRAL_LCD) {
      val inset = insetRect(RectI(0, 0, w - 1, h - 1), 0.02f, 0.02f)
      return PanelCrop(inset, BooleanArray(inset.w * inset.h) { true }, PanelKind.NEUTRAL_LCD, yCh, false)
    }

    val neutralRect = findNeutralLcdRect(yCh, w, h, if (w >= 200 || h >= 200) 2 else 1)
    if (neutralRect != null) {
      val inset = insetRect(neutralRect, 0.02f, 0.02f)
      return PanelCrop(inset, BooleanArray(inset.w * inset.h) { true }, PanelKind.NEUTRAL_LCD, yCh, false)
    }

    // Last resort: check if crop itself looks inverted (mostly dark with bright strokes)
    val hist = IntArray(256)
    for (i in 0 until total) hist[yCh[i].coerceIn(0, 255)]++
    val p25 = percentileFromHist(hist, total, 0.25f)
    val p65 = percentileFromHist(hist, total, 0.65f)
    val p97 = percentileFromHist(hist, total, 0.97f)
    if (p65 < 72 && (p97 - p25) >= 65) {
      val maxCh = IntArray(total) { i -> max(yCh[i], max(rCh[i], bCh[i])) }
      return PanelCrop(RectI(0, 0, w - 1, h - 1), BooleanArray(total) { true }, PanelKind.INVERTED_DARK, maxCh, true)
    }

    return PanelCrop(RectI(0, 0, w - 1, h - 1), BooleanArray(total) { true }, PanelKind.FALLBACK, yCh, false)
  }

  /**
   * Fast iterative BFS 2D connected-component finder for horizontal LCD rectangles.
   * Cleanly separates a horizontal LCD from a tall vertical blue water bottle on the same rows!
   */
  private fun findBestComponentRect(
    mask: BooleanArray,
    w: Int,
    h: Int,
    minFill: Float,
    minAspect: Float,
    maxAspect: Float
  ): RectI? {
    val total = w * h
    val visited = BooleanArray(total)
    val queue = IntArray(total)
    val minW = max(10, (w * 0.045f).toInt())
    val minH = max(6, (h * 0.022f).toInt())

    var bestRect: RectI? = null
    var bestScore = -1f

    for (start in 0 until total) {
      if (!mask[start] || visited[start]) continue
      visited[start] = true
      var head = 0
      var tail = 0
      queue[tail++] = start

      var x0 = start % w
      var x1 = x0
      var y0 = start / w
      var y1 = y0
      var count = 0

      while (head < tail) {
        val cur = queue[head++]
        count++
        val cy = cur / w
        val cx = cur - cy * w
        if (cx < x0) x0 = cx
        if (cx > x1) x1 = cx
        if (cy < y0) y0 = cy
        if (cy > y1) y1 = cy

        // 4-connected neighbors
        if (cx > 0) {
          val n = cur - 1
          if (mask[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cx + 1 < w) {
          val n = cur + 1
          if (mask[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cy > 0) {
          val n = cur - w
          if (mask[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cy + 1 < h) {
          val n = cur + w
          if (mask[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
      }

      val rw = x1 - x0 + 1
      val rh = y1 - y0 + 1
      if (rw < minW || rh < minH) continue
      val aspect = rw.toFloat() / rh.toFloat()
      if (aspect < minAspect || aspect > maxAspect) continue

      val area = rw * rh
      val fill = count.toFloat() / area.toFloat()
      if (fill < minFill) continue

      val aspectScore = when {
        aspect in 1.55f..5.2f -> 1.30f
        aspect in 1.25f..6.5f -> 1.00f
        else -> 0.72f
      }
      val score = area.toFloat() * fill * aspectScore
      if (score > bestScore) {
        bestScore = score
        bestRect = RectI(x0, y0, x1, y1)
      }
    }
    return bestRect
  }

  /**
   * Locates a dark rectangular display containing bright glowing LED/inverted-LCD strokes.
   * Uses 2D connected components on the row-filled dark panel interior so a bright table outside
   * the black scale bezel NEVER pollutes the glowing-digit mask!
   */
  private fun findInvertedLedRect(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    w: Int,
    h: Int,
    darkMaskSub: BooleanArray,
    sw: Int,
    sh: Int,
    step: Int
  ): RectI? {
    // Fill horizontal spans inside darkMaskSub so glowing digits trapped inside a dark panel belong to the panel!
    val filledDark = fillRowSpans(darkMaskSub, sw, sh)
    val total = sw * sh
    val visited = BooleanArray(total)
    val queue = IntArray(total)
    val minW = max(10, (sw * 0.08f).toInt())
    val minH = max(6, (sh * 0.04f).toInt())

    var bestRect: RectI? = null
    var bestScore = -1f

    for (start in 0 until total) {
      if (!filledDark[start] || visited[start]) continue
      visited[start] = true
      var head = 0
      var tail = 0
      queue[tail++] = start

      var x0 = start % sw
      var x1 = x0
      var y0 = start / sw
      var y1 = y0
      var count = 0

      while (head < tail) {
        val cur = queue[head++]
        count++
        val cy = cur / sw
        val cx = cur - cy * sw
        if (cx < x0) x0 = cx
        if (cx > x1) x1 = cx
        if (cy < y0) y0 = cy
        if (cy > y1) y1 = cy

        if (cx > 0) {
          val n = cur - 1
          if (filledDark[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cx + 1 < sw) {
          val n = cur + 1
          if (filledDark[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cy > 0) {
          val n = cur - sw
          if (filledDark[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
        if (cy + 1 < sh) {
          val n = cur + sw
          if (filledDark[n] && !visited[n]) { visited[n] = true; queue[tail++] = n }
        }
      }

      val rw = x1 - x0 + 1
      val rh = y1 - y0 + 1
      if (rw < minW || rh < minH) continue
      val aspect = rw.toFloat() / rh.toFloat()
      if (aspect < 1.10f || aspect > 8.0f) continue
      val area = rw * rh
      val fill = count.toFloat() / area.toFloat()
      if (fill < 0.45f) continue

      // Verify this dark rectangle actually has a dark background/border AND bright glowing strokes inside
      // (prevents dark digits on a light grey LCD from being mistaken for an inverted LED panel!)
      val full = scaleRectUp(RectI(x0, y0, x1, y1), step, w, h)
      val ix = max(2, full.w / 16)
      val iy = max(2, full.h / 12)
      var borderDark = 0
      var borderTotal = 0
      for (px in full.x0..full.x1 step step) {
        if (yCh[full.y0 * w + px] < 92) borderDark++
        if (yCh[full.y1 * w + px] < 92) borderDark++
        borderTotal += 2
      }
      for (py in full.y0..full.y1 step step) {
        if (yCh[py * w + full.x0] < 92) borderDark++
        if (yCh[py * w + full.x1] < 92) borderDark++
        borderTotal += 2
      }
      if (borderTotal == 0 || borderDark.toFloat() / borderTotal.toFloat() < 0.65f) continue

      var darkPix = 0
      var glowPix = 0
      var sampled = 0
      for (py in (full.y0 + iy)..(full.y1 - iy) step step) {
        val off = py * w
        for (px in (full.x0 + ix)..(full.x1 - ix) step step) {
          val idx = off + px
          val maxC = max(yCh[idx], max(rCh[idx], bCh[idx]))
          if (maxC >= 145) glowPix++
          else if (yCh[idx] < 85) darkPix++
          sampled++
        }
      }
      if (sampled < 20) continue
      val darkRatio = darkPix.toFloat() / sampled.toFloat()
      val glowRatio = glowPix.toFloat() / sampled.toFloat()
      if (darkRatio < 0.55f || glowRatio < 0.02f || glowRatio > 0.42f) continue

      val score = glowPix.toFloat() * darkRatio * fill
      if (score > bestScore) {
        bestScore = score
        bestRect = full
      }
    }
    return bestRect
  }

  /**
   * Locates a neutral grey/greenish/white reflective LCD panel (dark digits on medium/light background)
   * on a subsampled grid by detecting a clean horizontal strip with sharp vertical stroke edges.
   */
  private fun findNeutralLcdRect(yCh: IntArray, w: Int, h: Int, step: Int): RectI? {
    val sw = w / step
    val sh = h / step
    if (sw < 30 || sh < 20) return null

    val edgeRowCnt = IntArray(sh)
    val edgeMask = BooleanArray(sw * sh)

    for (sy in 1 until sh - 1) {
      val srcRow = (sy * step) * w
      val dstRow = sy * sw
      var cnt = 0
      for (sx in 1 until sw - 1) {
        val x = sx * step
        val g = abs(yCh[srcRow + min(w - 1, x + 1)] - yCh[srcRow + max(0, x - 1)])
        if (g >= 24) {
          edgeMask[dstRow + sx] = true
          cnt++
        }
      }
      edgeRowCnt[sy] = cnt
    }

    val minRowEdges = max(3, (sw * 0.02f).toInt())
    val maxRowEdges = (sw * 0.45f).toInt()
    val goodRows = ArrayList<Int>(sh)
    for (sy in 1 until sh - 1) {
      if (edgeRowCnt[sy] in minRowEdges..maxRowEdges) goodRows.add(sy)
    }
    if (goodRows.size < 6) return null

    val rowRuns = allRuns(goodRows, max(2, sh / 45))
    var bestRect: RectI? = null
    var bestScore = -1f

    for ((y0, y1) in rowRuns) {
      val rh = y1 - y0 + 1
      if (rh < max(6, (sh * 0.045f).toInt()) || rh > (sh * 0.72f).toInt()) continue

      val goodCols = ArrayList<Int>(sw)
      for (sx in 1 until sw - 1) {
        var c = 0
        for (sy in y0..y1) if (edgeMask[sy * sw + sx]) c++
        if (c >= max(2, (rh * 0.14f).toInt())) goodCols.add(sx)
      }
      if (goodCols.size < 6) continue

      val colRuns = allRuns(goodCols, max(6, (rh * 0.85f).toInt()))
      for ((x0, x1) in colRuns) {
        val rw = x1 - x0 + 1
        val aspect = rw.toFloat() / rh.toFloat()
        if (aspect < 0.85f || aspect > 6.5f) continue

        val padX = max(4, (rh * 0.25f).toInt())
        val padY = max(3, (rh * 0.22f).toInt())
        val rx0 = max(0, x0 - padX)
        val rx1 = min(sw - 1, x1 + padX)
        val ry0 = max(0, y0 - padY)
        val ry1 = min(sh - 1, y1 + padY)

        val hist = IntArray(256)
        var area = 0
        var edges = 0
        for (sy in ry0..ry1) {
          val srcRow = (sy * step) * w
          val eRow = sy * sw
          for (sx in rx0..rx1) {
            hist[yCh[srcRow + sx * step].coerceIn(0, 255)]++
            if (edgeMask[eRow + sx]) edges++
            area++
          }
        }
        val p05 = percentileFromHist(hist, area, 0.05f)
        val p75 = percentileFromHist(hist, area, 0.75f)
        val p92 = percentileFromHist(hist, area, 0.92f)
        if (p75 < 85 || (p75 - p05) < 32 || (p92 - p75) > 48) continue

        val edgeDensity = edges.toFloat() / area.toFloat()
        if (edgeDensity < 0.02f || edgeDensity > 0.45f) continue

        val score = (p75 - p05).toFloat() * edges.toFloat() / max(10f, (p92 - p75).toFloat() + 10f)
        if (score > bestScore) {
          bestScore = score
          bestRect = scaleRectUp(RectI(rx0, ry0, rx1, ry1), step, w, h)
        }
      }
    }
    return bestRect
  }

  private fun scaleRectUp(r: RectI, step: Int, w: Int, h: Int): RectI {
    if (step <= 1) return r
    return RectI(
      (r.x0 * step).coerceIn(0, w - 1),
      (r.y0 * step).coerceIn(0, h - 1),
      (r.x1 * step + step - 1).coerceIn(0, w - 1),
      (r.y1 * step + step - 1).coerceIn(0, h - 1)
    )
  }

  private fun insetRect(r: RectI, fracX: Float, fracY: Float): RectI {
    val ix = max(1, (r.w * fracX).toInt())
    val iy = max(1, (r.h * fracY).toInt())
    val nx0 = min(r.x1, r.x0 + ix)
    val nx1 = max(min(r.x1, nx0 + 1), r.x1 - ix)
    val ny0 = min(r.y1, r.y0 + iy)
    val ny1 = max(min(r.y1, ny0 + 1), r.y1 - iy)
    return RectI(nx0, ny0, nx1, ny1)
  }

  private fun sliceMask(src: BooleanArray, srcW: Int, r: RectI): BooleanArray {
    val out = BooleanArray(r.w * r.h)
    for (y in 0 until r.h) {
      System.arraycopy(src, (r.y0 + y) * srcW + r.x0, out, y * r.w, r.w)
    }
    return out
  }

  private fun fillRowSpans(pm: BooleanArray, w: Int, h: Int): BooleanArray {
    val out = BooleanArray(w * h)
    for (y in 0 until h) {
      val off = y * w
      var xL = -1
      var xR = -1
      for (x in 0 until w) {
        if (pm[off + x]) {
          xL = x
          break
        }
      }
      if (xL == -1) continue
      for (x in w - 1 downTo xL) {
        if (pm[off + x]) {
          xR = x
          break
        }
      }
      if (xR > xL) {
        for (x in xL..xR) out[off + x] = true
      }
    }
    return out
  }

  private fun erodeMask(m: BooleanArray, w: Int, h: Int, k: Int): BooleanArray {
    var cur = m
    for (step in 0 until k) {
      val nxt = cur.copyOf()
      for (y in 0 until h) {
        val off = y * w
        for (x in 0 until w) {
          if (!cur[off + x]) continue
          if (y == 0 || y == h - 1 || x == 0 || x == w - 1) {
            nxt[off + x] = false
          } else if (!cur[off - w + x] || !cur[off + w + x] || !cur[off + x - 1] || !cur[off + x + 1]) {
            nxt[off + x] = false
          }
        }
      }
      cur = nxt
    }
    return cur
  }

  private fun adaptiveBinarize(
    panel: FloatArray,
    pmask: BooleanArray,
    w: Int,
    h: Int,
    kind: PanelKind,
    isInverted: Boolean
  ): BinarizeResult {
    val filled = fillRowSpans(pmask, w, h)
    val erodeSteps = if (min(w, h) >= 36) 2 else 1
    var inner = if (kind == PanelKind.BRIGHT_BLUE || kind == PanelKind.SLATE_BLUE) {
      erodeMask(filled, w, h, erodeSteps)
    } else {
      filled
    }

    var innerCount = 0
    for (b in inner) if (b) innerCount++
    if (innerCount < panel.size * 0.20f) {
      inner = filled
      innerCount = 0
      for (b in inner) if (b) innerCount++
    }
    if (innerCount < panel.size * 0.15f) {
      inner = BooleanArray(w * h) { true }
    }

    val hist = IntArray(256)
    var gCnt = 0
    for (i in panel.indices) {
      if (inner[i]) {
        hist[panel[i].toInt().coerceIn(0, 255)]++
        gCnt++
      }
    }
    val bgPercentile = if (isInverted) 0.22f else 0.78f
    val cellBgPercentile = if (isInverted) 0.18f else 0.82f
    val globalBg = if (gCnt > 0) percentileFromHist(hist, gCnt, bgPercentile).toFloat() else (if (isInverted) 30f else 150f)

    // Keep background grid cells larger than a single digit (2 rows x 2..4 cols) so smooth lighting
    // gradients are removed WITHOUT hollowing out thick strokes or solid blobs!
    val gy = 2
    val gx = max(2, min(4, w / 65))
    val bh = (h + gy - 1) / gy
    val bw = (w + gx - 1) / gx
    val grid = FloatArray(gy * gx) { globalBg }

    for (r in 0 until gy) {
      val ry0 = r * bh
      val ry1 = min(h, (r + 1) * bh)
      for (c in 0 until gx) {
        val cx0 = c * bw
        val cx1 = min(w, (c + 1) * bw)
        hist.fill(0)
        var cnt = 0
        for (y in ry0 until ry1) {
          val rowOff = y * w
          for (x in cx0 until cx1) {
            if (inner[rowOff + x]) {
              hist[panel[rowOff + x].toInt().coerceIn(0, 255)]++
              cnt++
            }
          }
        }
        if (cnt >= 16) {
          grid[r * gx + c] = percentileFromHist(hist, cnt, cellBgPercentile).toFloat()
        }
      }
    }

    val diff = FloatArray(w * h)
    val diffHist = IntArray(256)
    var diffCnt = 0
    val invH = if (gy > 1) (gy - 1).toFloat() / max(1, h - 1).toFloat() else 0f
    val invW = if (gx > 1) (gx - 1).toFloat() / max(1, w - 1).toFloat() else 0f

    for (y in 0 until h) {
      val gyf = y * invH
      val r0 = gyf.toInt().coerceIn(0, gy - 1)
      val r1 = min(gy - 1, r0 + 1)
      val fy = gyf - r0
      val oneMinusFy = 1f - fy
      val rowOff = y * w
      val gRow0 = r0 * gx
      val gRow1 = r1 * gx
      for (x in 0 until w) {
        val idx = rowOff + x
        if (!inner[idx]) continue
        val gxf = x * invW
        val c0 = gxf.toInt().coerceIn(0, gx - 1)
        val c1 = min(gx - 1, c0 + 1)
        val fx = gxf - c0

        val v00 = grid[gRow0 + c0]
        val v01 = grid[gRow0 + c1]
        val v10 = grid[gRow1 + c0]
        val v11 = grid[gRow1 + c1]
        val bg = (v00 + (v01 - v00) * fx) * oneMinusFy + (v10 + (v11 - v10) * fx) * fy
        val d = if (isInverted) panel[idx] - bg else bg - panel[idx]
        diff[idx] = d
        diffHist[d.toInt().coerceIn(0, 255)]++
        diffCnt++
      }
    }

    val mask = BooleanArray(w * h)
    val contrast = FloatArray(w * h)
    if (diffCnt == 0) return BinarizeResult(mask, contrast, 0)
    val p99 = percentileFromHist(diffHist, diffCnt, 0.99f)
    if (p99 < 11) return BinarizeResult(mask, contrast, p99)

    val frac = when (kind) {
      PanelKind.BRIGHT_BLUE -> 0.40f
      PanelKind.INVERTED_DARK -> 0.42f
      else -> 0.43f
    }
    val thr = max(9.5f, p99 * frac)
    val invP99 = 1f / p99.toFloat()
    for (i in mask.indices) {
      if (inner[i]) {
        val d = diff[i]
        if (d > thr) mask[i] = true
        if (d > 0f) contrast[i] = (d * invP99).coerceIn(0f, 1f)
      }
    }

    // Light 1-pixel isolated speckle removal (preserves 2px strokes, kills sensor salt-and-pepper noise)
    val denoised = mask.copyOf()
    for (y in 1 until h - 1) {
      val off = y * w
      for (x in 1 until w - 1) {
        if (!mask[off + x]) continue
        var n = 0
        if (mask[off - w + x - 1]) n++
        if (mask[off - w + x]) n++
        if (mask[off - w + x + 1]) n++
        if (mask[off + x - 1]) n++
        if (mask[off + x + 1]) n++
        if (mask[off + w + x - 1]) n++
        if (mask[off + w + x]) n++
        if (mask[off + w + x + 1]) n++
        if (n < 2) denoised[off + x] = false
      }
    }

    // Strip shallow recessed-bezel shadow strips glued to the very top/bottom margin of blue LCD panels
    if (kind == PanelKind.BRIGHT_BLUE || kind == PanelKind.SLATE_BLUE) {
      val topBand = max(4, (h * 0.12f).toInt())
      val botBand = h - 1 - topBand
      val maxBezelH = max(5, (h * 0.14f).toInt())
      val visited = BooleanArray(w * h)
      val queue = IntArray(w * h)
      val comp = IntArray(w * h)
      for (start in denoised.indices) {
        if (!denoised[start] || visited[start]) continue
        visited[start] = true
        var head = 0
        var tail = 0
        queue[tail++] = start
        var cLen = 0
        var cy0 = start / w
        var cy1 = cy0
        var touchesInnerEdge = false

        while (head < tail) {
          val cur = queue[head++]
          comp[cLen++] = cur
          val cy = cur / w
          val cx = cur - cy * w
          if (cy < cy0) cy0 = cy
          if (cy > cy1) cy1 = cy
          if (
            cy <= 2 || cy >= h - 3 ||
            !inner[(cy - 1) * w + cx] || !inner[(cy + 1) * w + cx]
          ) {
            touchesInnerEdge = true
          }
          if (cx > 0 && denoised[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; queue[tail++] = cur - 1 }
          if (cx + 1 < w && denoised[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; queue[tail++] = cur + 1 }
          if (cy > 0 && denoised[cur - w] && !visited[cur - w]) { visited[cur - w] = true; queue[tail++] = cur - w }
          if (cy + 1 < h && denoised[cur + w] && !visited[cur + w]) { visited[cur + w] = true; queue[tail++] = cur + w }
        }

        val compH = cy1 - cy0 + 1
        val inOuterVerticalMargin = (cy1 <= topBand) || (cy0 >= botBand)
        if (touchesInnerEdge && inOuterVerticalMargin && compH <= maxBezelH) {
          for (i in 0 until cLen) denoised[comp[i]] = false
        }
      }
    }

    return BinarizeResult(denoised, contrast, p99)
  }

  private fun findDigitRow(mask: BooleanArray, w: Int, h: Int): Pair<Int, Int>? {
    val minSum = max(2, (w * 0.012f).toInt())
    val maxSum = (w * 0.82f).toInt()
    val rowSums = IntArray(h)
    val good = ArrayList<Int>(h)
    for (y in 0 until h) {
      val off = y * w
      var s = 0
      for (x in 0 until w) if (mask[off + x]) s++
      rowSums[y] = s
      if (s in minSum..maxSum) good.add(y)
    }
    if (good.isEmpty()) return null

    val runs = allRuns(good, max(3, (h * 0.05f).toInt()))
    val minH = max(12, (h * 0.24f).toInt())
    var bestRun: Pair<Int, Int>? = null
    var bestScore = -1f

    for (run in runs) {
      val rh = run.second - run.first + 1
      if (rh < minH) continue
      var avgFill = 0f
      for (y in run.first..run.second) avgFill += rowSums[y].toFloat() / w.toFloat()
      avgFill /= rh.toFloat()
      val borderPenalty = if ((run.first == 0 || run.second == h - 1) && avgFill > 0.68f) 0.4f else 1.0f
      val cy = (run.first + run.second) * 0.5f / h.toFloat()
      val centerBonus = 1.15f - abs(cy - 0.5f) * 0.4f
      val score = rh.toFloat() * borderPenalty * centerBonus
      if (score > bestScore) {
        bestScore = score
        bestRun = run
      }
    }
    return bestRun
  }

  /**
   * Two-pass italic slant estimator (-10°..+14° at 0.5° resolution).
   * Subsamples when dense so execution stays under 0.3 ms even on 1080p crops.
   */
  private fun estimateSlant(sub: BooleanArray, w: Int, h: Int): Float {
    val maxPts = 2400
    val xs = IntArray(min(sub.size, maxPts + 16))
    val ys = IntArray(min(sub.size, maxPts + 16))

    var totalOn = 0
    for (b in sub) if (b) totalOn++
    if (totalOn < 20) return 0f

    val stride = max(1, totalOn / maxPts)
    var seen = 0
    var count = 0
    for (y in 0 until h) {
      val off = y * w
      for (x in 0 until w) {
        if (sub[off + x]) {
          if (seen % stride == 0 && count < xs.size) {
            xs[count] = x
            ys[count] = y
            count++
          }
          seen++
        }
      }
    }

    val cy = h * 0.5f
    val hist = IntArray(w)

    fun evalAngle(deg: Float): Double {
      val s = tan(deg * PI / 180.0).toFloat()
      hist.fill(0)
      for (i in 0 until count) {
        val nx = (xs[i] + s * (ys[i] - cy)).roundToInt()
        if (nx in 0 until w) hist[nx]++
      }
      var score = 0.0
      for (x in 0 until w) {
        val v = hist[x].toDouble()
        score += v * v
      }
      return score
    }

    var bestDeg = 0f
    var bestScore = -1.0
    var deg = -10f
    while (deg <= 14.01f) {
      val sc = evalAngle(deg)
      if (sc > bestScore) {
        bestScore = sc
        bestDeg = deg
      }
      deg += 2f
    }

    var fine = bestDeg - 1.5f
    val fineEnd = bestDeg + 1.51f
    while (fine <= fineEnd) {
      val sc = evalAngle(fine)
      if (sc > bestScore) {
        bestScore = sc
        bestDeg = fine
      }
      fine += 0.5f
    }

    return tan(bestDeg * PI / 180.0).toFloat()
  }

  private fun deskewPair(
    subMask: BooleanArray,
    subContrast: FloatArray,
    w: Int,
    h: Int,
    slant: Float
  ): Pair<BooleanArray, FloatArray> {
    if (abs(slant) < 0.004f) return subMask to subContrast
    val outMask = BooleanArray(w * h)
    val outContrast = FloatArray(w * h)
    val cy = h * 0.5f
    for (y in 0 until h) {
      val shift = (slant * (y - cy)).roundToInt()
      val rowOff = y * w
      for (x in 0 until w) {
        val dx = x + shift
        if (dx in 0 until w) {
          outMask[rowOff + dx] = subMask[rowOff + x]
          outContrast[rowOff + dx] = subContrast[rowOff + x]
        }
      }
    }
    return outMask to outContrast
  }

  private fun segmentDigits(deskewed: BooleanArray, w: Int, h: Int): SegmentedRow? {
    val colCounts = IntArray(w)
    for (x in 0 until w) {
      var s = 0
      for (y in 0 until h) if (deskewed[y * w + x]) s++
      colCounts[x] = s
    }

    val colMin = if (h >= 28) max(2, (h * 0.045f).toInt()) else max(1, (h * 0.025f).toInt())
    val raw = ArrayList<Pair<Int, Int>>()
    var start = -1
    for (x in 0 until w) {
      val on = colCounts[x] >= colMin
      if (on && start == -1) {
        start = x
      } else if (!on && start != -1) {
        raw.add(start to (x - 1))
        start = -1
      }
    }
    if (start != -1) raw.add(start to (w - 1))
    if (raw.isEmpty()) return null

    fun boundsOf(x0: Int, x1: Int): Cluster? {
      var cy0 = h
      var cy1 = -1
      for (y in 0 until h) {
        val off = y * w
        for (x in x0..x1) {
          if (deskewed[off + x]) {
            if (y < cy0) cy0 = y
            if (y > cy1) cy1 = y
            break
          }
        }
      }
      return if (cy1 >= cy0) Cluster(x0, x1, cy0, cy1) else null
    }

    val rawClusters = ArrayList<Cluster>(raw.size)
    for ((x0, x1) in raw) {
      boundsOf(x0, x1)?.let { rawClusters.add(it) }
    }
    if (rawClusters.isEmpty()) return null

    val dotCandidates = ArrayList<Cluster>()
    val minusCandidates = ArrayList<Cluster>()
    val minSpeckH = max(3, (h * 0.14f).toInt())
    val minSpeckW = max(4, (h * 0.08f).toInt())
    val nonSpeck = ArrayList<Cluster>(rawClusters.size)

    for (c in rawClusters) {
      val cw = c.x1 - c.x0 + 1
      val ch = c.y1 - c.y0 + 1
      val centerY = (c.y0 + c.y1) * 0.5f

      val isDot =
        cw in 2..max(3, (h * 0.24f).toInt()) &&
          ch in 2..max(3, (h * 0.26f).toInt()) &&
          c.y0 >= (h * 0.62f).toInt() &&
          c.y1 >= (h * 0.72f).toInt() &&
          cw <= ch * 2.2f && ch <= cw * 2.4f
      if (isDot) {
        dotCandidates.add(c)
        continue
      }

      val isMinus =
        cw >= max(4, (h * 0.16f).toInt()) &&
          ch <= max(3, (h * 0.22f).toInt()) &&
          cw >= ch * 1.6f &&
          centerY in (h * 0.36f)..(h * 0.64f)
      if (isMinus) {
        minusCandidates.add(c)
        continue
      }

      if (ch >= minSpeckH || cw >= minSpeckW) {
        nonSpeck.add(c)
      }
    }
    if (nonSpeck.isEmpty()) return null

    val maxGap = max(2, (h * 0.07f).toInt())
    val maxCombW = (h * 0.70f).toInt()
    val merged = ArrayList<Cluster>(nonSpeck.size)
    for (seg in nonSpeck) {
      if (merged.isEmpty()) {
        merged.add(seg)
      } else {
        val prev = merged.last()
        val gap = seg.x0 - prev.x1 - 1
        val combW = seg.x1 - prev.x0 + 1
        val prevH = prev.y1 - prev.y0 + 1
        val segH = seg.y1 - seg.y0 + 1
        val bothFullHeight = prevH >= (h * 0.80f).toInt() && segH >= (h * 0.80f).toInt()
        val prevIsNarrowBar = (prev.x1 - prev.x0 + 1) <= (h * 0.22f).toInt()
        val segIsNarrowBar = (seg.x1 - seg.x0 + 1) <= (h * 0.22f).toInt()
        val looksLikeDoubleOne = bothFullHeight && prevIsNarrowBar && segIsNarrowBar && gap >= max(2, (h * 0.04f).toInt())
        // Never merge a tiny detached indicator (like the Simplus 'g'/'oz' arrow triangle) onto the right of a tall digit!
        val segW = seg.x1 - seg.x0 + 1
        val looksLikeRightIndicator =
          prevH >= (h * 0.62f).toInt() &&
            segH <= (h * 0.30f).toInt() &&
            (gap >= 2 || (gap >= 1 && segW <= (h * 0.24f).toInt()))
        if (gap <= maxGap && combW <= maxCombW && !looksLikeDoubleOne && !looksLikeRightIndicator) {
          merged[merged.size - 1] = Cluster(prev.x0, seg.x1, min(prev.y0, seg.y0), max(prev.y1, seg.y1))
        } else {
          merged.add(seg)
        }
      }
    }

    val tallHeights = merged.map { it.y1 - it.y0 + 1 }.filter { it >= h * 0.58f }.sorted()
    val estRowH = if (tallHeights.isNotEmpty()) tallHeights[tallHeights.size / 2] else h

    val splitClusters = ArrayList<Cluster>(merged.size + 2)
    for (c in merged) {
      val cw = c.x1 - c.x0 + 1
      if (cw > estRowH * 0.84f && cw < estRowH * 2.6f) {
        val pieces = trySplitTouchingCluster(c, colCounts, estRowH, ::boundsOf)
        splitClusters.addAll(pieces)
      } else {
        splitClusters.add(c)
      }
    }

    val candidateDigits = ArrayList<Cluster>(splitClusters.size)
    for (c in splitClusters) {
      val cw = c.x1 - c.x0 + 1
      val ch = c.y1 - c.y0 + 1
      if ((c.x0 <= 1 || c.x1 >= w - 2) && cw < estRowH * 0.22f) continue
      if (ch >= estRowH * 0.66f && cw >= max(2, (estRowH * 0.05f).toInt())) {
        candidateDigits.add(c)
      }
    }
    if (candidateDigits.isEmpty()) return null

    val medCenterY = candidateDigits.map { (it.y0 + it.y1) * 0.5f }.sorted()[candidateDigits.size / 2]
    val aligned = candidateDigits.filter { abs((it.y0 + it.y1) * 0.5f - medCenterY) <= estRowH * 0.30f }
    if (aligned.isEmpty()) return null

    val finalHeights = aligned.map { it.y1 - it.y0 + 1 }.sorted()
    val rowH = finalHeights[finalHeights.size / 2]

    val firstDigit = aligned.first()
    val isNegative = minusCandidates.any { m ->
      val gap = firstDigit.x0 - m.x1
      gap in 1..(rowH * 1.1f).toInt()
    }

    var dotAfterIndex: Int? = null
    if (aligned.size >= 2 && dotCandidates.isNotEmpty()) {
      for (dot in dotCandidates) {
        val dotCx = (dot.x0 + dot.x1) * 0.5f
        for (i in 0 until aligned.size - 1) {
          val left = aligned[i]
          val right = aligned[i + 1]
          val decPlaces = aligned.size - 1 - i
          if (decPlaces in 1..2 && dotCx > left.x1 - 1 && dotCx < right.x0 + 1) {
            val baseBottom = max(left.y1, right.y1)
            if (dot.y0 >= baseBottom - (rowH * 0.35f).toInt()) {
              dotAfterIndex = i
              break
            }
          }
        }
        if (dotAfterIndex != null) break
      }
    }

    return SegmentedRow(aligned, dotAfterIndex, isNegative, rowH)
  }

  private fun trySplitTouchingCluster(
    c: Cluster,
    colCounts: IntArray,
    rowH: Int,
    boundsOf: (Int, Int) -> Cluster?
  ): List<Cluster> {
    val cw = c.x1 - c.x0 + 1
    val numParts = (cw / (rowH * 0.54f)).roundToInt().coerceIn(2, 3)
    var peakCol = 1
    for (x in c.x0..c.x1) if (colCounts[x] > peakCol) peakCol = colCounts[x]

    val cuts = ArrayList<Int>(numParts - 1)
    val partW = cw.toFloat() / numParts.toFloat()
    for (p in 1 until numParts) {
      val expected = c.x0 + (p * partW).roundToInt()
      val searchR = max(2, (rowH * 0.16f).toInt())
      val s0 = max(c.x0 + 2, expected - searchR)
      val s1 = min(c.x1 - 2, expected + searchR)
      if (s0 > s1) return listOf(c)

      var minX = s0
      var minVal = colCounts[s0]
      for (x in s0..s1) {
        if (colCounts[x] < minVal) {
          minVal = colCounts[x]
          minX = x
        }
      }
      if (minVal > max(2, (peakCol * 0.30f).toInt())) return listOf(c)
      cuts.add(minX)
    }

    val result = ArrayList<Cluster>(numParts)
    var curStart = c.x0
    for (cut in cuts) {
      if (cut - 1 >= curStart) {
        boundsOf(curStart, cut - 1)?.let { result.add(it) }
      }
      curStart = cut + 1
    }
    if (c.x1 >= curStart) {
      boundsOf(curStart, c.x1)?.let { result.add(it) }
    }
    return if (result.size >= 2) result else listOf(c)
  }

  private fun decodeDigit(
    deskewedMask: BooleanArray,
    deskewedContrast: FloatArray,
    stride: Int,
    bx: Int,
    by: Int,
    w: Int,
    h: Int,
    rowH: Int
  ): Pair<Char, Float>? {
    val aspect = w.toFloat() / rowH.toFloat()
    if (aspect > 0.85f) return null

    fun segScore(fx0: Float, fx1: Float, fy0: Float, fy1: Float): Float {
      val ix0 = (fx0 * w).toInt().coerceIn(0, w - 1)
      val ix1 = max(ix0 + 1, (fx1 * w).toInt().coerceIn(1, w))
      val iy0 = (fy0 * h).toInt().coerceIn(0, h - 1)
      val iy1 = max(iy0 + 1, (fy1 * h).toInt().coerceIn(1, h))
      var binFilled = 0
      var contrastSum = 0f
      var total = 0
      for (y in iy0 until iy1) {
        val rowOff = (by + y) * stride + bx
        for (x in ix0 until ix1) {
          val idx = rowOff + x
          if (deskewedMask[idx]) binFilled++
          contrastSum += deskewedContrast[idx]
          total++
        }
      }
      if (total == 0) return 0f
      val binFill = binFilled.toFloat() / total.toFloat()
      val softMean = contrastSum / total.toFloat()
      return binFill * 0.65f + softMean * 0.35f
    }

    // 1. Pure narrow '1'
    if (aspect < 0.23f) {
      val topFill = segScore(0.05f, 0.95f, 0.04f, 0.48f)
      val botFill = segScore(0.05f, 0.95f, 0.52f, 0.96f)
      val overall = (topFill + botFill) * 0.5f
      return if (topFill > 0.28f && botFill > 0.28f && overall > 0.35f) {
        '1' to min(0.96f, overall * 1.25f)
      } else {
        null
      }
    }

    // 2. Slim '1' vs slim '7'
    if (aspect < 0.34f) {
      val leftA = segScore(0.00f, 0.48f, 0.00f, 0.17f)
      val leftG = segScore(0.00f, 0.48f, 0.40f, 0.60f)
      val leftD = segScore(0.00f, 0.48f, 0.83f, 1.00f)
      val leftMid = segScore(0.00f, 0.45f, 0.20f, 0.80f)
      val rightStroke = segScore(0.55f, 1.00f, 0.08f, 0.92f)
      if (rightStroke > 0.35f && leftA < 0.19f && leftG < 0.19f && leftD < 0.19f && leftMid < 0.16f) {
        return '1' to 0.90f
      }
      if (rightStroke > 0.32f && leftA > 0.26f && leftG < 0.19f && leftD < 0.19f && segScore(0.00f, 0.45f, 0.26f, 0.76f) < 0.18f) {
        return '7' to 0.90f
      }
    }

    // 3. Interior hollow-hole sanity check (kills solid dark blobs masquerading as '8')
    val upperHole = segScore(0.36f, 0.64f, 0.22f, 0.37f)
    val lowerHole = segScore(0.36f, 0.64f, 0.63f, 0.78f)
    if (upperHole > 0.50f && lowerHole > 0.50f) return null

    // 4. Tight, non-overlapping segment probes
    val vec = floatArrayOf(
      segScore(0.28f, 0.72f, 0.00f, 0.16f), // A: top center
      segScore(0.72f, 1.00f, 0.14f, 0.44f), // B: top-right mid
      segScore(0.72f, 1.00f, 0.56f, 0.86f), // C: bottom-right mid
      segScore(0.28f, 0.72f, 0.84f, 1.00f), // D: bottom center
      segScore(0.00f, 0.28f, 0.56f, 0.86f), // E: bottom-left mid
      segScore(0.00f, 0.28f, 0.14f, 0.44f), // F: top-left mid
      segScore(0.28f, 0.72f, 0.42f, 0.58f), // G: middle center
    )

    var vmin = 1f
    var vmax = 0f
    for (v in vec) {
      if (v < vmin) vmin = v
      if (v > vmax) vmax = v
    }

    // All 7 segments genuinely lit AND interior holes empty -> '8'
    if (vmin >= 0.30f && upperHole < 0.42f && lowerHole < 0.42f) {
      val holeClarity = 1f - max(upperHole, lowerHole)
      return '8' to (0.76f + min(0.20f, vmin * 0.25f) * holeClarity).coerceIn(0.72f, 0.96f)
    }

    val span = vmax - vmin
    if (span < 0.20f) return null

    val denom = max(0.26f, span * 0.74f)
    val norm = FloatArray(7) { ((vec[it] - vmin) / denom).coerceIn(0f, 1f) }

    var bestDigit: Char? = null
    var bestDist = 999f
    var secondDist = 999f
    for (tpl in TEMPLATES) {
      var d = 0f
      for (i in 0 until 7) {
        val diff = norm[i] - tpl.vec[i]
        d += diff * diff
      }
      if (d < bestDist) {
        if (bestDigit != tpl.digit) secondDist = bestDist
        bestDist = d
        bestDigit = tpl.digit
      } else if (tpl.digit != bestDigit && d < secondDist) {
        secondDist = d
      }
    }

    val d = bestDigit ?: return null
    val margin = secondDist - bestDist
    if (margin < 0.18f || bestDist > 1.25f) return null

    if ((d == '0' || d == '8') && (upperHole > 0.46f || lowerHole > 0.46f)) return null
    if (d == '6' && lowerHole > 0.48f) return null
    if (d == '9' && upperHole > 0.48f) return null

    val distScore = max(0f, 1f - bestDist / 2.0f)
    val marginScore = min(1f, margin / 0.55f + 0.45f)
    val conf = (distScore * marginScore).coerceIn(0f, 0.98f)
    return d to conf
  }

  private fun buildGrayscaleMlKitBitmap(
    panel: FloatArray,
    w: Int,
    h: Int,
    pad: Int,
    isInverted: Boolean,
    slant: Float
  ): Bitmap {
    val outW = w + pad * 2
    val outH = h + pad * 2
    val pixels = IntArray(outW * outH) { Color.WHITE }

    val hist = IntArray(256)
    for (v in panel) hist[v.toInt().coerceIn(0, 255)]++
    val pLow = percentileFromHist(hist, panel.size, 0.03f)
    val pHigh = percentileFromHist(hist, panel.size, 0.97f)
    val span = max(20, pHigh - pLow).toFloat()

    val cy = h * 0.5f
    val applySlant = abs(slant) >= 0.015f

    for (y in 0 until h) {
      val shift = if (applySlant) (slant * (y - cy)).roundToInt() else 0
      val srcRow = y * w
      val dstRow = (y + pad) * outW + pad
      for (x in 0 until w) {
        val sx = x - shift
        if (sx !in 0 until w) continue
        val rawNorm = ((panel[srcRow + sx] - pLow) / span).coerceIn(0f, 1f)
        val directed = if (isInverted) 1f - rawNorm else rawNorm
        val boosted = (directed * directed * (3f - 2f * directed)).coerceIn(0f, 1f)
        val g = (boosted * 255f).roundToInt().coerceIn(0, 255)
        pixels[dstRow + x] = Color.rgb(g, g, g)
      }
    }

    return finalizeMlKitBitmap(pixels, outW, outH)
  }

  private fun buildClosedMlKitBitmap(
    panel: FloatArray,
    mask: BooleanArray,
    w: Int,
    h: Int,
    pad: Int,
    isInverted: Boolean,
    slant: Float
  ): Bitmap {
    var darkCount = 0
    for (b in mask) if (b) darkCount++
    val useMask = darkCount > (w * h * 0.012f) && darkCount < (w * h * 0.55f)
    if (!useMask) {
      return buildGrayscaleMlKitBitmap(panel, w, h, pad, isInverted, slant)
    }

    val work = if (abs(slant) >= 0.015f) {
      val d = BooleanArray(w * h)
      val cy = h * 0.5f
      for (y in 0 until h) {
        val shift = (slant * (y - cy)).roundToInt()
        val off = y * w
        for (x in 0 until w) {
          val dx = x + shift
          if (dx in 0 until w && mask[off + x]) d[off + dx] = true
        }
      }
      d
    } else {
      mask
    }

    val rad = max(1, min(2, h / 46))
    val closed = morphClose(work, w, h, rad)

    val outW = w + pad * 2
    val outH = h + pad * 2
    val pixels = IntArray(outW * outH) { Color.WHITE }
    for (y in 0 until h) {
      val srcOff = y * w
      val dstOff = (y + pad) * outW + pad
      for (x in 0 until w) {
        if (closed[srcOff + x]) {
          pixels[dstOff + x] = Color.BLACK
        }
      }
    }
    return finalizeMlKitBitmap(pixels, outW, outH)
  }

  private fun morphClose(src: BooleanArray, w: Int, h: Int, r: Int): BooleanArray {
    val tmp1 = BooleanArray(w * h)
    val dil = BooleanArray(w * h)
    for (y in 0 until h) {
      val off = y * w
      for (x in 0 until w) {
        var any = false
        val x0 = max(0, x - r)
        val x1 = min(w - 1, x + r)
        for (k in x0..x1) {
          if (src[off + k]) { any = true; break }
        }
        tmp1[off + x] = any
      }
    }
    for (y in 0 until h) {
      val y0 = max(0, y - r)
      val y1 = min(h - 1, y + r)
      val off = y * w
      for (x in 0 until w) {
        var any = false
        for (k in y0..y1) {
          if (tmp1[k * w + x]) { any = true; break }
        }
        dil[off + x] = any
      }
    }
    for (y in 0 until h) {
      val off = y * w
      for (x in 0 until w) {
        var all = true
        val x0 = max(0, x - r)
        val x1 = min(w - 1, x + r)
        for (k in x0..x1) {
          if (!dil[off + k]) { all = false; break }
        }
        tmp1[off + x] = all
      }
    }
    val out = BooleanArray(w * h)
    for (y in 0 until h) {
      val y0 = max(0, y - r)
      val y1 = min(h - 1, y + r)
      val off = y * w
      for (x in 0 until w) {
        var all = true
        for (k in y0..y1) {
          if (!tmp1[k * w + x]) { all = false; break }
        }
        out[off + x] = all
      }
    }
    return out
  }

  /**
   * Builds a crisp contrast-stretched RGB/grayscale Bitmap directly from raw camera luma/RGB
   * without any binarization or LCD-panel assumption, for the independent raw full-viewfinder ML Kit engine.
   */
  fun buildRawContrastBitmap(rCh: IntArray, bCh: IntArray, yCh: IntArray, w: Int, h: Int): Bitmap {
    val total = w * h
    val pixels = IntArray(total)
    val hist = IntArray(256)
    for (i in 0 until total step 2) hist[yCh[i].coerceIn(0, 255)]++
    val sampleCount = (total + 1) / 2
    val pLow = percentileFromHist(hist, sampleCount, 0.02f)
    val pHigh = percentileFromHist(hist, sampleCount, 0.98f)
    val span = max(32, pHigh - pLow).toFloat()
    val invSpan = 255f / span

    for (i in 0 until total) {
      val r = ((rCh[i] - pLow) * invSpan).toInt().coerceIn(0, 255)
      val y = ((yCh[i] - pLow) * invSpan).toInt().coerceIn(0, 255)
      val b = ((bCh[i] - pLow) * invSpan).toInt().coerceIn(0, 255)
      // Reconstruct approximate G from Y, R, B for natural color ML Kit OCR
      val g = ((y * 10 - r * 3 - b) / 6).coerceIn(0, 255)
      pixels[i] = Color.rgb(r, g, b)
    }
    return Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888)
  }

  private fun finalizeMlKitBitmap(pixels: IntArray, outW: Int, outH: Int): Bitmap {
    val raw = Bitmap.createBitmap(pixels, outW, outH, Bitmap.Config.ARGB_8888)
    return if (outH < 128) {
      val scale = 128f / outH.toFloat()
      val scaled = Bitmap.createScaledBitmap(raw, max(16, (outW * scale).roundToInt()), 128, true)
      raw.recycle()
      scaled
    } else {
      raw
    }
  }

  private fun allRuns(indices: List<Int>, maxGap: Int): List<Pair<Int, Int>> {
    if (indices.isEmpty()) return emptyList()
    val runs = ArrayList<Pair<Int, Int>>()
    var s = indices[0]
    var e = indices[0]
    for (i in 1 until indices.size) {
      val v = indices[i]
      if (v - e <= maxGap) {
        e = v
      } else {
        runs.add(s to e)
        s = v
        e = v
      }
    }
    runs.add(s to e)
    return runs
  }

  private fun percentileFromHist(hist: IntArray, total: Int, p: Float): Int {
    val target = (total * p).toInt()
    var acc = 0
    for (v in 0..255) {
      acc += hist[v]
      if (acc >= target) return v
    }
    return 255
  }
}
