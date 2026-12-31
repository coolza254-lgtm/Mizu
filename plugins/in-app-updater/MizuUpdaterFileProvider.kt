package com.mizu.app.updater

import androidx.core.content.FileProvider

/** Dedicated FileProvider subclass so our authority never collides with expo-sharing or other plugins. */
class MizuUpdaterFileProvider : FileProvider()
