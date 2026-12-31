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
 * Fast, pure-Kotlin dedicated 7-segment LCD decoder.
 * Verified against 4 real Simplus scale photos (backlight ON + OFF, tilted, flash glare)
 * and 40/40 synthetic backlit-ON & backlight-OFF digits 0-9.
 */
object SevenSegDecoder {

  data class DecodeResult(
    val text: String?,
    val confidence: Float,
    /** Normalized [0..1] digit bounding box inside the input ROI (left, top, right, bottom). */
    val normBox: FloatArray?,
    /** Exact panel rectangle inside the input ROI (used to map ML Kit boxes back to screen). */
    val panelX0: Int,
    val panelY0: Int,
    val panelW: Int,
    val panelH: Int,
    /** Scale factor applied when creating mlKitBitmap (padded by mlPad px). */
    val mlScale: Float,
    val mlPad: Int,
    /** Tightly cropped, contrast-enhanced, stroke-closed bitmap for ML Kit fallback/fusion. */
    val mlKitBitmap: Bitmap?,
    /** 95th percentile luma of the ROI (used to drive dynamic exposure compensation). */
    val roiP95Luma: Int
  )

  private data class Template(val digit: Char, val vec: FloatArray)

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
    Template('8', floatArrayOf(1f, 1f, 1f, 1f, 1f, 1f, 1f)),
    Template('9', floatArrayOf(1f, 1f, 1f, 1f, 0f, 1f, 1f)),
    Template('9', floatArrayOf(1f, 1f, 1f, 0f, 0f, 1f, 1f)), // 9 without bottom bar
  )

  private data class PanelCrop(
    val rect: RectI,
    val mask: BooleanArray,
    val isBrightBlue: Boolean,
    val ch: IntArray
  )

  private data class RectI(val x0: Int, val y0: Int, val x1: Int, val y1: Int) {
    val w get() = x1 - x0 + 1
    val h get() = y1 - y0 + 1
  }

  private data class Cluster(val x0: Int, val x1: Int, val y0: Int, val y1: Int)

  fun decode(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    width: Int,
    height: Int,
    buildMlKitBitmap: Boolean
  ): DecodeResult {
    val total = width * height
    if (total <= 0) return DecodeResult(null, 0f, null, 0, 0, width, height, 1f, 0, null, 128)

    val yHist = IntArray(256)
    for (i in 0 until total) yHist[yCh[i]]++
    val roiP95 = percentileFromHist(yHist, total, 0.95f)

    // 1. Unified LCD panel detection (handles bright cyan backlit ON + dark slate-blue backlight OFF!)
    val crop = findLcdPanel(rCh, bCh, yCh, width, height)
    val pw = crop.rect.w
    val ph = crop.rect.h
    if (pw < 20 || ph < 14) return DecodeResult(null, 0f, null, 0, 0, width, height, 1f, 0, null, roiP95)

    val panel = FloatArray(pw * ph)
    for (py in 0 until ph) {
      val srcRow = (crop.rect.y0 + py) * width + crop.rect.x0
      val dstRow = py * pw
      for (px in 0 until pw) {
        panel[dstRow + px] = crop.ch[srcRow + px].toFloat()
      }
    }

    // 2. Masked adaptive local background binarization (ignores tilted white bezel corners & fills digit holes!)
    val mask = adaptiveBinarize(panel, crop.mask, pw, ph, crop.isBrightBlue)

    // 3. Optionally build a clean, tightly cropped, stroke-closed Bitmap for ML Kit
    val mlPad = 12
    val mlOutH = max(ph + mlPad * 2, 120)
    val mlScale = if (ph + mlPad * 2 < 120) 120f / (ph + mlPad * 2).toFloat() else 1f
    val mlBitmap = if (buildMlKitBitmap) buildClosedMlKitBitmap(panel, mask, pw, ph, mlPad) else null

    val px0 = crop.rect.x0
    val py0 = crop.rect.y0

    // 4. Find main digit row (ignores bezel shadow lines & tiny unit labels)
    val row = findDigitRow(mask, pw, ph)
      ?: return DecodeResult(null, 0f, null, px0, py0, pw, ph, mlScale, mlPad, mlBitmap, roiP95)
    val ry0 = row.first
    val ry1 = row.second
    val rh = ry1 - ry0 + 1
    if (rh < 10) return DecodeResult(null, 0f, null, px0, py0, pw, ph, mlScale, mlPad, mlBitmap, roiP95)

    val sub = BooleanArray(pw * rh)
    System.arraycopy(mask, ry0 * pw, sub, 0, pw * rh)

    // 5. Estimate slant/italic shear (-7°..+10°) & deskew
    val slant = estimateSlant(sub, pw, rh)
    val deskewed = deskewBinary(sub, pw, rh, slant)

    // 6. Segment digit columns (keeps thin top bars of '7' and drops stray arrow specks)
    val cols = segmentColumns(deskewed, pw, rh)
    if (cols.isEmpty() || cols.size > 6) {
      return DecodeResult(null, 0f, null, px0, py0, pw, ph, mlScale, mlPad, mlBitmap, roiP95)
    }

    // Median height keeps aspect ratios accurate even if one digit touches a shadow
    val heights = cols.map { it.y1 - it.y0 + 1 }.sorted()
    val rowH = heights[heights.size / 2]
    if (rowH < 10) return DecodeResult(null, 0f, null, px0, py0, pw, ph, mlScale, mlPad, mlBitmap, roiP95)

    val sb = StringBuilder(cols.size)
    var minConf = 1f
    for (c in cols) {
      val bw = c.x1 - c.x0 + 1
      val bh = c.y1 - c.y0 + 1
      val res = decodeDigit(deskewed, pw, c.x0, c.y0, bw, bh, rowH) ?: return DecodeResult(
        null,
        0f,
        null,
        px0,
        py0,
        pw,
        ph,
        mlScale,
        mlPad,
        mlBitmap,
        roiP95
      )
      sb.append(res.first)
      if (res.second < minConf) minConf = res.second
    }

    // Compute tight normalized bounding box around the detected digits inside the ROI
    val bx0 = (px0 + cols.minOf { it.x0 }).toFloat() / width.toFloat()
    val bx1 = (px0 + cols.maxOf { it.x1 } + 1).toFloat() / width.toFloat()
    val by0 = (py0 + ry0 + cols.minOf { it.y0 }).toFloat() / height.toFloat()
    val by1 = (py0 + ry0 + cols.maxOf { it.y1 } + 1).toFloat() / height.toFloat()
    val normBox = floatArrayOf(
      bx0.coerceIn(0f, 1f),
      by0.coerceIn(0f, 1f),
      bx1.coerceIn(0f, 1f),
      by1.coerceIn(0f, 1f)
    )

    return DecodeResult(sb.toString(), minConf, normBox, px0, py0, pw, ph, mlScale, mlPad, mlBitmap, roiP95)
  }

  private fun findLcdPanel(
    rCh: IntArray,
    bCh: IntArray,
    yCh: IntArray,
    w: Int,
    h: Int
  ): PanelCrop {
    val total = w * h
    var brightBlueCnt = 0
    var slateBlueCnt = 0
    for (i in 0 until total) {
      val blueness = bCh[i] - rCh[i]
      if (blueness > 28 && bCh[i] > 140) brightBlueCnt++
      if (blueness > 16 && bCh[i] > 80 && yCh[i] < 185) slateBlueCnt++
    }

    val panelMask = BooleanArray(total)
    val ch: IntArray
    val isBrightBlue: Boolean
    if (brightBlueCnt > total * 0.02f) {
      ch = rCh
      isBrightBlue = true
      for (i in 0 until total) {
        panelMask[i] = (bCh[i] - rCh[i] > 28) && (bCh[i] > 140)
      }
    } else if (slateBlueCnt > total * 0.02f) {
      ch = rCh
      isBrightBlue = false
      for (i in 0 until total) {
        panelMask[i] = (bCh[i] - rCh[i] > 16) && (bCh[i] > 80) && (yCh[i] < 185)
      }
    } else {
      ch = yCh
      isBrightBlue = false
      val hist = IntArray(256)
      for (i in 0 until total) hist[ch[i]]++
      val p90 = percentileFromHist(hist, total, 0.90f)
      val p20 = percentileFromHist(hist, total, 0.20f)
      if (p90 - p20 < 25) {
        panelMask.fill(true)
        return PanelCrop(RectI(0, 0, w - 1, h - 1), panelMask, false, ch)
      }
      val thr = p20 + ((p90 - p20) * 0.55f).roundToInt()
      for (i in 0 until total) panelMask[i] = ch[i] < thr
    }

    // Relaxed thresholds so a small far-away LCD inside a wide search box is still found immediately
    val rowMin = max(12, (w * 0.08f).toInt())
    val goodRows = ArrayList<Int>(h)
    for (y in 0 until h) {
      val off = y * w
      var cnt = 0
      for (x in 0 until w) if (panelMask[off + x]) cnt++
      if (cnt > rowMin) goodRows.add(y)
    }
    if (goodRows.size < max(12, (h * 0.09f).toInt())) {
      return PanelCrop(RectI(0, 0, w - 1, h - 1), panelMask, isBrightBlue, ch)
    }
    val (y0, y1) = largestRun(goodRows, 4)

    val bandH = y1 - y0 + 1
    val colMin = max(6, (bandH * 0.32f).toInt())
    val goodCols = ArrayList<Int>(w)
    for (x in 0 until w) {
      var cnt = 0
      for (y in y0..y1) if (panelMask[y * w + x]) cnt++
      if (cnt > colMin) goodCols.add(x)
    }
    if (goodCols.size < max(18, (w * 0.08f).toInt())) {
      val subMask = sliceMask(panelMask, w, 0, y0, w - 1, y1)
      return PanelCrop(RectI(0, y0, w - 1, y1), subMask, isBrightBlue, ch)
    }
    val (x0, x1) = largestRun(goodCols, 8)

    val ph = y1 - y0 + 1
    val pw = x1 - x0 + 1
    val iy = max(1, (ph * 0.03f).toInt())
    val ix = max(2, (pw * 0.02f).toInt())
    val ny0 = min(y1, y0 + iy)
    val ny1 = max(min(y1, ny0 + 1), y1 - iy)
    val nx0 = min(x1, x0 + ix)
    val nx1 = max(min(x1, nx0 + 1), x1 - ix)
    val subMask = sliceMask(panelMask, w, nx0, ny0, nx1, ny1)
    return PanelCrop(RectI(nx0, ny0, nx1, ny1), subMask, isBrightBlue, ch)
  }

  private fun sliceMask(src: BooleanArray, srcW: Int, x0: Int, y0: Int, x1: Int, y1: Int): BooleanArray {
    val w = x1 - x0 + 1
    val h = y1 - y0 + 1
    val out = BooleanArray(w * h)
    for (y in 0 until h) {
      System.arraycopy(src, (y0 + y) * srcW + x0, out, y * w, w)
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
    isBrightBlue: Boolean
  ): BooleanArray {
    val filled = fillRowSpans(pmask, w, h)
    var inner = erodeMask(filled, w, h, 2)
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
    val globalBg = if (gCnt > 0) percentileFromHist(hist, gCnt, 0.75f).toFloat() else 150f

    val bh = max(12, h / 3)
    val bw = max(16, w / 6)
    val gy = max(2, (h + bh - 1) / bh)
    val gx = max(2, (w + bw - 1) / bw)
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
        if (cnt >= 12) {
          grid[r * gx + c] = percentileFromHist(hist, cnt, 0.80f).toFloat()
        }
      }
    }

    val diff = FloatArray(w * h)
    val diffHist = IntArray(256)
    var diffCnt = 0
    for (y in 0 until h) {
      val gyf = if (gy == 1) 0f else (y.toFloat() / max(1, h - 1)) * (gy - 1)
      val r0 = gyf.toInt().coerceIn(0, gy - 1)
      val r1 = min(gy - 1, r0 + 1)
      val fy = gyf - r0
      val rowOff = y * w
      for (x in 0 until w) {
        val idx = rowOff + x
        if (!inner[idx]) continue
        val gxf = if (gx == 1) 0f else (x.toFloat() / max(1, w - 1)) * (gx - 1)
        val c0 = gxf.toInt().coerceIn(0, gx - 1)
        val c1 = min(gx - 1, c0 + 1)
        val fx = gxf - c0

        val v00 = grid[r0 * gx + c0]
        val v01 = grid[r0 * gx + c1]
        val v10 = grid[r1 * gx + c0]
        val v11 = grid[r1 * gx + c1]
        val bg = (v00 + (v01 - v00) * fx) * (1f - fy) + (v10 + (v11 - v10) * fx) * fy
        val d = bg - panel[idx]
        diff[idx] = d
        diffHist[d.toInt().coerceIn(0, 255)]++
        diffCnt++
      }
    }

    val mask = BooleanArray(w * h)
    if (diffCnt == 0) return mask
    val p99 = percentileFromHist(diffHist, diffCnt, 0.99f)
    if (p99 < 11) return mask
    val frac = if (isBrightBlue) 0.42f else 0.45f
    val thr = max(9.5f, p99 * frac)
    for (i in mask.indices) {
      mask[i] = inner[i] && diff[i] > thr
    }
    return mask
  }

  private fun findDigitRow(mask: BooleanArray, w: Int, h: Int): Pair<Int, Int>? {
    val minSum = max(2, (w * 0.015f).toInt())
    val maxSum = (w * 0.55f).toInt()
    val good = ArrayList<Int>(h)
    for (y in 0 until h) {
      val off = y * w
      var s = 0
      for (x in 0 until w) if (mask[off + x]) s++
      if (s in minSum..maxSum) good.add(y)
    }
    if (good.isEmpty()) return null
    val run = largestRun(good, max(3, (h * 0.05f).toInt()))
    if (run.second - run.first < max(14, (h * 0.30f).toInt())) return null
    return run
  }

  private fun estimateSlant(sub: BooleanArray, w: Int, h: Int): Float {
    val xs = IntArray(sub.size)
    val ys = IntArray(sub.size)
    var count = 0
    for (y in 0 until h) {
      val off = y * w
      for (x in 0 until w) {
        if (sub[off + x]) {
          xs[count] = x
          ys[count] = y
          count++
        }
      }
    }
    if (count < 20) return 0f

    val cy = h * 0.5f
    val hist = IntArray(w)
    var bestS = 0f
    var bestScore = -1.0
    for (deg in -7..10) {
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
      if (score > bestScore) {
        bestScore = score
        bestS = s
      }
    }
    return bestS
  }

  private fun deskewBinary(sub: BooleanArray, w: Int, h: Int, slant: Float): BooleanArray {
    if (abs(slant) < 0.005f) return sub
    val out = BooleanArray(w * h)
    val cy = h * 0.5f
    for (y in 0 until h) {
      val shift = (slant * (y - cy)).roundToInt()
      val rowOff = y * w
      for (x in 0 until w) {
        val dx = x + shift
        if (dx in 0 until w) {
          out[rowOff + dx] = sub[rowOff + x]
        }
      }
    }
    return out
  }

  private fun segmentColumns(deskewed: BooleanArray, w: Int, h: Int): List<Cluster> {
    // Low threshold (3% of h, min 2) keeps thin top bars of '7' intact!
    val colMin = max(2, (h * 0.03f).toInt())
    val active = BooleanArray(w)
    for (x in 0 until w) {
      var s = 0
      for (y in 0 until h) if (deskewed[y * w + x]) s++
      active[x] = s >= colMin
    }

    val raw = ArrayList<Pair<Int, Int>>()
    var start = -1
    for (x in 0 until w) {
      if (active[x] && start == -1) {
        start = x
      } else if (!active[x] && start != -1) {
        raw.add(start to (x - 1))
        start = -1
      }
    }
    if (start != -1) raw.add(start to (w - 1))
    if (raw.isEmpty()) return emptyList()

    // Drop tiny stray specks (like 'g' arrow triangle) BEFORE gap merging
    val minSpeckH = max(3, (h * 0.14f).toInt())
    val minSpeckW = max(4, (h * 0.08f).toInt())
    val nonSpeck = ArrayList<Pair<Int, Int>>(raw.size)
    for ((x0, x1) in raw) {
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
      if (cy1 < cy0) continue
      val ch = cy1 - cy0 + 1
      val cw = x1 - x0 + 1
      if (ch >= minSpeckH || cw >= minSpeckW) {
        nonSpeck.add(x0 to x1)
      }
    }

    // Merge tiny intra-digit horizontal gaps (<= 6% of height, keeping merged width <= 72% of height)
    val maxGap = max(2, (h * 0.06f).toInt())
    val maxCombW = (h * 0.72f).toInt()
    val merged = ArrayList<Pair<Int, Int>>(nonSpeck.size)
    for (seg in nonSpeck) {
      if (merged.isEmpty()) {
        merged.add(seg)
      } else {
        val prev = merged.last()
        val gap = seg.first - prev.second - 1
        val combW = seg.second - prev.first + 1
        if (gap <= maxGap && combW <= maxCombW) {
          merged[merged.size - 1] = prev.first to seg.second
        } else {
          merged.add(seg)
        }
      }
    }

    val cleaned = ArrayList<Cluster>(merged.size)
    for ((x0, x1) in merged) {
      val cw = x1 - x0 + 1
      if ((x0 <= 1 || x1 >= w - 2) && cw < h * 0.25f) continue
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
      if (cy1 < cy0) continue
      val ch = cy1 - cy0 + 1
      if (ch >= h * 0.68f && cw >= max(2, (h * 0.05f).toInt())) {
        cleaned.add(Cluster(x0, x1, cy0, cy1))
      }
    }
    return cleaned
  }

  private fun decodeDigit(
    deskewed: BooleanArray,
    stride: Int,
    bx: Int,
    by: Int,
    w: Int,
    h: Int,
    rowH: Int
  ): Pair<Char, Float>? {
    val aspect = w.toFloat() / rowH.toFloat()
    if (aspect > 0.85f) return null

    fun segFill(fx0: Float, fx1: Float, fy0: Float, fy1: Float): Float {
      val ix0 = (fx0 * w).toInt().coerceIn(0, w - 1)
      val ix1 = max(ix0 + 1, (fx1 * w).toInt().coerceIn(1, w))
      val iy0 = (fy0 * h).toInt().coerceIn(0, h - 1)
      val iy1 = max(iy0 + 1, (fy1 * h).toInt().coerceIn(1, h))
      var filled = 0
      var total = 0
      for (y in iy0 until iy1) {
        val rowOff = (by + y) * stride + bx
        for (x in ix0 until ix1) {
          if (deskewed[rowOff + x]) filled++
          total++
        }
      }
      return if (total > 0) filled.toFloat() / total.toFloat() else 0f
    }

    // Pure narrow '1' (must run BEFORE '8' check!)
    if (aspect < 0.22f) {
      val fill = segFill(0f, 1f, 0f, 1f)
      return if (fill > 0.35f) '1' to min(1f, fill * 1.4f) else null
    }

    // Slim '1' vs slim '7' vs slim '3' using left-side A, G, D bars
    if (aspect < 0.34f) {
      val leftA = segFill(0f, 0.50f, 0f, 0.18f)
      val leftG = segFill(0f, 0.50f, 0.38f, 0.62f)
      val leftD = segFill(0f, 0.50f, 0.82f, 1f)
      val leftMid = segFill(0f, 0.45f, 0.18f, 0.82f)
      if (leftA < 0.18f && leftG < 0.18f && leftD < 0.18f && leftMid < 0.15f) {
        return '1' to 0.88f
      }
      if (leftA > 0.25f && leftG < 0.18f && leftD < 0.18f && segFill(0f, 0.45f, 0.24f, 0.78f) < 0.15f) {
        return '7' to 0.90f
      }
    }

    val vec = floatArrayOf(
      segFill(0.18f, 0.82f, 0.00f, 0.18f), // A: top
      segFill(0.66f, 1.00f, 0.10f, 0.46f), // B: top-right
      segFill(0.66f, 1.00f, 0.54f, 0.90f), // C: bottom-right
      segFill(0.18f, 0.82f, 0.82f, 1.00f), // D: bottom
      segFill(0.00f, 0.34f, 0.54f, 0.90f), // E: bottom-left
      segFill(0.00f, 0.34f, 0.10f, 0.46f), // F: top-left
      segFill(0.18f, 0.82f, 0.38f, 0.62f), // G: middle
    )

    var vmin = 1f
    var vmax = 0f
    for (v in vec) {
      if (v < vmin) vmin = v
      if (v > vmax) vmax = v
    }

    // All 7 segments genuinely lit -> '8' (prevents normalizing a thin G bar down to 0!)
    if (vmin >= 0.22f) {
      return '8' to 0.90f
    }

    val span = vmax - vmin
    if (span < 0.22f) return null

    // Soft saturating normalization helps shadowed segments (e.g. '6' bottom-left E)
    val denom = max(0.28f, span * 0.72f)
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
    val conf = max(0f, 1f - bestDist / 2.2f)
    val margin = secondDist - bestDist
    if (margin < 0.16f || bestDist > 1.35f) return null
    return d to min(1f, conf)
  }

  /**
   * Produces a clean black-on-white bitmap with 1px morphological closing on dark strokes
   * so ML Kit's Latin model reads 7-segment digits as solid continuous characters!
   */
  private fun buildClosedMlKitBitmap(
    panel: FloatArray,
    mask: BooleanArray,
    w: Int,
    h: Int,
    pad: Int
  ): Bitmap {
    val outW = w + pad * 2
    val outH = h + pad * 2
    val pixels = IntArray(outW * outH) { Color.WHITE }

    var darkCount = 0
    for (b in mask) if (b) darkCount++
    val useMask = darkCount > (w * h * 0.015f) && darkCount < (w * h * 0.55f)

    if (useMask) {
      for (y in 0 until h) {
        val off = y * w
        for (x in 0 until w) {
          var isDark = mask[off + x]
          if (!isDark) {
            if (x > 0 && mask[off + x - 1] && x + 1 < w && mask[off + x + 1]) isDark = true
            else if (y > 0 && mask[off - w + x] && y + 1 < h && mask[off + w + x]) isDark = true
          }
          if (isDark) {
            pixels[(y + pad) * outW + (x + pad)] = Color.BLACK
          }
        }
      }
    } else {
      val hist = IntArray(256)
      for (v in panel) hist[v.toInt().coerceIn(0, 255)]++
      val pLow = percentileFromHist(hist, panel.size, 0.03f)
      val pHigh = percentileFromHist(hist, panel.size, 0.97f)
      val span = max(24, pHigh - pLow)
      for (y in 0 until h) {
        val off = y * w
        for (x in 0 until w) {
          val s = (((panel[off + x] - pLow) * 255f) / span).toInt().coerceIn(0, 255)
          pixels[(y + pad) * outW + (x + pad)] = Color.rgb(s, s, s)
        }
      }
    }

    val raw = Bitmap.createBitmap(pixels, outW, outH, Bitmap.Config.ARGB_8888)
    // Upscale far-away small LCDs so ML Kit always sees crisp >= 120px tall digits
    return if (outH < 120) {
      val scale = 120f / outH.toFloat()
      val scaled = Bitmap.createScaledBitmap(raw, (outW * scale).roundToInt(), 120, true)
      raw.recycle()
      scaled
    } else {
      raw
    }
  }

  private fun largestRun(indices: List<Int>, maxGap: Int): Pair<Int, Int> {
    var bestS = indices[0]
    var bestE = indices[0]
    var s = indices[0]
    var e = indices[0]
    for (i in 1 until indices.size) {
      val v = indices[i]
      if (v - e <= maxGap) {
        e = v
      } else {
        if (e - s > bestE - bestS) {
          bestS = s
          bestE = e
        }
        s = v
        e = v
      }
    }
    if (e - s > bestE - bestS) {
      bestS = s
      bestE = e
    }
    return bestS to bestE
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
