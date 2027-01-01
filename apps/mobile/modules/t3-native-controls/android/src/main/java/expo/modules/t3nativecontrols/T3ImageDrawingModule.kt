package expo.modules.t3nativecontrols

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.vector.PathParser
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import kotlin.math.sqrt

class DrawnMark : Record {
  @Field val path: String = ""
  @Field val color: String = "#000000"
  @Field val width: Double = 1.0
}

// About 24 megapixels take 96 MB; larger photos are scaled down to fit in memory.
private const val MAX_PIXELS = 24_000_000.0

/** Paints marks over an image file at its own resolution. */
class T3ImageDrawingModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3ImageDrawing")

    // ImageDecoder turns photos upright by itself; older versions have no such decoder.
    Constant("isSupported") { Build.VERSION.SDK_INT >= 28 }

    // Width and height as shown, after turning the photo upright.
    AsyncFunction("readSize") { uri: String ->
      if (Build.VERSION.SDK_INT < 28) error("Drawing needs Android 9.")
      var size = listOf(0, 0)
      // A tiny target keeps this cheap: only the header says how large the image is.
      ImageDecoder.decodeBitmap(source(uri)) { decoder, info, _ ->
        size = listOf(info.size.width, info.size.height)
        decoder.setTargetSampleSize(maxOf(1, maxOf(info.size.width, info.size.height) / 64))
      }.recycle()
      size
    }

    // Marks use the coordinates of an image that is `viewWidth` wide.
    AsyncFunction("paint") { uri: String, output: String, jpeg: Boolean, viewWidth: Double, marks: List<DrawnMark> ->
      if (Build.VERSION.SDK_INT < 28) error("Drawing needs Android 9.")
      val bitmap = decode(uri)
      try {
        val canvas = Canvas(bitmap)
        val scale = (bitmap.width / viewWidth).toFloat()
        canvas.scale(scale, scale)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          style = Paint.Style.STROKE
          strokeCap = Paint.Cap.ROUND
          strokeJoin = Paint.Join.ROUND
        }
        for (mark in marks) {
          paint.color = Color.parseColor(mark.color)
          paint.strokeWidth = mark.width.toFloat()
          canvas.drawPath(PathParser().parsePathString(mark.path).toPath().asAndroidPath(), paint)
        }
        val format = if (jpeg) Bitmap.CompressFormat.JPEG else Bitmap.CompressFormat.PNG
        File(Uri.parse(output).path ?: error("The output is no file.")).outputStream().use {
          check(bitmap.compress(format, 92, it)) { "The image could not be written." }
        }
      } finally {
        bitmap.recycle()
      }
    }
  }

  @RequiresApi(28)
  private fun source(uri: String): ImageDecoder.Source {
    val parsed = Uri.parse(uri)
    if (parsed.scheme == "file") return ImageDecoder.createSource(File(parsed.path!!))
    val context = appContext.reactContext ?: error("The app is not active.")
    return ImageDecoder.createSource(context.contentResolver, parsed)
  }

  @RequiresApi(28)
  private fun decode(uri: String): Bitmap =
    ImageDecoder.decodeBitmap(source(uri)) { decoder, info, _ ->
      decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
      decoder.isMutableRequired = true
      val pixels = info.size.width.toDouble() * info.size.height
      if (pixels > MAX_PIXELS) {
        val factor = sqrt(MAX_PIXELS / pixels)
        decoder.setTargetSize(
          (info.size.width * factor).toInt().coerceAtLeast(1),
          (info.size.height * factor).toInt().coerceAtLeast(1),
        )
      }
    }
}
