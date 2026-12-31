// Windows has a 260-char path limit. This project lives in a long path with a space,
// so native C++ builds (reanimated/worklets) exceed it. On Windows, move every module's
// CMake staging dir (.cxx) to a short folder, and use a newer CMake whose ninja supports
// long paths (requires Windows LongPathsEnabled=1). No effect on other OSes.
const fs = require('fs');
const path = require('path');
const { withProjectBuildGradle, withDangerousMod } = require('expo/config-plugins');

// Newer CMake ships ninja >= 1.12, which supports long paths (needs Windows LongPathsEnabled=1).
const CMAKE_VERSION = '3.31.6';

function withNewerCmake(config) {
  return withDangerousMod(config, ['android', (cfg) => {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
    const dir = sdk && path.join(sdk, 'cmake', CMAKE_VERSION);
    if (process.platform === 'win32' && dir && fs.existsSync(dir)) {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'local.properties');
      let txt = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      txt = txt.replace(/^cmake\.dir=.*$/m, '').trimEnd();
      txt += '\ncmake.dir=' + dir.split(path.sep).join('/') + '\n';
      fs.writeFileSync(file, txt.trimStart());
    }
    return cfg;
  }]);
}

const MARK = '// [mizu] short cxx path';
const SNIPPET = `
${MARK}
if (System.getProperty('os.name').toLowerCase().contains('windows')) {
  def shortCxxRoot = System.getenv('MIZU_CXX_DIR') ?: 'C:/mz/cxx'
  subprojects { p ->
    ['com.android.library', 'com.android.application'].each { id ->
      p.plugins.withId(id) {
        try {
          p.android.externalNativeBuild.cmake.buildStagingDirectory = new File(shortCxxRoot, p.name)
        } catch (ignored) {
          // already configured (e.g. :app evaluated early) — its own paths are short enough
        }
      }
    }
  }
}
`;

module.exports = function withShortCxxPath(config) {
  config = withNewerCmake(config);
  return withProjectBuildGradle(config, (cfg) => {
    const c = cfg.modResults.contents;
    if (!c.includes(MARK)) {
      const at = c.indexOf('apply plugin');
      cfg.modResults.contents = at >= 0 ? c.slice(0, at) + SNIPPET + c.slice(at) : c + SNIPPET;
    }
    return cfg;
  });
};
