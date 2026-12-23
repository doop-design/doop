package design.doop.android

import android.content.ComponentName
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.AnimatedVectorDrawable
import android.os.Build
import android.view.ContextThemeWrapper
import androidx.core.content.res.use
import androidx.core.graphics.drawable.toBitmap
import androidx.core.splashscreen.R as Splash
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LaunchThemeTest {
    @Test fun lightLaunchUsesInkOnPaper() =
        checkLaunch(Configuration.UI_MODE_NIGHT_NO, 0xFFFDFDFD.toInt(), 0xFF111111.toInt())

    @Test fun darkLaunchUsesLightInkOnCharcoal() =
        checkLaunch(Configuration.UI_MODE_NIGHT_YES, 0xFF101113.toInt(), 0xFFF2F2F2.toInt())

    private fun checkLaunch(night: Int, paper: Int, ink: Int) {
        val app = ApplicationProvider.getApplicationContext<Context>()
        val activity = ComponentName(app, MainActivity::class.java)
        val theme = app.packageManager.getActivityInfo(activity, 0).themeResource
        val config = Configuration(app.resources.configuration).apply {
            uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
        }
        val launch = ContextThemeWrapper(app.createConfigurationContext(config), theme)
        val attributes = intArrayOf(
            Splash.attr.windowSplashScreenBackground,
            Splash.attr.windowSplashScreenAnimatedIcon,
            Splash.attr.postSplashScreenTheme,
        )
        launch.obtainStyledAttributes(attributes).use {
            assertEquals(paper, it.getColor(0, Color.TRANSPARENT))
            val splash = checkNotNull(it.getDrawable(1))
            assertEquals(Build.VERSION.SDK_INT >= 31, splash is AnimatedVectorDrawable)
            val mark = splash.toBitmap(96, 96)
            val resting = checkNotNull(launch.getDrawable(R.drawable.doop_launch_mark)).toBitmap(96, 96)
            assertEquals("Launch and session restoration must share a resting pose", true, resting.sameAs(mark))
            assertEquals(ink, mark.getPixel(50, 48))
            assertEquals(ink, mark.getPixel(40, 56))
            assertEquals(Color.TRANSPARENT, mark.getPixel(40, 40))
            val content = ContextThemeWrapper(launch, it.getResourceId(2, 0))
            content.obtainStyledAttributes(intArrayOf(android.R.attr.windowBackground)).use { window ->
                assertEquals(paper, window.getColor(0, Color.TRANSPARENT))
            }
        }
    }
}
