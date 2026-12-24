package design.doop.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.widget.OverScroller
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// Native prototype playback. The interaction grammar and player semantics mirror
// shared/prototype.ts and ios/Doop/PrototypePlayer.swift; frame scripts never run.

enum class ProtoTriggerKind { Click, Hover, Press, Delay, Key }
enum class ProtoActionKind { Navigate, Back, Overlay, SwapOverlay, CloseOverlay, ScrollTo, Url }
enum class ProtoTransition(val attribute: String) {
    Instant("instant"), Dissolve("dissolve"),
    SlideLeft("slide-left"), SlideRight("slide-right"), SlideUp("slide-up"), SlideDown("slide-down"),
    PushLeft("push-left"), PushRight("push-right");
    companion object {
        fun parse(value: String?) = entries.firstOrNull { it.attribute == value } ?: Instant
    }
}
enum class ProtoOverlayPosition(val attribute: String) {
    Center("center"), TopLeft("top-left"), TopCenter("top-center"), TopRight("top-right"),
    BottomLeft("bottom-left"), BottomCenter("bottom-center"), BottomRight("bottom-right"), Anchor("anchor");
    companion object {
        fun parse(value: String?) = entries.firstOrNull { it.attribute == value } ?: Center
    }
}

data class ProtoOverlaySettings(
    val position: ProtoOverlayPosition = ProtoOverlayPosition.Center,
    val offsetX: Float = 0f,
    val offsetY: Float = 0f,
    val closeOutside: Boolean = true,
    val backdrop: Boolean = position == ProtoOverlayPosition.Center,
)

data class PrototypeInteraction(
    val trigger: ProtoTriggerKind,
    val delay: Int? = null,
    val key: String? = null,
    val action: ProtoActionKind,
    val target: String? = null,
    val transition: ProtoTransition = ProtoTransition.Instant,
    val duration: Int = 300,
    val overlay: ProtoOverlaySettings? = null,
)

data class ProtoRect(val x: Float, val y: Float, val width: Float, val height: Float) {
    companion object {
        fun parse(value: Any?): ProtoRect? {
            val array = value as? JSONArray ?: return null
            if (array.length() < 4) return null
            return ProtoRect(array.optDouble(0).toFloat(), array.optDouble(1).toFloat(), array.optDouble(2).toFloat(), array.optDouble(3).toFloat())
        }
    }
}

object PrototypeInteractionParser {
    fun parse(info: JSONObject): List<PrototypeInteraction> {
        val parsed = mutableListOf<PrototypeInteraction>()
        if (!info.isNull("protoOn") || !info.isNull("protoAction")) {
            parseOne(info.opt("protoOn"), info.opt("protoAction"), info.opt("protoTransition"), info.opt("protoDuration"),
                info.opt("protoOverlayPosition"), info.opt("protoOverlayOffset"), info.opt("protoOverlayCloseOutside"), info.opt("protoOverlayBackdrop"))?.let(parsed::add)
        }
        parsed += parseJson(info.string("protoInteractions"), parsed.size)
        return parsed
    }

    private fun parseJson(raw: String?, already: Int): List<PrototypeInteraction> {
        if (already >= 20 || raw.isNullOrBlank()) return emptyList()
        val entries = try {
            when {
                raw.trimStart().startsWith("[") -> JSONArray(raw).let { array -> (0 until array.length()).map { array.opt(it) } }
                raw.trimStart().startsWith("{") -> listOf(JSONObject(raw))
                else -> return emptyList()
            }
        } catch (_: Exception) { return emptyList() }
        val out = mutableListOf<PrototypeInteraction>()
        for (entry in entries) {
            if (out.size + already >= 20) break
            val item = entry as? JSONObject ?: continue
            parseOne(item.opt("on"), item.opt("action"), item.opt("transition"), item.opt("duration"),
                item.opt("position"), item.opt("offset"), item.opt("closeOutside"), item.opt("backdrop"))?.let(out::add)
        }
        return out
    }

    private fun parseOne(
        on: Any?, action: Any?, transition: Any?, duration: Any?,
        overlayPosition: Any?, overlayOffset: Any?, overlayCloseOutside: Any?, overlayBackdrop: Any?,
    ): PrototypeInteraction? {
        val triggerText = string(on) ?: return null
        val actionText = string(action) ?: return null
        var trigger = ProtoTriggerKind.Click
        var delay: Int? = null
        var key: String? = null
        when {
            triggerText == "click" -> trigger = ProtoTriggerKind.Click
            triggerText == "hover" -> trigger = ProtoTriggerKind.Hover
            triggerText == "press" -> trigger = ProtoTriggerKind.Press
            triggerText.startsWith("delay:") -> {
                val value = triggerText.removePrefix("delay:")
                if (!value.matches(Regex("\\d{1,7}"))) return null
                trigger = ProtoTriggerKind.Delay
                delay = min(value.toInt(), 600000)
            }
            triggerText.startsWith("key:") -> {
                val value = triggerText.removePrefix("key:")
                if (value.length !in 1..32) return null
                trigger = ProtoTriggerKind.Key
                key = if (value == "Space") " " else value
            }
            else -> return null
        }

        var kind: ProtoActionKind
        var target: String? = null
        var overlay: ProtoOverlaySettings? = null
        when {
            actionText == "back" -> kind = ProtoActionKind.Back
            actionText == "close-overlay" -> kind = ProtoActionKind.CloseOverlay
            actionText.startsWith("navigate:") || actionText.startsWith("overlay:") || actionText.startsWith("swap-overlay:") -> {
                val verb = actionText.substringBefore(':')
                val id = actionText.substringAfter(':')
                if (!id.matches(Regex("[A-Za-z0-9_-]{1,64}"))) return null
                target = id
                kind = when (verb) {
                    "navigate" -> ProtoActionKind.Navigate
                    "overlay" -> ProtoActionKind.Overlay
                    else -> ProtoActionKind.SwapOverlay
                }
                if (kind != ProtoActionKind.Navigate) overlay = parseOverlay(overlayPosition, overlayOffset, overlayCloseOutside, overlayBackdrop)
            }
            actionText.startsWith("scroll-to:") -> {
                val selector = actionText.removePrefix("scroll-to:").trim()
                if (selector.length !in 1..300) return null
                kind = ProtoActionKind.ScrollTo
                target = selector
            }
            actionText.startsWith("url:") -> {
                val raw = actionText.removePrefix("url:").trim()
                if (raw.length !in 1..2000) return null
                val uri = runCatching { java.net.URI(raw.replace(" ", "%20")) }.getOrNull() ?: return null
                if (uri.scheme?.lowercase() !in listOf("http", "https") || uri.host == null) return null
                kind = ProtoActionKind.Url
                target = uri.toASCIIString()
            }
            else -> return null
        }

        var milliseconds = 300
        string(duration)?.takeIf { it.matches(Regex("\\d{1,7}")) }?.let { milliseconds = min(it.toInt(), 5000) }
        return PrototypeInteraction(trigger, delay, key, kind, target, ProtoTransition.parse(string(transition)), milliseconds, overlay)
    }

