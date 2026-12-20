package studio.pilot
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.compose.ui.platform.ComposeView
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

class Demo : ComponentActivity() {
 override fun onCreate(savedInstanceState: Bundle?) {
  super.onCreate(savedInstanceState)
  setContentView(ComposeView(this).apply { setContent {
   CompositionLocalProvider(LocalDensity provides Density(1f,1f)) {
    Column {
     Spacer(Modifier.height(160.dp))
     studio.checkout.SelectedLayer()
     Spacer(Modifier.height(10.dp))
     studio.narrow.SelectedLayer()
     Spacer(Modifier.height(10.dp))
     studio.offers.SelectedLayer()
     Spacer(Modifier.height(10.dp))
     studio.wide.SelectedLayer()
    }
   }
  }})
 }
}
