package at.govee.h5075test
import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale

class MainActivity : Activity() {
 private lateinit var output: TextView
 private lateinit var button: Button
 private val handler = Handler(Looper.getMainLooper())
 private val manager by lazy { getSystemService(BLUETOOTH_SERVICE) as BluetoothManager }
 private var scanning = false
 private var seen = 0
 private val stopTask = Runnable { stopScan(); output.append("\nScan beendet.") }
 private val callback = object : ScanCallback() {
   override fun onScanResult(callbackType: Int, result: ScanResult) {
     val r = result.scanRecord ?: return
     val name = r.deviceName ?: "Unbekannt"
     val data = r.getManufacturerSpecificData(0xEC88)
     if (!name.contains("5075", ignoreCase = true) && data == null) return
     seen++
     val decoded = decode(data)
     runOnUiThread {
       output.text = buildString {
         append("Gefunden: ").append(name).append("\nPakete: ").append(seen).append("\n")
         if (decoded != null)
           append(String.format(Locale.GERMANY, "Temperatur: %.1f °C\nFeuchtigkeit: %.1f %%", decoded.first, decoded.second))
         else append("Warte auf Temperaturdaten …")
       }
     }
   }
   override fun onScanFailed(errorCode: Int) { runOnUiThread { output.text = "Scanfehler: " + errorCode }; scanning = false }
 }
 private fun decode(data: ByteArray?): Pair<Double, Double>? {
   if (data == null || data.size < 5 || data[0].toInt() != 0) return null
   val raw = ((data[1].toInt() and 255) shl 16) or ((data[2].toInt() and 255) shl 8) or (data[3].toInt() and 255)
   val negative = raw and 0x800000 != 0
   val value = raw and 0x7FFFFF
   val temp = (value / 10000.0) * (if (negative) -1 else 1)
   val humidity = (value % 1000) / 10.0
   return if (temp in -40.0..80.0 && humidity in 0.0..100.0) temp to humidity else null
 }
 override fun onCreate(savedInstanceState: Bundle?) {
   super.onCreate(savedInstanceState)
   val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32,48,32,24) }
   button = Button(this).apply { text = "Sensor suchen"; setOnClickListener { if (scanning) stopScan() else begin() } }
   output = TextView(this).apply { text = "Govee H5075 Bluetooth-Test"; textSize = 20f }
   layout.addView(button); layout.addView(output); setContentView(layout)
 }
 private fun begin() {
   val perm = if (Build.VERSION.SDK_INT >= 31) Manifest.permission.BLUETOOTH_SCAN else Manifest.permission.ACCESS_FINE_LOCATION
   if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(perm), 50); return }
   val adapter = manager.adapter
   if (adapter == null || !adapter.isEnabled) { output.text = "Bluetooth einschalten."; return }
   val scanner = adapter.bluetoothLeScanner ?: run { output.text = "Bluetooth LE nicht verfügbar."; return }
   seen = 0
   try {
     scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
     scanning = true; button.text = "Stoppen"; output.text = "Suche nach Govee …"
     handler.postDelayed(stopTask, 30000)
   } catch (ex: SecurityException) { output.text = "Bluetooth-Berechtigung fehlt." }
 }
 private fun stopScan() {
   if (!scanning) return
   handler.removeCallbacks(stopTask)
   try { manager.adapter?.bluetoothLeScanner?.stopScan(callback) } catch (_: SecurityException) {}
   scanning = false; button.text = "Erneut suchen"
 }
 override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, grants: IntArray) {
   super.onRequestPermissionsResult(code, permissions, grants)
   if (code == 50 && grants.firstOrNull() == PackageManager.PERMISSION_GRANTED) begin()
 }
 override fun onDestroy() { stopScan(); super.onDestroy() }
}