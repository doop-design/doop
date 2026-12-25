package design.doop.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PrototypeTest {
    private fun attrs(vararg pairs: Pair<String, Any?>) = JSONObject().apply { pairs.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) } }

    @Test fun parsesSingleAndJsonInteractionsInOrderWithACap() {
        val many = JSONArray()
        repeat(25) { index -> many.put(JSONObject().put("on", "click").put("action", "navigate:f$index")) }
        val parsed = PrototypeInteractionParser.parse(attrs(
            "protoOn" to "click", "protoAction" to "back",
            "protoTransition" to "dissolve", "protoDuration" to "700",
            "protoInteractions" to many.toString(),
        ))
        assertEquals(20, parsed.size)
        assertEquals(ProtoTriggerKind.Click, parsed[0].trigger)
        assertEquals(ProtoActionKind.Back, parsed[0].action)
        assertEquals(ProtoTransition.Dissolve, parsed[0].transition)
        assertEquals(700, parsed[0].duration)
        assertEquals("f0", parsed[1].target)
    }

    @Test fun rejectsInvalidActionsTargetsAndUrls() {
        fun one(on: String, action: String) = PrototypeInteractionParser.parse(attrs("protoOn" to on, "protoAction" to action))
        assertTrue(one("click", "navigate:bad target").isEmpty())
        assertTrue(one("click", "url:javascript:alert(1)").isEmpty())
        assertTrue(one("delay:", "back").isEmpty())
        assertTrue(one("key:", "back").isEmpty())
        assertTrue(one("hover", "scroll-to:").isEmpty())
        val url = one("press", "url:https://example.com/a b").single()
        assertEquals(ProtoActionKind.Url, url.action)
        assertEquals("https://example.com/a%20b", url.target)
    }

    @Test fun parsesDelaysKeysDurationsAndCapsThem() {
        val parsed = PrototypeInteractionParser.parse(attrs(
            "protoOn" to "delay:9999999", "protoAction" to "back", "protoDuration" to "9999999",
        )).single()
        assertEquals(ProtoTriggerKind.Delay, parsed.trigger)
        assertEquals(600000, parsed.delay)
        assertEquals(5000, parsed.duration)
        val key = PrototypeInteractionParser.parse(attrs("protoOn" to "key:Space", "protoAction" to "back")).single()
        assertEquals(" ", key.key)
    }

    @Test fun overlayDefaultsAndAnchorOffsetsMatchTheSharedParser() {
        val center = PrototypeInteractionParser.parse(attrs("protoOn" to "click", "protoAction" to "overlay:abc")).single().overlay!!
        assertEquals(ProtoOverlayPosition.Center, center.position)
        assertTrue(center.closeOutside)
        assertTrue(center.backdrop)
        val anchored = PrototypeInteractionParser.parse(attrs(
            "protoOn" to "click", "protoAction" to "swap-overlay:abc",
            "protoOverlayPosition" to "anchor", "protoOverlayOffset" to "12.4,-30",
            "protoOverlayCloseOutside" to "false", "protoOverlayBackdrop" to "true",
        )).single().overlay!!
        assertEquals(ProtoOverlayPosition.Anchor, anchored.position)
        assertEquals(12f, anchored.offsetX)
        assertEquals(-30f, anchored.offsetY)
        assertFalse(anchored.closeOutside)
        assertTrue(anchored.backdrop)
        val json = PrototypeInteractionParser.parse(attrs("protoInteractions" to
            """{"on":"click","action":"overlay:abc","position":"top-right","closeOutside":false,"backdrop":true}""")).single().overlay!!
        assertEquals(ProtoOverlayPosition.TopRight, json.position)
        assertFalse(json.closeOutside)
        assertTrue(json.backdrop)
    }

    @Test fun scalingModesMatchTheWebPlayersLayoutRules() {
        val ordinary = prototypeLayout(390f, 844f, 780f, 1688f, PrototypeScaling.Auto, 2f)
        assertFalse(ordinary.scrolls)
        assertEquals(2f, ordinary.scale, .001f)
        val long = prototypeLayout(390f, 3000f, 390f, 844f, PrototypeScaling.Auto, 1f)
        assertTrue(long.scrolls)
        assertEquals(1f, long.scale, .001f)
        val fill = prototypeLayout(390f, 844f, 780f, 1688f, PrototypeScaling.Fill, 2f)
        assertFalse(fill.scrolls)
        assertEquals(2f, fill.scale, .001f)
        val responsive = prototypeLayout(390f, 844f, 800f, 900f, PrototypeScaling.Responsive, 2f)
        assertEquals(400f, responsive.documentWidth, .001f)
        assertEquals(450f, responsive.documentHeight, .001f)
        assertEquals(2f, responsive.scale, .001f)
    }

    @Test fun recognizesStandaloneCanvasElementsOnlyOnTheBodyTag() {
        assertTrue(isCanvasElementHtml("""<html><body data-doop-canvas-element="true"><div></div></body></html>"""))
        assertFalse(isCanvasElementHtml("""<html><body><div data-doop-canvas-element="true"></div></body></html>"""))
        assertFalse(isCanvasElementHtml("""<html><body></body></html>"""))
    }
}
