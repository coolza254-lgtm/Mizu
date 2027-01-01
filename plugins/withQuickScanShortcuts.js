const fs = require('fs');
const path = require('path');
const { withDangerousMod, withMainApplication, withAndroidManifest } = require('expo/config-plugins');

const SHORTCUT_SRC_DIR = path.join(__dirname, 'quick-scan');

/**
 * Adds native Android fast-access scan shortcuts to Mizu:
 * - ScanShortcutActivity trampoline (routes straight to `mizu://scan`)
 * - Toggleable PowerCameraScanAlias (`STILL_IMAGE_CAMERA` for Power double-press)
 * - Toggleable QuickScanAppAlias (`MAIN`/`LAUNCHER` for Samsung Side Button / Xiaomi / Back-Tap)
 * - Quick Settings tile (`ScanTileService`) + crisp vector icons
 * - Long-press static app shortcut (`mizu_shortcuts.xml`)
 * - QuickScanModule React Native bridge
 */
function withQuickScanShortcuts(config) {
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (!app) return cfg;

    app.activity = app.activity || [];
    app['activity-alias'] = app['activity-alias'] || [];
    app.service = app.service || [];

    // 1. Attach static app shortcuts XML to MainActivity
    const mainActivity = app.activity.find(
      (a) => a.$?.['android:name'] === '.MainActivity' || a.$?.['android:name']?.endsWith('.MainActivity')
    );
    if (mainActivity) {
      mainActivity['meta-data'] = mainActivity['meta-data'] || [];
      const hasShortcuts = mainActivity['meta-data'].some((m) => m.$?.['android:name'] === 'android.app.shortcuts');
      if (!hasShortcuts) {
        mainActivity['meta-data'].push({
          $: {
            'android:name': 'android.app.shortcuts',
            'android:resource': '@xml/mizu_shortcuts',
          },
        });
      }
    }

    // 2. Invisible trampoline Activity
    const trampolineName = 'com.mizu.app.shortcut.ScanShortcutActivity';
    if (!app.activity.some((a) => a.$?.['android:name'] === trampolineName)) {
      app.activity.push({
        $: {
          'android:name': trampolineName,
          'android:exported': 'true',
          'android:theme': '@android:style/Theme.NoDisplay',
          'android:noHistory': 'true',
          'android:excludeFromRecents': 'true',
          'android:launchMode': 'singleInstance',
        },
      });
    }

    // 3. Toggleable Power-button double-press Camera Alias (disabled by default)
    const powerAliasName = 'com.mizu.app.shortcut.PowerCameraScanAlias';
    if (!app['activity-alias'].some((a) => a.$?.['android:name'] === powerAliasName)) {
      app['activity-alias'].push({
        $: {
          'android:name': powerAliasName,
          'android:targetActivity': trampolineName,
          'android:enabled': 'false',
          'android:exported': 'true',
          'android:label': '@string/mizu_power_scan_label',
          'android:icon': '@drawable/ic_mizu_scan_shortcut',
        },
        'intent-filter': [
          {
            action: [
              { $: { 'android:name': 'android.media.action.STILL_IMAGE_CAMERA' } },
              { $: { 'android:name': 'android.media.action.STILL_IMAGE_CAMERA_SECURE' } },
            ],
            category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
          },
        ],
      });
    }

    // 4. Toggleable dedicated Launcher Alias for Samsung Side button / Xiaomi / Back-Tap (disabled by default)
    const launcherAliasName = 'com.mizu.app.shortcut.QuickScanAppAlias';
    if (!app['activity-alias'].some((a) => a.$?.['android:name'] === launcherAliasName)) {
      app['activity-alias'].push({
        $: {
          'android:name': launcherAliasName,
          'android:targetActivity': trampolineName,
          'android:enabled': 'false',
          'android:exported': 'true',
          'android:label': '@string/mizu_scan_shortcut_short',
          'android:icon': '@drawable/ic_mizu_scan_shortcut',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          },
        ],
      });
    }

    // 5. Android Quick Settings TileService
    const tileName = 'com.mizu.app.shortcut.ScanTileService';
    if (!app.service.some((s) => s.$?.['android:name'] === tileName)) {
      app.service.push({
        $: {
          'android:name': tileName,
          'android:exported': 'true',
          'android:label': '@string/mizu_scan_shortcut_short',
          'android:icon': '@drawable/ic_mizu_scan_tile',
          'android:permission': 'android.permission.BIND_QUICK_SETTINGS_TILE',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.service.quicksettings.action.QS_TILE' } }],
          },
        ],
      });
    }

    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('import com.mizu.app.shortcut.QuickScanPackage')) {
      contents = contents.replace(
        'import expo.modules.ExpoReactHostFactory',
        'import expo.modules.ExpoReactHostFactory\nimport com.mizu.app.shortcut.QuickScanPackage'
      );
    }
    if (!contents.includes('add(QuickScanPackage())')) {
      contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n          add(QuickScanPackage())'
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const root = cfg.modRequest.platformProjectRoot;

      // Copy Kotlin sources
      const destDir = path.join(root, 'app/src/main/java/com/mizu/app/shortcut');
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of fs.readdirSync(SHORTCUT_SRC_DIR)) {
        if (file.endsWith('.kt')) {
          fs.copyFileSync(path.join(SHORTCUT_SRC_DIR, file), path.join(destDir, file));
        }
      }

      // Write string resources (required by Android static shortcuts XML)
      const valuesDir = path.join(root, 'app/src/main/res/values');
      fs.mkdirSync(valuesDir, { recursive: true });
      const stringsXml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<resources>',
        '    <string name="mizu_scan_shortcut_short">สแกนตาชั่ง</string>',
        '    <string name="mizu_scan_shortcut_long">สแกนตาชั่ง Mizu</string>',
        '    <string name="mizu_power_scan_label">Mizu สแกน</string>',
        '</resources>',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(valuesDir, 'mizu_shortcuts_strings.xml'), stringsXml);

      // Write static app shortcuts XML (long-press Mizu icon)
      const xmlDir = path.join(root, 'app/src/main/res/xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      const shortcutsXml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">',
        '    <shortcut',
        '        android:shortcutId="quick_scan_scale"',
        '        android:enabled="true"',
        '        android:icon="@drawable/ic_mizu_scan_shortcut"',
        '        android:shortcutShortLabel="@string/mizu_scan_shortcut_short"',
        '        android:shortcutLongLabel="@string/mizu_scan_shortcut_long">',
        '        <intent',
        '            android:action="android.intent.action.VIEW"',
        '            android:targetPackage="com.mizu.app"',
        '            android:targetClass="com.mizu.app.shortcut.ScanShortcutActivity" />',
        '    </shortcut>',
        '</shortcuts>',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(xmlDir, 'mizu_shortcuts.xml'), shortcutsXml);

      // Write crisp vector drawables (Quick Settings monochrome tile + Warm Teal shortcut icon)
      const drawableDir = path.join(root, 'app/src/main/res/drawable');
      fs.mkdirSync(drawableDir, { recursive: true });

      const tileIconXml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
        '    android:width="24dp"',
        '    android:height="24dp"',
        '    android:viewportWidth="24"',
        '    android:viewportHeight="24">',
        '    <!-- Viewfinder corners -->',
        '    <path',
        '        android:fillColor="#00000000"',
        '        android:strokeColor="#FFFFFF"',
        '        android:strokeWidth="2.2"',
        '        android:strokeLineCap="round"',
        '        android:strokeLineJoin="round"',
        '        android:pathData="M4,8 V5.5 C4,4.67 4.67,4 5.5,4 H8 M16,4 H18.5 C19.33,4 20,4.67 20,5.5 V8 M20,16 V18.5 C20,19.33 19.33,20 18.5,20 H16 M8,20 H5.5 C4.67,20 4,19.33 4,18.5 V16" />',
        '    <!-- Center water drop -->',
        '    <path',
        '        android:fillColor="#FFFFFF"',
        '        android:pathData="M12,7.2 C12,7.2 8.6,11.3 8.6,13.6 C8.6,15.48 10.12,17 12,17 C13.88,17 15.4,15.48 15.4,13.6 C15.4,11.3 12,7.2 12,7.2 Z" />',
        '</vector>',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(drawableDir, 'ic_mizu_scan_tile.xml'), tileIconXml);

      const shortcutIconXml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
        '    android:width="48dp"',
        '    android:height="48dp"',
        '    android:viewportWidth="48"',
        '    android:viewportHeight="48">',
        '    <path',
        '        android:fillColor="#196A62"',
        '        android:pathData="M24,2 A22,22 0 1,1 23.99,2 Z" />',
        '    <path',
        '        android:fillColor="#00000000"',
        '        android:strokeColor="#F6F3EC"',
        '        android:strokeWidth="2.8"',
        '        android:strokeLineCap="round"',
        '        android:strokeLineJoin="round"',
        '        android:pathData="M13,18.5 V15 C13,13.9 13.9,13 15,13 H18.5 M29.5,13 H33 C34.1,13 35,13.9 35,15 V18.5 M35,29.5 V33 C35,34.1 34.1,35 33,35 H29.5 M18.5,35 H15 C13.9,35 13,34.1 13,33 V29.5" />',
        '    <path',
        '        android:fillColor="#F6F3EC"',
        '        android:pathData="M24,17.2 C24,17.2 19.2,23.1 19.2,26.3 C19.2,28.95 21.35,31.1 24,31.1 C26.65,31.1 28.8,28.95 28.8,26.3 C28.8,23.1 24,17.2 24,17.2 Z" />',
        '</vector>',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(drawableDir, 'ic_mizu_scan_shortcut.xml'), shortcutIconXml);

      // Keep ProGuard rules
      const proguardPath = path.join(root, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        let pro = fs.readFileSync(proguardPath, 'utf8');
        if (!pro.includes('com.mizu.app.shortcut.**')) {
          pro +=
            '\n# Keep custom quick-scan shortcut activities, tile service, and RN module\n' +
            '-keep class com.mizu.app.shortcut.** { *; }\n';
          fs.writeFileSync(proguardPath, pro);
        }
      }

      return cfg;
    },
  ]);

  return config;
}

module.exports = withQuickScanShortcuts;