    private fun parseOverlay(position: Any?, offset: Any?, closeOutside: Any?, backdrop: Any?): ProtoOverlaySettings {
        val parsedPosition = ProtoOverlayPosition.parse(string(position))
        val pair = if (parsedPosition == ProtoOverlayPosition.Anchor) offsetPair(offset) else null
        return ProtoOverlaySettings(parsedPosition, pair?.first ?: 0f, pair?.second ?: 0f,
            flag(closeOutside) ?: true, flag(backdrop) ?: (parsedPosition == ProtoOverlayPosition.Center))
    }

    private fun string(value: Any?): String? = when (value) {
        null, JSONObject.NULL -> null
        is String -> value.trim().takeIf { it.isNotEmpty() }
        is Number -> value.toString()
        else -> null
    }

    private fun flag(value: Any?): Boolean? = when (value) {
        is Boolean -> value
        is String -> when (value.trim()) {
            "", "true" -> true
            "false" -> false
            else -> null
        }
        else -> null
    }

    private fun coordinate(value: Any?): Float? {
        val number = when (value) {
            is Number -> value.toFloat()
            is String -> value.trim().toFloatOrNull()
            else -> null
        } ?: return null
        if (!number.isFinite()) return null
        return number.coerceIn(-10000f, 10000f).roundToInt().toFloat()
    }

    private fun offsetPair(value: Any?): Pair<Float, Float>? = when (value) {
        is JSONArray -> if (value.length() == 2) pair(value.opt(0), value.opt(1)) else null
        is JSONObject -> pair(value.opt("x"), value.opt("y"))
        is String -> value.split(',', limit = 2).takeIf { it.size == 2 }?.let { pair(it[0], it[1]) }
        else -> null
    }

    private fun pair(x: Any?, y: Any?): Pair<Float, Float>? {
        val first = coordinate(x) ?: return null
        val second = coordinate(y) ?: return null
        return first to second
    }
}

enum class PrototypeScaling(val label: String) {
    Auto("Auto"), Actual("Actual size"), Responsive("Responsive"), FitWidth("Fit width"), Fit("Fit"), Fill("Fill")
}

data class PrototypeScreenLayout(
    val scale: Float,
    val documentWidth: Float,
    val documentHeight: Float,
    val contentWidth: Float,
    val contentHeight: Float,
    val scrolls: Boolean,
) {
    fun originX(stageWidth: Float): Float {
        val centered = (stageWidth - contentWidth) / 2
        return if (scrolls) max(0f, centered) else centered
    }
    fun originY(stageHeight: Float): Float {
        val centered = (stageHeight - contentHeight) / 2
        return if (scrolls) max(0f, centered) else centered
    }
}

fun prototypeLayout(designWidth: Float, designHeight: Float, stageWidth: Float, stageHeight: Float, scaling: PrototypeScaling, density: Float): PrototypeScreenLayout {
    if (designWidth <= 0 || designHeight <= 0 || stageWidth <= 0 || stageHeight <= 0)
        return PrototypeScreenLayout(1f, designWidth, designHeight, designWidth, designHeight, false)
    val scale: Float
    val documentWidth: Float
    val documentHeight: Float
    val scrolls: Boolean
    when (scaling) {
        PrototypeScaling.Actual -> {
            scale = density; documentWidth = designWidth; documentHeight = designHeight; scrolls = true
        }
        PrototypeScaling.Responsive -> {
            scale = density; documentWidth = max(1f, stageWidth / density); documentHeight = max(1f, stageHeight / density); scrolls = true
        }
        PrototypeScaling.FitWidth -> {
            scale = stageWidth / designWidth; documentWidth = designWidth; documentHeight = designHeight; scrolls = true
        }
        PrototypeScaling.Fill -> {
            scale = max(stageWidth / designWidth, stageHeight / designHeight); documentWidth = designWidth; documentHeight = designHeight; scrolls = false
        }
        PrototypeScaling.Fit -> {
            scale = min(1f * density, min(stageWidth / designWidth, stageHeight / designHeight)); documentWidth = designWidth; documentHeight = designHeight; scrolls = false
        }
        PrototypeScaling.Auto -> {
            var autoScale = min(1f * density, min(stageWidth / designWidth, stageHeight / designHeight))
            var autoScrolls = false
            if (designHeight / designWidth > 20f / 9f) {
                val widthScale = min(density, stageWidth / designWidth)
                if (designHeight * widthScale > stageHeight) {
                    autoScale = widthScale
                    autoScrolls = true
                }
            }
            scale = autoScale; documentWidth = designWidth; documentHeight = designHeight; scrolls = autoScrolls
        }
    }
    return PrototypeScreenLayout(scale, documentWidth, documentHeight, documentWidth * scale, documentHeight * scale, scrolls)
}

fun isCanvasElementHtml(html: String): Boolean {
    val at = html.indexOf("<body", ignoreCase = true)
    if (at < 0) return false
    val end = html.indexOf('>', startIndex = at).takeIf { it >= 0 } ?: html.length
    return Regex("\\bdata-doop-canvas-element=", RegexOption.IGNORE_CASE).containsMatchIn(html.substring(at, end))
}

fun prototypeStartFrame(model: CanvasModel): Frame? {
    model.board ?: return null
    model.selected?.let { return it }
    val frames = model.pageFrames.filter { !it.hidden }
    val start = model.pages.find { it.id == model.activePage }?.startFrameId?.let { id -> frames.find { it.id == id } }
    return start ?: frames.sortedWith(compareBy<Frame> { it.y }.thenBy { it.x }).firstOrNull()
}

data class PrototypeActivation(val interaction: PrototypeInteraction, val triggerRect: ProtoRect?, val press: Boolean)
private data class PrototypeHit(val interaction: PrototypeInteraction, val rect: ProtoRect?, val node: Long)
private data class PrototypeScannedTrigger(val interaction: PrototypeInteraction, val node: Long, val rect: ProtoRect?)
private data class RenderedPrototype(
    val bitmap: Bitmap?, val contentWidth: Float, val contentHeight: Float,
    val loading: Boolean, val animating: Boolean, val passive: List<PrototypeScannedTrigger>,
)

