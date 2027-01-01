package com.mizu.app.scanner

import com.facebook.react.common.MapBuilder
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

class ScaleScannerViewManager : SimpleViewManager<ScaleScannerView>() {

  override fun getName(): String = REACT_CLASS

  override fun createViewInstance(reactContext: ThemedReactContext): ScaleScannerView {
    return ScaleScannerView(reactContext)
  }

  override fun onDropViewInstance(view: ScaleScannerView) {
    super.onDropViewInstance(view)
    view.cleanup()
  }

  @ReactProp(name = "active", defaultBoolean = true)
  fun setActive(view: ScaleScannerView, active: Boolean) {
    view.setActive(active)
  }

  @ReactProp(name = "torch", defaultBoolean = false)
  fun setTorch(view: ScaleScannerView, torch: Boolean) {
    view.setTorch(torch)
  }

  @ReactProp(name = "zoom", defaultFloat = 1.65f)
  fun setZoom(view: ScaleScannerView, zoom: Float) {
    view.setZoom(zoom)
  }

  @ReactProp(name = "roiWidth", defaultFloat = 1.0f)
  fun setRoiWidth(view: ScaleScannerView, width: Float) {
    view.setRoiWidth(width)
  }

  @ReactProp(name = "roiHeight", defaultFloat = 0.86f)
  fun setRoiHeight(view: ScaleScannerView, height: Float) {
    view.setRoiHeight(height)
  }

  @ReactProp(name = "roiCenterY", defaultFloat = 0.50f)
  fun setRoiCenterY(view: ScaleScannerView, centerY: Float) {
    view.setRoiCenterY(centerY)
  }

  override fun getExportedCustomDirectEventTypeConstants(): Map<String, Any> {
    return MapBuilder.of(
      "topScaleText",
      MapBuilder.of("registrationName", "onScaleText")
    )
  }

  companion object {
    const val REACT_CLASS = "MizuScaleScanner"
  }
}
