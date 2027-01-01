package expo.modules.t3nativecontrols

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/** Installs APKs of this app that it downloaded itself, for builds that no store updates. */
class T3SelfUpdateModule : Module() {
  private val context
    get() = appContext.reactContext ?: error("The app is not active.")

  override fun definition() = ModuleDefinition {
    Name("T3SelfUpdate")

    // The version code inside a complete APK of this app, or null for any other file.
    AsyncFunction("readApkVersionCode") { path: String ->
      context.packageManager.getPackageArchiveInfo(File(path).path, 0)
        ?.takeIf { it.packageName == context.packageName }
        ?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toDouble() else it.versionCode.toDouble() }
    }

    Function("canInstall") { context.packageManager.canRequestPackageInstalls() }

    AsyncFunction("openInstallPermission") {
      start(
        Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}"),
        ),
      )
    }

    AsyncFunction("install") { contentUri: String ->
      start(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(Uri.parse(contentUri), "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
      )
    }

    // Auto Blocker exists on Samsung phones since Android 14.
    Function("hasAutoBlocker") {
      Build.MANUFACTURER.equals("samsung", ignoreCase = true) && Build.VERSION.SDK_INT >= 34
    }

    // Play Protect's screen has no official intent and is missing on some phones.
    AsyncFunction("openProtectionSettings") { playProtect: Boolean ->
      val screens = listOfNotNull(
        if (playProtect) {
          Intent().setComponent(
            ComponentName(
              "com.google.android.gms",
              "com.google.android.gms.security.settings.VerifyAppsSettingsActivity",
            ),
          )
        } else {
          null
        },
        Intent(Settings.ACTION_SECURITY_SETTINGS),
        Intent(Settings.ACTION_SETTINGS),
      )
      for (screen in screens) {
        try {
          start(screen)
          break
        } catch (_: ActivityNotFoundException) {
        } catch (_: SecurityException) {
        }
      }
    }
  }

  private fun start(intent: Intent) {
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
}