private class PrototypeFrameView(context: Context) : View(context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val density = resources.displayMetrics.density
    private val scroller = OverScroller(context)
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var velocity: VelocityTracker? = null

    private var frameId = ""
    private var html = ""
    private var baseUrl = ""
    private var designWidth = 0f
    private var designHeight = 0f
    private var drawScale = 1f
    private var layoutScrolls = false
    private var active = true
    private var closesOverlayOnEscape = false
    private var pendingInitialX: Int? = null
    private var pendingInitialY: Int? = null
    private var initialOffsetConsumed = false
    private var onInteraction: (PrototypeActivation) -> Unit = {}
    private var onRelease: () -> Unit = {}
    private var onEscape: () -> Unit = {}
    private var onScroll: (Int, Int) -> Unit = { _, _ -> }

    @Volatile private var ptr = 0L
    private var bitmap: Bitmap? = null
    private var paintedWidth = 0f
    private var paintedHeight = 0f
    private var documentEpoch = 0.0
    private var generation = 0
    private var rendering = false
    private var dirty = true
    private var pendingRender: Job? = null
    private var passiveScanned = false
    private var delayJobs: List<Job> = emptyList()
    private var keyBindings: Map<String, List<PrototypeScannedTrigger>> = emptyMap()
    private var scrollX = 0
    private var scrollY = 0
    private var downX = 0f
    private var downY = 0f
    private var lastX = 0f
    private var lastY = 0f
    private var moved = false
    private var pressHitPending = false
    private var pressReleasePending = false
    private var pressActionActive = false
    private var hoverNode = 0L
    private var hoverQuery = 0
    private var disposed = false

    init {
        isFocusable = true
        isFocusableInTouchMode = true
        contentDescription = "Prototype screen"
    }

    fun configure(
        frame: Frame, base: String, documentWidth: Float, documentHeight: Float, scale: Float, scrolls: Boolean,
        active: Boolean, initialX: Int?, initialY: Int?, closesOverlayOnEscape: Boolean,
        onInteraction: (PrototypeActivation) -> Unit, onRelease: () -> Unit, onEscape: () -> Unit, onScroll: (Int, Int) -> Unit,
    ) {
        this.onInteraction = onInteraction
        this.onRelease = onRelease
        this.onEscape = onEscape
        this.onScroll = onScroll
        this.closesOverlayOnEscape = closesOverlayOnEscape
        if (this.active != active) {
            this.active = active
            cancelPassive()
            if (active) {
                passiveScanned = false
                scheduleRender(true)
                post { requestFocus() }
            }
        }
        val changed = frame.id != frameId || frame.html != html || base != baseUrl || documentWidth != designWidth || documentHeight != designHeight || scale != drawScale || scrolls != layoutScrolls
        if (!changed) {
            if (!initialOffsetConsumed && initialX != null && initialY != null) {
                pendingInitialX = initialX
                pendingInitialY = initialY
                initialOffsetConsumed = true
            }
            return
        }
        frameId = frame.id
        html = frame.html
        baseUrl = base
        designWidth = documentWidth
        designHeight = documentHeight
        drawScale = scale
        layoutScrolls = scrolls
        scrollX = 0; scrollY = 0
        initialOffsetConsumed = false
        bitmap?.recycle()
        bitmap = null
        paintedWidth = documentWidth; paintedHeight = documentHeight
        generation++
        releaseDocument()
        cancelPassive()
        passiveScanned = false
        dirty = true
        if (!initialOffsetConsumed && initialX != null && initialY != null) {
            pendingInitialX = initialX
            pendingInitialY = initialY
            initialOffsetConsumed = true
        }
        invalidate()
        scheduleRender(true)
    }

    private fun releaseDocument() {
        val old = ptr
        ptr = 0
        if (old != 0L) CoroutineScope(BlitzNative.dispatcher).launch { BlitzNative.destroy(old) }
    }

    fun dispose() {
        disposed = true
        generation++
        pendingRender?.cancel()
        cancelPassive()
        releaseDocument()
        bitmap?.recycle()
        bitmap = null
        scope.cancel()
    }

    private fun cancelPassive() {
        delayJobs.forEach { it.cancel() }
        delayJobs = emptyList()
        keyBindings = emptyMap()
    }

    private fun contentWidth() = paintedWidth * drawScale
    private fun contentHeight() = paintedHeight * drawScale
    private fun layoutContentWidth() = designWidth * drawScale
    private fun layoutContentHeight() = designHeight * drawScale
    private fun originX() = if (layoutScrolls) max(0f, (width - layoutContentWidth()) / 2) else (width - layoutContentWidth()) / 2
    private fun originY() = if (layoutScrolls) max(0f, (height - layoutContentHeight()) / 2) else (height - layoutContentHeight()) / 2
    private fun maxScrollX() = if (!layoutScrolls) 0 else max(0, (originX() + contentWidth() - width).roundToInt())
    private fun maxScrollY() = if (!layoutScrolls) 0 else max(0, (originY() + contentHeight() - height).roundToInt())

    private fun clampScroll() {
        val x = scrollX.coerceIn(0, maxScrollX())
        val y = scrollY.coerceIn(0, maxScrollY())
        if (x != scrollX || y != scrollY) {
            scrollX = x; scrollY = y
            onScroll(scrollX, scrollY)
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        pendingInitialX?.let { x ->
            pendingInitialY?.let { y ->
                scrollX = x.coerceIn(0, maxScrollX())
                scrollY = y.coerceIn(0, maxScrollY())
            }
        }
        pendingInitialX = null; pendingInitialY = null
        clampScroll()
    }

    private fun scheduleRender(measureOverflow: Boolean, delayMs: Long = 40) {
        if (disposed) return
        pendingRender?.cancel()
        pendingRender = scope.launch {
            delay(delayMs)
            renderNow(measureOverflow)
        }
    }

    private fun renderNow(measureOverflow: Boolean) {
        if (disposed || html.isEmpty() || designWidth <= 0 || designHeight <= 0) return
        if (rendering) {
            dirty = true
            return
        }
        rendering = true
        dirty = false
        val expected = generation
        val scanPassive = active && !passiveScanned
        val markup = html
        val base = baseUrl
        val viewportWidth = designWidth
        val viewportHeight = designHeight
        val scale = drawScale.coerceAtLeast(.05f)
        val measure = measureOverflow && layoutScrolls
        val currentPaintWidth = if (paintedWidth > 0) paintedWidth else viewportWidth
        val currentPaintHeight = if (paintedHeight > 0) paintedHeight else viewportHeight
        scope.launch {
            try {
                val rendered = withContext(BlitzNative.dispatcher) {
                    if (ptr == 0L) {
                        ptr = BlitzNative.create(markup.toByteArray(Charsets.UTF_8), base.toByteArray(Charsets.UTF_8), viewportWidth.roundToInt().coerceIn(1, 10000), viewportHeight.roundToInt().coerceIn(1, 10000))
                        documentEpoch = android.os.SystemClock.uptimeMillis() / 1000.0
                    }
                    if (ptr == 0L) throw IllegalStateException("Could not create the design renderer.")
                    val time = android.os.SystemClock.uptimeMillis() / 1000.0 - documentEpoch
                    var paintWidth = if (measure) viewportWidth else currentPaintWidth
                    var paintHeight = if (measure) viewportHeight else currentPaintHeight
                    if (measure) {
                        BlitzNative.contentSize(ptr, time)?.takeIf { it.size == 2 }?.let { size ->
                            paintWidth = max(viewportWidth, size[0])
                            paintHeight = max(viewportHeight, size[1])
                        }
                    }
                    val image = BlitzNative.paint(ptr, RectF(0f, 0f, paintWidth, paintHeight), scale, time, 8_000_000f)
                    val passive = if (scanPassive) scanPassiveTriggers(ptr) else emptyList()
                    RenderedPrototype(image, paintWidth, paintHeight, BlitzNative.loading(ptr), BlitzNative.animating(ptr), passive)
                }
                if (disposed) return@launch
                rendering = false
                if (expected != generation) return@launch
                rendered.bitmap?.let {
                    bitmap?.recycle()
                    bitmap = it
                }
                if (paintedWidth != rendered.contentWidth || paintedHeight != rendered.contentHeight) {
                    paintedWidth = rendered.contentWidth
                    paintedHeight = rendered.contentHeight
                    clampScroll()
                }
                if (scanPassive) {
                    passiveScanned = true
                    keyBindings = rendered.passive.filter { it.interaction.trigger == ProtoTriggerKind.Key }
                        .groupBy { it.interaction.key ?: "" }.filterKeys { it.isNotEmpty() }
                    scheduleDelays(rendered.passive, expected)
                }
                invalidate()
                when {
                    rendered.animating && active -> scheduleRender(false, 16)
                    rendered.loading -> scheduleRender(true, 180)
                    dirty -> scheduleRender(true)
                }
            } catch (e: CancellationException) {
                rendering = false
                throw e
            } catch (_: Exception) {
                rendering = false
            }
        }
    }

    private fun scanPassiveTriggers(pointer: Long): List<PrototypeScannedTrigger> {
        val bytes = BlitzNative.queryAll(pointer, "[data-doop-on],[data-doop-interactions]".toByteArray(Charsets.UTF_8)) ?: return emptyList()
        val ids = JSONArray(bytes.toString(Charsets.UTF_8))
        val out = mutableListOf<PrototypeScannedTrigger>()
        for (index in 0 until ids.length()) {
            val node = ids.optLong(index)
            if (node == 0L) continue
            val info = BlitzNative.info(pointer, node)?.let { JSONObject(it.toString(Charsets.UTF_8)) } ?: continue
            for (interaction in PrototypeInteractionParser.parse(info)) {
                if (interaction.trigger == ProtoTriggerKind.Delay || interaction.trigger == ProtoTriggerKind.Key)
                    out += PrototypeScannedTrigger(interaction, node, ProtoRect.parse(info.opt("rect")))
            }
        }
        return out
    }

    private fun scheduleDelays(triggers: List<PrototypeScannedTrigger>, expected: Int) {
        cancelPassive()
        keyBindings = triggers.filter { it.interaction.trigger == ProtoTriggerKind.Key }
            .groupBy { it.interaction.key ?: "" }.filterKeys { it.isNotEmpty() }
        delayJobs = triggers.filter { it.interaction.trigger == ProtoTriggerKind.Delay }.mapNotNull { trigger ->
            val wait = trigger.interaction.delay ?: return@mapNotNull null
            scope.launch {
                delay(wait.toLong())
                if (expected != generation || !active) return@launch
                val info = infoOnEngine(trigger.node)
                val visible = info?.optBoolean("visible", true) ?: true
                if (visible && expected == generation && active) perform(trigger.interaction, ProtoRect.parse(info?.opt("rect")) ?: trigger.rect, false)
            }
        }
    }

    private suspend fun infoOnEngine(node: Long): JSONObject? = withContext(BlitzNative.dispatcher) {
        if (ptr == 0L) null else BlitzNative.info(ptr, node)?.let { JSONObject(it.toString(Charsets.UTF_8)) }
    }

    private fun perform(interaction: PrototypeInteraction, rect: ProtoRect?, press: Boolean) {
        if (interaction.action == ProtoActionKind.ScrollTo) scrollTo(interaction.target ?: return, interaction.transition != ProtoTransition.Instant)
        else onInteraction(PrototypeActivation(interaction, rect, press))
    }

    private fun scrollTo(selector: String, animated: Boolean) {
        val expected = generation
        scope.launch {
            val info = withContext(BlitzNative.dispatcher) {
                if (ptr == 0L) null else BlitzNative.pick(ptr, 0f, 0f, selector.toByteArray(Charsets.UTF_8))?.let { JSONObject(it.toString(Charsets.UTF_8)) }
            } ?: return@launch
            if (expected != generation) return@launch
            val rect = ProtoRect.parse(info.opt("rect")) ?: return@launch
            val targetX = (originX() + rect.x * drawScale).roundToInt().coerceIn(0, maxScrollX())
            val targetY = (originY() + rect.y * drawScale).roundToInt().coerceIn(0, maxScrollY())
            if (animated) {
                scroller.startScroll(scrollX, scrollY, targetX - scrollX, targetY - scrollY, min(450, max(180, kotlin.math.abs(targetY - scrollY) / 2)))
                postInvalidateOnAnimation()
            } else {
                scrollX = targetX; scrollY = targetY
                onScroll(scrollX, scrollY)
                invalidate()
            }
        }
    }

    private fun hit(x: Float, y: Float, trigger: ProtoTriggerKind, completion: (PrototypeHit?) -> Unit) {
        if (!active || drawScale <= 0) {
            completion(null)
            return
        }
        val designX = (x + scrollX - originX()) / drawScale
        val designY = (y + scrollY - originY()) / drawScale
        if (designX < 0 || designY < 0 || designX > paintedWidth || designY > paintedHeight) {
            completion(null)
            return
        }
        val expected = generation
        scope.launch {
            val result = withContext(BlitzNative.dispatcher) {
                if (ptr == 0L) return@withContext null
                var info = BlitzNative.hit(ptr, designX, designY)?.let { JSONObject(it.toString(Charsets.UTF_8)) }
                while (info != null) {
                    val interaction = PrototypeInteractionParser.parse(info).firstOrNull { it.trigger == trigger }
                    if (interaction != null) return@withContext PrototypeHit(interaction, ProtoRect.parse(info.opt("rect")), info.optLong("id"))
                    val parent = info.optLong("parent")
                    if (parent == 0L) break
                    info = BlitzNative.info(ptr, parent)?.let { JSONObject(it.toString(Charsets.UTF_8)) }
                }
                null
            }
            if (expected == generation) completion(result) else completion(null)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        parent?.requestDisallowInterceptTouchEvent(true)
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                scroller.forceFinished(true)
                velocity?.recycle()
                velocity = VelocityTracker.obtain()
                velocity?.addMovement(event)
                downX = event.x; downY = event.y; lastX = event.x; lastY = event.y
                moved = false
                pressHitPending = true; pressReleasePending = false; pressActionActive = false
                hit(event.x, event.y, ProtoTriggerKind.Press) { hit ->
                    pressHitPending = false
                    if (hit != null) {
                        pressActionActive = true
                        perform(hit.interaction, hit.rect, true)
                    }
                    if (pressReleasePending) {
                        pressReleasePending = false
                        if (pressActionActive) onRelease()
                        pressActionActive = false
                    }
                }
            }
            MotionEvent.ACTION_MOVE -> {
                velocity?.addMovement(event)
                val dx = event.x - lastX
                val dy = event.y - lastY
                if (!moved && kotlin.math.hypot(event.x - downX, event.y - downY) > touchSlop) moved = true
                if (moved && layoutScrolls) {
                    scrollX = (scrollX - dx.roundToInt()).coerceIn(0, maxScrollX())
                    scrollY = (scrollY - dy.roundToInt()).coerceIn(0, maxScrollY())
                    onScroll(scrollX, scrollY)
                    invalidate()
                }
                lastX = event.x; lastY = event.y
            }
            MotionEvent.ACTION_UP -> {
                velocity?.addMovement(event)
                if (!moved) {
                    hit(event.x, event.y, ProtoTriggerKind.Click) { hit ->
                        if (hit != null) perform(hit.interaction, hit.rect, false)
                    }
                } else if (layoutScrolls) {
                    velocity?.computeCurrentVelocity(1000)
                    val xv = -(velocity?.xVelocity ?: 0f).roundToInt()
                    val yv = -(velocity?.yVelocity ?: 0f).roundToInt()
                    if (xv != 0 || yv != 0) {
                        scroller.fling(scrollX, scrollY, xv, yv, 0, maxScrollX(), 0, maxScrollY())
                        postInvalidateOnAnimation()
                    }
                }
                if (pressHitPending) pressReleasePending = true
                else if (pressActionActive) {
                    pressActionActive = false
                    onRelease()
                }
                velocity?.recycle(); velocity = null
                performClick()
            }
            MotionEvent.ACTION_CANCEL -> {
                if (pressHitPending) pressReleasePending = true
                else if (pressActionActive) {
                    pressActionActive = false
                    onRelease()
                }
                velocity?.recycle(); velocity = null
            }
        }
        return true
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    override fun computeScroll() {
        if (scroller.computeScrollOffset()) {
            scrollX = scroller.currX.coerceIn(0, maxScrollX())
            scrollY = scroller.currY.coerceIn(0, maxScrollY())
            onScroll(scrollX, scrollY)
            postInvalidateOnAnimation()
            invalidate()
        }
    }

    override fun onHoverEvent(event: MotionEvent): Boolean {
        if (!active) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_HOVER_MOVE -> {
                val query = ++hoverQuery
                hit(event.x, event.y, ProtoTriggerKind.Hover) { hit ->
                    if (query != hoverQuery) return@hit
                    if (hit == null) {
                        hoverNode = 0
                    } else if (hoverNode != hit.node) {
                        hoverNode = hit.node
                        perform(hit.interaction, hit.rect, false)
                    }
                }
            }
            MotionEvent.ACTION_HOVER_EXIT -> hoverNode = 0
        }
        return true
    }

    private fun webKey(event: KeyEvent): String? = when (event.keyCode) {
        KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp"
        KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown"
        KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
        KeyEvent.KEYCODE_ESCAPE -> "Escape"
        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "Enter"
        KeyEvent.KEYCODE_TAB -> "Tab"
        KeyEvent.KEYCODE_DEL -> "Backspace"
        KeyEvent.KEYCODE_FORWARD_DEL -> "Delete"
        KeyEvent.KEYCODE_SPACE -> " "
        else -> event.unicodeChar.takeIf { it != 0 }?.toChar()?.toString()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (!active || event.repeatCount > 0 || event.isCtrlPressed || (event.metaState and KeyEvent.META_META_MASK) != 0) return false
        val key = webKey(event) ?: return false
        if (key == "Escape") {
            if (closesOverlayOnEscape) {
                onEscape()
                return true
            }
            val triggers = keyBindings[key]
            if (triggers.isNullOrEmpty()) {
                onEscape()
            } else {
                performFirstVisibleKey(triggers, onEscape)
            }
            return true
        }
        val triggers = keyBindings[key] ?: return false
        performFirstVisibleKey(triggers)
        return true
    }

    private fun performFirstVisibleKey(triggers: List<PrototypeScannedTrigger>, fallback: (() -> Unit)? = null) {
        val expected = generation
        scope.launch {
            var chosen: PrototypeScannedTrigger? = null
            var chosenRect: ProtoRect? = null
            for (trigger in triggers) {
                val info = infoOnEngine(trigger.node)
                val visible = info?.optBoolean("visible", true) ?: true
                if (visible) {
                    chosen = trigger
                    chosenRect = ProtoRect.parse(info?.opt("rect")) ?: trigger.rect
                    break
                }
            }
            if (expected != generation || !active) return@launch
            if (chosen == null) fallback?.invoke() else perform(chosen.interaction, chosenRect, false)
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        canvas.drawColor(Color.BLACK)
        val image = bitmap
        if (image == null || image.isRecycled) {
            paint.color = Color.rgb(28, 28, 28)
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
            return
        }
        val left = originX() - scrollX
        val top = originY() - scrollY
        canvas.drawBitmap(image, null, RectF(left, top, left + contentWidth(), top + contentHeight()), paint)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        post { if (active) requestFocus() }
    }
}

private fun prototypeEnterTransition(transition: ProtoTransition, duration: Int): EnterTransition {
    if (transition == ProtoTransition.Instant || duration <= 0) return EnterTransition.None
    val spec = tween<androidx.compose.ui.unit.IntOffset>(duration)
    return when (transition) {
        ProtoTransition.Instant -> EnterTransition.None
        ProtoTransition.Dissolve -> fadeIn(tween(duration))
        ProtoTransition.SlideLeft, ProtoTransition.PushLeft -> slideInHorizontally(spec) { it }
        ProtoTransition.SlideRight, ProtoTransition.PushRight -> slideInHorizontally(spec) { -it }
        ProtoTransition.SlideUp -> slideInVertically(tween(duration)) { it }
        ProtoTransition.SlideDown -> slideInVertically(tween(duration)) { -it }
    }
}

@Composable
private fun PrototypeFrameSurface(
    frame: Frame,
    baseUrl: String,
    documentWidth: Float,
    documentHeight: Float,
    scale: Float,
    scrolls: Boolean,
    active: Boolean,
    initialX: Int?,
    initialY: Int?,
    closesOverlayOnEscape: Boolean,
    onInteraction: (PrototypeActivation) -> Unit,
    onRelease: () -> Unit,
    onEscape: () -> Unit,
    onScroll: (Int, Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val view = remember { PrototypeFrameView(context) }
    AndroidView(factory = { view }, update = {
        it.configure(frame, baseUrl, documentWidth, documentHeight, scale, scrolls, active, initialX, initialY,
            closesOverlayOnEscape, onInteraction, onRelease, onEscape, onScroll)
    }, modifier = modifier.semantics { this.contentDescription = "Prototype screen" })
    DisposableEffect(view) { onDispose { view.dispose() } }
}

private data class PrototypeEntry(
    val key: UUID = UUID.randomUUID(),
    val frameID: String,
    val transition: ProtoTransition = ProtoTransition.Instant,
    val duration: Int = 0,
    val overlay: ProtoOverlaySettings? = null,
    val anchorX: Float? = null,
    val anchorY: Float? = null,
    val scrollX: Int = 0,
    val scrollY: Int = 0,
)

private data class PrototypePressRevert(val overlay: Boolean, val key: UUID)

@Composable
fun PrototypePlayerDialog(model: CanvasModel, startFrameID: String, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        PrototypePlayerScreen(model, startFrameID, onClose)
    }
}

@Composable
private fun PrototypePlayerScreen(model: CanvasModel, startFrameID: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var stack by remember { mutableStateOf(listOf(PrototypeEntry(frameID = startFrameID))) }
    var overlays by remember { mutableStateOf(listOf<PrototypeEntry>()) }
    var activeTransition by remember { mutableStateOf(ProtoTransition.Instant) }
    var activeDuration by remember { mutableStateOf(0) }
    var reversingTransition by remember { mutableStateOf(false) }
    var scaling by remember { mutableStateOf(PrototypeScaling.Auto) }
    var baseScrollX by remember { mutableStateOf(0) }
    var baseScrollY by remember { mutableStateOf(0) }
    var notice by remember { mutableStateOf<String?>(null) }
    var pressRevert by remember { mutableStateOf<PrototypePressRevert?>(null) }
    val loadedHtml = remember { mutableStateMapOf<String, String>() }
    val loadingFrames = remember { mutableStateMapOf<String, Boolean>() }

    fun frame(id: String) = model.board?.frames?.find { it.id == id }
    fun frameWithHtml(id: String): Frame? {
        val value = frame(id) ?: return null
        if (value.hasPreview) return value
        return loadedHtml[id]?.let { value.copy(html = it, content = FrameContent.Snapshot) }
    }
    fun flash(message: String) {
        notice = message
    }
    suspend fun loadFrame(id: String) {
        val existing = frame(id) ?: return
        if (existing.hasPreview || loadedHtml.containsKey(id) || loadingFrames[id] == true) return
        loadingFrames[id] = true
        try {
            val page = model.client.json(viewPath(model.id, listOf(id)))
            val view = readViews(page, listOf(id))[id]
            val html = view?.optString("html")
            if (!html.isNullOrEmpty()) loadedHtml[id] = html else flash("This screen could not be loaded.")
        } catch (_: Exception) {
            flash("This screen could not be loaded.")
        } finally {
            loadingFrames.remove(id)
        }
    }

    val currentEntry = stack.lastOrNull() ?: PrototypeEntry(frameID = startFrameID)
    LaunchedEffect(startFrameID) { loadFrame(startFrameID) }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(2400)
            notice = null
        }
    }

    fun isTop(entry: PrototypeEntry) = overlays.lastOrNull()?.key == entry.key || (overlays.isEmpty() && stack.lastOrNull()?.key == entry.key)
    fun closeOverlay() {
        val leaving = overlays.lastOrNull() ?: return
        activeTransition = leaving.transition
        activeDuration = leaving.duration
        overlays = overlays.dropLast(1)
    }
    fun back() {
        if (overlays.isNotEmpty()) {
            closeOverlay()
            return
        }
        if (stack.size < 2) return
        val leaving = stack.last()
        activeTransition = leaving.transition
        activeDuration = leaving.duration
        reversingTransition = true
        stack = stack.dropLast(1)
        val target = stack.lastOrNull()
        baseScrollX = target?.scrollX ?: 0
        baseScrollY = target?.scrollY ?: 0
    }
    fun navigate(target: String, transition: ProtoTransition, duration: Int): Boolean {
        if (frame(target) == null) {
            flash("That screen is no longer on the canvas.")
            return false
        }
        if (stack.isNotEmpty()) stack = stack.dropLast(1) + stack.last().copy(scrollX = baseScrollX, scrollY = baseScrollY)
        val entry = PrototypeEntry(frameID = target, transition = transition, duration = duration)
        activeTransition = transition
        activeDuration = duration
        reversingTransition = false
        overlays = emptyList()
        baseScrollX = 0; baseScrollY = 0
        stack += entry
        if (stack.size > 50) stack = stack.takeLast(50)
        scope.launch { loadFrame(target) }
        return true
    }
    fun baseLayout(stageWidth: Float, stageHeight: Float): PrototypeScreenLayout? {
        val shown = frameWithHtml(currentEntry.frameID) ?: return null
        return prototypeLayout(shown.width, shown.height, stageWidth, stageHeight, scaling, context.resources.displayMetrics.density)
    }
    fun baseBox(stageWidth: Float, stageHeight: Float): Triple<Float, Float, PrototypeScreenLayout>? {
        val layout = baseLayout(stageWidth, stageHeight) ?: return null
        return Triple(layout.originX(stageWidth), layout.originY(stageHeight), layout)
    }
    fun overlayScale(frame: Frame, settings: ProtoOverlaySettings, baseScale: Float, stageWidth: Float, stageHeight: Float): Float {
        if (frame.width <= 0 || frame.height <= 0) return 1f
        if (settings.position != ProtoOverlayPosition.Center) return baseScale
        val fit = min(stageWidth * .94f / frame.width, stageHeight * .94f / frame.height)
        return min(baseScale, fit)
    }
    fun overlayOrigin(
        settings: ProtoOverlaySettings, width: Float, height: Float,
        base: Triple<Float, Float, PrototypeScreenLayout>, stageWidth: Float, stageHeight: Float,
        anchorX: Float?, anchorY: Float?, scrollX: Int = baseScrollX, scrollY: Int = baseScrollY,
    ): Pair<Float, Float> {
        val (baseX, baseY, layout) = base
        return when (settings.position) {
            ProtoOverlayPosition.Center -> (stageWidth - width) / 2 to (stageHeight - height) / 2
            ProtoOverlayPosition.Anchor -> {
                if (anchorX != null && anchorY != null)
                    baseX + anchorX * layout.scale - scrollX to baseY + anchorY * layout.scale - scrollY
                else (stageWidth - width) / 2 to (stageHeight - height) / 2
            }
            else -> {
                val left = max(0f, baseX)
                val top = max(0f, baseY)
                val right = min(stageWidth, baseX + layout.contentWidth)
                val bottom = min(stageHeight, baseY + layout.contentHeight)
                val visibleWidth = max(0f, right - left)
                val visibleHeight = max(0f, bottom - top)
                val x = when (settings.position) {
                    ProtoOverlayPosition.TopLeft, ProtoOverlayPosition.BottomLeft -> left
                    ProtoOverlayPosition.TopRight, ProtoOverlayPosition.BottomRight -> left + visibleWidth - width
                    else -> left + (visibleWidth - width) / 2
                }
                val y = when (settings.position) {
                    ProtoOverlayPosition.TopLeft, ProtoOverlayPosition.TopCenter, ProtoOverlayPosition.TopRight -> top
                    else -> top + visibleHeight - height
                }
                x to y
            }
        }
    }
    fun anchorDesignPoint(interaction: PrototypeInteraction, activation: PrototypeActivation, source: PrototypeEntry, stageWidth: Float, stageHeight: Float): Pair<Float, Float>? {
        val settings = interaction.overlay ?: return null
        if (settings.position != ProtoOverlayPosition.Anchor) return null
        val trigger = activation.triggerRect ?: return null
        val base = baseBox(stageWidth, stageHeight) ?: return null
        var sourceScale = base.third.scale
        var sourceX = base.first
        var sourceY = base.second
        val sourceFrame = frame(source.frameID)
        if (source.overlay != null && sourceFrame != null) {
            val sourceSettings = source.overlay
            sourceScale = overlayScale(sourceFrame, sourceSettings, base.third.scale, stageWidth, stageHeight)
            val width = sourceFrame.width * sourceScale
            val height = sourceFrame.height * sourceScale
            val origin = overlayOrigin(sourceSettings, width, height, base, stageWidth, stageHeight, source.anchorX, source.anchorY)
            sourceX = origin.first; sourceY = origin.second
        }
        val stageX = sourceX + (trigger.x + settings.offsetX) * sourceScale
        val stageY = sourceY + (trigger.y + settings.offsetY) * sourceScale
        if (base.third.scale == 0f) return null
        return (stageX - base.first) / base.third.scale to (stageY - base.second) / base.third.scale
    }
    fun openOverlay(target: String, interaction: PrototypeInteraction, activation: PrototypeActivation, source: PrototypeEntry, stageWidth: Float, stageHeight: Float, swap: Boolean): Boolean {
        if (frame(target) == null) {
            flash("That screen is no longer on the canvas.")
            return false
        }
        val settings = interaction.overlay ?: ProtoOverlaySettings()
        val anchor = anchorDesignPoint(interaction, activation, source, stageWidth, stageHeight)
        val entry = PrototypeEntry(frameID = target, transition = interaction.transition, duration = interaction.duration,
            overlay = settings, anchorX = anchor?.first, anchorY = anchor?.second)
        activeTransition = interaction.transition
        activeDuration = interaction.duration
        reversingTransition = false
        overlays = if (swap && overlays.isNotEmpty()) overlays.dropLast(1) + entry else overlays + entry
        if (overlays.size > 20) overlays = overlays.takeLast(20)
        scope.launch { loadFrame(target) }
        return true
    }
    fun perform(activation: PrototypeActivation, source: PrototypeEntry, stageWidth: Float, stageHeight: Float) {
        if (!isTop(source)) return
        val interaction = activation.interaction
        var openedKey: UUID? = null
        var openedOverlay = false
        when (interaction.action) {
            ProtoActionKind.Navigate -> if (navigate(interaction.target ?: return, interaction.transition, interaction.duration)) {
                openedKey = stack.lastOrNull()?.key
            }
            ProtoActionKind.Back -> back()
            ProtoActionKind.Overlay -> if (openOverlay(interaction.target ?: return, interaction, activation, source, stageWidth, stageHeight, false)) {
                openedKey = overlays.lastOrNull()?.key; openedOverlay = true
            }
            ProtoActionKind.SwapOverlay -> if (openOverlay(interaction.target ?: return, interaction, activation, source, stageWidth, stageHeight, true)) {
                openedKey = overlays.lastOrNull()?.key; openedOverlay = true
            }
            ProtoActionKind.CloseOverlay -> closeOverlay()
            ProtoActionKind.Url -> interaction.target?.let { openBrowser(context, it) }
            ProtoActionKind.ScrollTo -> Unit
        }
        if (activation.press && openedKey != null) pressRevert = PrototypePressRevert(openedOverlay, openedKey)
    }
    fun releasePress() {
        val revert = pressRevert ?: return
        pressRevert = null
        if (revert.overlay) {
            if (overlays.lastOrNull()?.key == revert.key) closeOverlay()
        } else if (overlays.isEmpty() && stack.lastOrNull()?.key == revert.key) back()
    }
    fun escapePressed() {
        if (overlays.isNotEmpty()) closeOverlay() else onClose()
    }
    fun restart() {
        activeTransition = ProtoTransition.Instant
        reversingTransition = false
        pressRevert = null
        overlays = emptyList()
        baseScrollX = 0; baseScrollY = 0
        stack = listOf(PrototypeEntry(frameID = startFrameID))
    }

    androidx.activity.compose.BackHandler {
        if (overlays.isNotEmpty()) closeOverlay() else if (stack.size > 1) back() else onClose()
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().background(ComposeColor.Black).pointerInput(Unit) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                waitForUpOrCancellation()
                releasePress()
            }
        },
    ) {
        val stageWidth = constraints.maxWidth.toFloat()
        val stageHeight = constraints.maxHeight.toFloat()
        val density = context.resources.displayMetrics.density
        val duration = activeDuration.coerceIn(0, 5000)

        AnimatedContent(
            targetState = currentEntry,
            transitionSpec = {
                val spec = tween<androidx.compose.ui.unit.IntOffset>(duration)
                val alpha = tween<Float>(duration)
                when (activeTransition) {
                    ProtoTransition.Instant -> EnterTransition.None togetherWith ExitTransition.None
                    ProtoTransition.Dissolve -> if (reversingTransition)
                        EnterTransition.None togetherWith fadeOut(alpha)
                    else fadeIn(alpha) togetherWith ExitTransition.None
                    ProtoTransition.SlideLeft -> if (reversingTransition)
                        EnterTransition.None togetherWith slideOutHorizontally(spec) { it }
                    else slideInHorizontally(spec) { it } togetherWith ExitTransition.None
                    ProtoTransition.SlideRight -> if (reversingTransition)
                        EnterTransition.None togetherWith slideOutHorizontally(spec) { -it }
                    else slideInHorizontally(spec) { -it } togetherWith ExitTransition.None
                    ProtoTransition.SlideUp -> if (reversingTransition)
                        EnterTransition.None togetherWith slideOutVertically(tween(duration)) { it }
                    else slideInVertically(tween(duration)) { it } togetherWith ExitTransition.None
                    ProtoTransition.SlideDown -> if (reversingTransition)
                        EnterTransition.None togetherWith slideOutVertically(tween(duration)) { -it }
                    else slideInVertically(tween(duration)) { -it } togetherWith ExitTransition.None
                    ProtoTransition.PushLeft -> if (reversingTransition)
                        slideInHorizontally(spec) { -it } togetherWith slideOutHorizontally(spec) { it }
                    else slideInHorizontally(spec) { it } togetherWith slideOutHorizontally(spec) { -it }
                    ProtoTransition.PushRight -> if (reversingTransition)
                        slideInHorizontally(spec) { it } togetherWith slideOutHorizontally(spec) { -it }
                    else slideInHorizontally(spec) { -it } togetherWith slideOutHorizontally(spec) { it }
                }
            },
            label = "prototype-screen",
        ) { entry ->
            val shown = frameWithHtml(entry.frameID)
            val outgoingOnTop = reversingTransition && activeTransition != ProtoTransition.Instant &&
                activeTransition != ProtoTransition.PushLeft && activeTransition != ProtoTransition.PushRight
            val target = entry.key == currentEntry.key
            val layer = if (outgoingOnTop) (if (target) 0f else 1f) else (if (target) 1f else 0f)
            if (shown == null) {
                Box(Modifier.fillMaxSize().zIndex(layer), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("This screen is no longer on the canvas.", color = ComposeColor.White)
                        TextButton(onClick = ::back, enabled = stack.size > 1 || overlays.isNotEmpty()) { Text("Back") }
                    }
                }
            } else if (!shown.hasPreview) {
                Box(Modifier.fillMaxSize().zIndex(layer), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = ComposeColor.White) }
            } else {
                val layout = prototypeLayout(shown.width, shown.height, stageWidth, stageHeight, scaling, density)
                PrototypeFrameSurface(
                    frame = shown,
                    baseUrl = model.client.server.origin,
                    documentWidth = layout.documentWidth,
                    documentHeight = layout.documentHeight,
                    scale = layout.scale,
                    scrolls = layout.scrolls,
                    active = overlays.isEmpty() && entry.key == currentEntry.key,
                    initialX = entry.scrollX,
                    initialY = entry.scrollY,
                    closesOverlayOnEscape = overlays.isNotEmpty(),
                    onInteraction = { activation -> perform(activation, entry, stageWidth, stageHeight) },
                    onRelease = ::releasePress,
                    onEscape = ::escapePressed,
                    onScroll = { x, y -> baseScrollX = x; baseScrollY = y },
                    modifier = Modifier.fillMaxSize().zIndex(layer),
                )
            }
        }

        val base = currentEntry.let { entry ->
            frameWithHtml(entry.frameID)?.let { shown ->
                val layout = prototypeLayout(shown.width, shown.height, stageWidth, stageHeight, scaling, density)
                Triple(layout.originX(stageWidth), layout.originY(stageHeight), layout)
            }
        }
        overlays.forEachIndexed { index, entry ->
            androidx.compose.runtime.key(entry.key) {
                val overlayFrame = frameWithHtml(entry.frameID)
                val settings = entry.overlay ?: ProtoOverlaySettings()
                if (overlayFrame != null && base != null) {
                    val scale = overlayScale(overlayFrame, settings, base.third.scale, stageWidth, stageHeight)
                    val overlayWidth = overlayFrame.width * scale
                    val overlayHeight = overlayFrame.height * scale
                    val origin = overlayOrigin(settings, overlayWidth, overlayHeight, base, stageWidth, stageHeight, entry.anchorX, entry.anchorY)
                    Box(Modifier.fillMaxSize()) {
                        Box(
                            Modifier.fillMaxSize()
                                .background(if (settings.backdrop) ComposeColor.Black.copy(alpha = .45f) else ComposeColor.Transparent)
                                .clickable { if (settings.closeOutside) closeOverlay() },
                        )
                        val densityState = LocalDensity.current
                        Box(
                            Modifier.offset { IntOffset(origin.first.roundToInt(), origin.second.roundToInt()) }
                                .requiredSize(with(densityState) { overlayWidth.toDp() }, with(densityState) { overlayHeight.toDp() })
                                .clip(RectangleShape),
                        ) {
                            var shownOverlay by remember(entry.key) { mutableStateOf(false) }
                            LaunchedEffect(entry.key) { shownOverlay = true }
                            androidx.compose.animation.AnimatedVisibility(
                                visible = shownOverlay,
                                enter = prototypeEnterTransition(entry.transition, entry.duration),
                                exit = ExitTransition.None,
                                modifier = Modifier.fillMaxSize(),
                            ) {
                                if (overlayFrame.hasPreview) {
                                    PrototypeFrameSurface(
                                        frame = overlayFrame,
                                        baseUrl = model.client.server.origin,
                                        documentWidth = overlayFrame.width,
                                        documentHeight = overlayFrame.height,
                                        scale = scale,
                                        scrolls = false,
                                        active = index == overlays.lastIndex,
                                        initialX = null,
                                        initialY = null,
                                        closesOverlayOnEscape = true,
                                        onInteraction = { activation -> perform(activation, entry, stageWidth, stageHeight) },
                                        onRelease = ::releasePress,
                                        onEscape = ::escapePressed,
                                        onScroll = { _, _ -> },
                                        modifier = Modifier.fillMaxSize(),
                                    )
                                } else {
                                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = ComposeColor.White) }
                                }
                            }
                        }
                    }
                }
            }
        }

        PrototypeChrome(
            scaling = scaling,
            onScaling = { scaling = it; baseScrollX = 0; baseScrollY = 0 },
            canBack = stack.size > 1 || overlays.isNotEmpty(),
            onBack = ::back,
            onRestart = ::restart,
            onClose = onClose,
            modifier = Modifier.align(Alignment.TopCenter),
        )
        PrototypePager(model, currentEntry.frameID, onNavigate = { navigate(it, ProtoTransition.Instant, 0) }, modifier = Modifier.align(Alignment.BottomCenter))
        notice?.let {
            Surface(
                color = ComposeColor.Black.copy(alpha = .72f),
                shape = RoundedCornerShape(50),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 72.dp),
            ) { Text(it, color = ComposeColor.White, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)) }
        }
    }
}

