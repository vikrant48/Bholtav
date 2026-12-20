const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const { nativeWindInlineRem } = require('@bholtav/ui-tokens');

const config = getDefaultConfig(__dirname);

// inlineRem: the shared tokens assume 1rem = 16px (NativeWind's native default is 14px).
module.exports = withNativeWind(config, {
  input: './src/global.css',
  inlineRem: nativeWindInlineRem,
});
