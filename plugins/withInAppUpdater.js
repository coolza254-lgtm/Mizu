const fs = require('fs');
const path = require('path');
const { withDangerousMod, withMainApplication, withAndroidManifest } = require('expo/config-plugins');

const UPDATER_SRC_DIR = path.join(__dirname, 'in-app-updater');

/**
 * Copies the native Kotlin in-app APK downloader/installer into android/,
 * registers InAppUpdaterPackage, configures dedicated FileProvider + XML paths,
 * and adds REQUEST_INSTALL_PACKAGES permission.
 */
function withInAppUpdater(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const permName = 'android.permission.REQUEST_INSTALL_PACKAGES';
    const hasPerm = manifest['uses-permission'].some((p) => p.$?.['android:name'] === permName);
    if (!hasPerm) {
      manifest['uses-permission'].push({ $: { 'android:name': permName } });
    }

    const app = manifest.application?.[0];
    if (app) {
      app.provider = app.provider || [];
      const providerName = 'com.mizu.app.updater.MizuUpdaterFileProvider';
      const hasProvider = app.provider.some((p) => p.$?.['android:name'] === providerName);
      if (!hasProvider) {
        app.provider.push({
          $: {
            'android:name': providerName,
            'android:authorities': '${applicationId}.mizu_updater_provider',
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/mizu_updater_paths',
              },
            },
          ],
        });
      }
    }
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('import com.mizu.app.updater.InAppUpdaterPackage')) {
      contents = contents.replace(
        'import expo.modules.ExpoReactHostFactory',
        'import expo.modules.ExpoReactHostFactory\nimport com.mizu.app.updater.InAppUpdaterPackage'
      );
    }
    if (!contents.includes('add(InAppUpdaterPackage())')) {
      contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n          add(InAppUpdaterPackage())'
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
        'app/src/main/java/com/mizu/app/updater'
      );
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of fs.readdirSync(UPDATER_SRC_DIR)) {
        if (file.endsWith('.kt')) {
          fs.copyFileSync(path.join(UPDATER_SRC_DIR, file), path.join(destDir, file));
        }
      }

      const xmlDir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      const pathsXml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<paths>',
        '    <cache-path name="updates" path="updates/" />',
        '</paths>',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(xmlDir, 'mizu_updater_paths.xml'), pathsXml);

      const proguardPath = path.join(cfg.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        let pro = fs.readFileSync(proguardPath, 'utf8');
        if (!pro.includes('com.mizu.app.updater.**')) {
          pro +=
            '\n# Keep custom in-app updater native module & FileProvider\n' +
            '-keep class com.mizu.app.updater.** { *; }\n';
          fs.writeFileSync(proguardPath, pro);
        }
      }
      return cfg;
    },
  ]);

  return config;
}

module.exports = withInAppUpdater;