@Composable
private fun PrototypeChrome(
    scaling: PrototypeScaling,
    onScaling: (PrototypeScaling) -> Unit,
    canBack: Boolean,
    onBack: () -> Unit,
    onRestart: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        PrototypeChromeButton("Close prototype", onClick = onClose) { Icon(DoopIcons.Close, null, tint = ComposeColor.White) }
        Spacer(Modifier.weight(1f))
        var menu by remember { mutableStateOf(false) }
        Box {
            PrototypeChromeButton("Prototype scaling", onClick = { menu = true }) { Icon(DoopIcons.FitScreen, null, tint = ComposeColor.White) }
            DropdownMenu(menu, { menu = false }) {
                PrototypeScaling.entries.forEach { mode ->
                    DropdownMenuItem(text = { Text((if (mode == scaling) "✓ " else "") + mode.label) }, onClick = { menu = false; onScaling(mode) })
                }
            }
        }
        PrototypeChromeButton("Prototype back", enabled = canBack, onClick = onBack) { Icon(DoopIcons.ArrowBack, null, tint = ComposeColor.White) }
        PrototypeChromeButton("Restart prototype", onClick = onRestart) { Icon(DoopIcons.Refresh, null, tint = ComposeColor.White) }
    }
}

@Composable
private fun PrototypeChromeButton(label: String, enabled: Boolean = true, onClick: () -> Unit, content: @Composable () -> Unit) {
    Surface(
        shape = CircleShape,
        color = ComposeColor.Black.copy(alpha = if (enabled) .58f else .28f),
        modifier = Modifier.padding(horizontal = 3.dp).size(42.dp),
    ) {
        IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(42.dp).semantics { this.contentDescription = label }, content = content)
    }
}

