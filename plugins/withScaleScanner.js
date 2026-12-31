const fs = require('fs');
const path = require('path');
const { withDangerousMod, withAppBuildGradle, withMainApplication, withAndroidManifest } = require('expo/config-plugins');

const SCANNER_SRC_DIR = path.join(__dirname, 'scale-scanner');

/**
 * Copies the custom Kotlin CameraX + ML Kit + 7-segment scanner into android/,
 * registers ScaleScannerPackage, adds Gradle dependencies, and ensures CAMERA permission.
 */
function withScaleScanner(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const hasCam = manifest['uses-permission'].some((p) => p.$?.['android:name'] === 'android.permission.CAMERA');
    if (!hasCam) {
      manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.CAMERA' } });
    }
    manifest['uses-feature'] = manifest['uses-feature'] || [];
    const hasFeat = manifest['uses-feature'].some((f) => f.$?.['android:name'] === 'android.hardware.camera');
    if (!hasFeat) {
      manifest['uses-feature'].push({
        $: { 'android:name': 'android.hardware.camera', 'android:required': 'false' },
      });
    }
    return cfg;
  });

  config = withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('com.google.mlkit:text-recognition')) {
      const marker = 'implementation("com.facebook.react:react-android")';
      const deps = [
        marker,
        '',
        '    // On-device real-time scale LCD scanner (CameraX + bundled ML Kit Text Recognition)',
        '    def cameraxVersion = "1.4.2"',
        '    implementation("androidx.camera:camera-core:${cameraxVersion}")',
        '    implementation("androidx.camera:camera-camera2:${cameraxVersion}")',
        '    implementation("androidx.camera:camera-lifecycle:${cameraxVersion}")',
        '    implementation("androidx.camera:camera-view:${cameraxVersion}")',
        '    implementation("com.google.mlkit:text-recognition:16.0.1")',
      ].join('\n');
      contents = contents.replace(marker, deps);
      cfg.modResults.contents = contents;
    }
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('import com.mizu.app.scanner.ScaleScannerPackage')) {
      contents = contents.replace(
        'import expo.modules.ExpoReactHostFactory',
        'import expo.modules.ExpoReactHostFactory\nimport com.mizu.app.scanner.ScaleScannerPackage'
      );
    }
    if (!contents.includes('add(ScaleScannerPackage())')) {
      contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n          add(ScaleScannerPackage())'
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const destDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/main/java/com/mizu/app/scanner'
      );
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of fs.readdirSync(SCANNER_SRC_DIR)) {
        if (file.endsWith('.kt')) {
          fs.copyFileSync(path.join(SCANNER_SRC_DIR, file), path.join(destDir, file));
        }
      }

      // Ensure ProGuard keep rules are present
      const proguardPath = path.join(cfg.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        let pro = fs.readFileSync(proguardPath, 'utf8');
        if (!pro.includes('com.mizu.app.scanner.**')) {
          pro +=
            '\n# Keep custom scale scanner view manager & ML Kit text recognition classes\n' +
            '-keep class com.mizu.app.scanner.** { *; }\n' +
            '-keep class com.google.mlkit.** { *; }\n';
          fs.writeFileSync(proguardPath, pro);
        }
      }
      return cfg;
    },
  ]);

  return config;
}

module.exports = withScaleScanner;