@Composable
private fun PrototypePager(model: CanvasModel, currentFrameID: String, onNavigate: (String) -> Unit, modifier: Modifier = Modifier) {
    val board = model.board ?: return
    val shown = board.frames.find { it.id == currentFrameID } ?: return
    if (shown.hidden || isCanvasElementHtml(shown.html)) return
    val page = board.pageOf(shown)
    val frames = board.frames.filter { !it.hidden && !isCanvasElementHtml(it.html) && board.pageOf(it) == page }
        .sortedWith(compareBy<Frame> { it.y }.thenBy { it.x })
    if (frames.size < 2) return
    val index = frames.indexOfFirst { it.id == currentFrameID }
    if (index < 0) return
    Surface(color = ComposeColor.Black.copy(alpha = .58f), shape = RoundedCornerShape(50), modifier = modifier.padding(bottom = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.height(40.dp)) {
            PagerButton("Previous frame", index > 0, true) { onNavigate(frames[index - 1].id) }
            Text("${index + 1} / ${frames.size}", color = ComposeColor.White, fontSize = 13.sp, fontWeight = FontWeight.Medium, modifier = Modifier.width(64.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            PagerButton("Next frame", index + 1 < frames.size, false) { onNavigate(frames[index + 1].id) }
        }
    }
}

@Composable
private fun PagerButton(label: String, enabled: Boolean, left: Boolean, action: () -> Unit) {
    IconButton(onClick = action, enabled = enabled, modifier = Modifier.size(44.dp, 40.dp)) {
        Icon(if (left) DoopIcons.ChevronLeft else DoopIcons.ChevronRight, label, tint = ComposeColor.White.copy(alpha = if (enabled) 1f else .38f), modifier = Modifier.size(18.dp))
    }
}
