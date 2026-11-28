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
import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Color
import android.view.View
import android.widget.ScrollView
import java.text.SimpleDateFormat
import java.util.Date

private data class Reading(val time: Long, val temp: Double, val humidity: Double)
private class History(context: Context) : SQLiteOpenHelper(context, "readings.db", null, 1) {
 override fun onCreate(db: SQLiteDatabase) {
   db.execSQL("CREATE TABLE readings (id INTEGER PRIMARY KEY, time INTEGER NOT NULL, temp REAL NOT NULL, humidity REAL NOT NULL)")
   db.execSQL("CREATE INDEX readings_time ON readings(time)")
 }
 override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}
 fun add(r: Reading) {
   writableDatabase.insertOrThrow("readings", null, ContentValues().apply {
     put("time", r.time); put("temp", r.temp); put("humidity", r.humidity)
   })
 }
 fun since(start: Long): List<Reading> {
   val rows = mutableListOf<Reading>()
   readableDatabase.rawQuery("SELECT time,temp,humidity FROM readings WHERE time >= ? ORDER BY time,id", arrayOf(start.toString())).use {
     while (it.moveToNext()) rows.add(Reading(it.getLong(0),it.getDouble(1),it.getDouble(2)))
   }
   return rows
 }
}
private class HistoryChart(context: Context, private val humidity: Boolean) : View(context) {
 private val p = Paint(Paint.ANTI_ALIAS_FLAG)
 private var rows = emptyList<Reading>()
 private var start = 0L
 private var end = 1L
 fun update(data: List<Reading>, from: Long, to: Long) { rows=data; start=from; end=to; invalidate() }
 override fun onDraw(c: Canvas) {
   super.onDraw(c)
   val d = resources.displayMetrics.density
   val l=52*d; val r=width-12*d; val t=36*d; val b=height-30*d
   if(r<=l || b<=t) return
   p.color=Color.DKGRAY; p.textSize=13*d
   c.drawText(if(humidity) "Luftfeuchte (%)" else "Temperatur (°C)", l, 19*d,p)
   val values=rows.map { if(humidity) it.humidity else it.temp }
   val lo=if(humidity) 0.0 else (values.minOrNull()?.minus(1) ?: 0.0)
   val hi=if(humidity) 100.0 else (values.maxOrNull()?.plus(1) ?: 30.0)
   fun y(v:Double)=b-((v-lo)/(hi-lo)*(b-t)).toFloat()
   for(i in 0..4) {
     val v=lo+(hi-lo)*i/4
     p.color=Color.LTGRAY; c.drawLine(l,y(v),r,y(v),p)
     p.color=Color.DKGRAY; c.drawText(String.format(Locale.GERMANY,"%.1f",v),2*d,y(v)+4*d,p)
   }
   if(humidity) { p.color=Color.rgb(80,150,90); for(v in listOf(40.0,50.0)) c.drawLine(l,y(v),r,y(v),p) }
   val fmt=SimpleDateFormat("dd.MM. HH:mm",Locale.GERMANY)
   p.color=Color.DKGRAY; p.textSize=10*d
   c.drawText(fmt.format(Date(start)),l,b+17*d,p)
   val label=fmt.format(Date(end)); c.drawText(label,r-p.measureText(label),b+17*d,p)
   p.color=Color.rgb(25,95,170)
   // Points only: no interpolation across periods without observations.
   rows.forEach { row ->
     val x=l+((row.time-start).toDouble()/(end-start).coerceAtLeast(1)*(r-l)).toFloat()
     c.drawCircle(x,y(if(humidity) row.humidity else row.temp),2*d,p)
   }
   if(rows.isEmpty()) { p.color=Color.DKGRAY; c.drawText("Keine lokalen Messungen",l,t+20*d,p) }
 }
}

class MainActivity : Activity() {
 private lateinit var output: TextView
 private lateinit var button: Button
 private lateinit var history: History
 private lateinit var temperatureChart: HistoryChart
 private lateinit var humidityChart: HistoryChart
 private lateinit var historyLabel: TextView
 private var days = 1
 private var targetAddress: String? = null
 private var lastRefresh = 0L
 private fun refreshHistory() {
   val now=System.currentTimeMillis()
   val start=now-days*86400000L
   val rows=history.since(start)
   historyLabel.text="Lokal aufgezeichnet: "+rows.size+" Messungen · keine Sensor-Historie"
   temperatureChart.update(rows,start,now)
   humidityChart.update(rows,start,now)
 }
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
     if (name.equals("H5075_9F29", ignoreCase = true)) targetAddress = result.device.address
     if (targetAddress == null || result.device.address != targetAddress) return
     seen++
     val decoded = decode(data)
     runOnUiThread {
       if (decoded != null) {
         val now=System.currentTimeMillis()
         history.add(Reading(now,decoded.first,decoded.second))
         if(now-lastRefresh>=2000) { refreshHistory(); lastRefresh=now }
       }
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
   val temp = (value / 1000 / 10.0) * (if (negative) -1 else 1)
   val humidity = (value % 1000) / 10.0
   return if (temp in -40.0..80.0 && humidity in 0.0..100.0) temp to humidity else null
 }
 override fun onCreate(savedInstanceState: Bundle?) {
   super.onCreate(savedInstanceState)
   val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32,48,32,24) }
   button = Button(this).apply { text = "Sensor suchen"; setOnClickListener { if (scanning) stopScan() else begin() } }
   output = TextView(this).apply { text = "Govee H5075 Bluetooth-Test"; textSize = 20f }
   history=History(this)
   layout.addView(button); layout.addView(output)
   val periods=LinearLayout(this)
   for ((label, count) in listOf("24h" to 1,"7d" to 7,"30d" to 30)) {
     periods.addView(Button(this).apply { text=label; setOnClickListener { days=count; refreshHistory() } },LinearLayout.LayoutParams(0,-2,1f))
   }
   layout.addView(periods)
   historyLabel=TextView(this); layout.addView(historyLabel)
   temperatureChart=HistoryChart(this,false); humidityChart=HistoryChart(this,true)
   val chartHeight=(220*resources.displayMetrics.density).toInt()
   layout.addView(temperatureChart,LinearLayout.LayoutParams(-1,chartHeight))
   layout.addView(humidityChart,LinearLayout.LayoutParams(-1,chartHeight))
   setContentView(ScrollView(this).apply { addView(layout) })
   refreshHistory()
 }
 private fun begin() {
   val perms = if (Build.VERSION.SDK_INT >= 31) arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT) else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
   if (perms.any { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }) { requestPermissions(perms, 50); return }
   val adapter = manager.adapter
   if (adapter == null || !adapter.isEnabled) { output.text = "Bluetooth einschalten."; return }
   val scanner = adapter.bluetoothLeScanner ?: run { output.text = "Bluetooth LE nicht verfügbar."; return }
   seen = 0
   try {
     scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
     scanning = true; button.text = "Stoppen"; output.text = "Suche nach Govee …"
     // Keep collecting while the activity is open, until stopped.
   } catch (ex: SecurityException) { output.text = "Bluetooth-Berechtigung fehlt." }
 }
 private fun stopScan() {
   if (!scanning) return
   handler.removeCallbacks(stopTask)
   try { manager.adapter?.bluetoothLeScanner?.stopScan(callback) } catch (_: SecurityException) {}
   scanning = false; button.text = "Erneut suchen"; refreshHistory()
 }
 override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, grants: IntArray) {
   super.onRequestPermissionsResult(code, permissions, grants)
   if (code == 50 && grants.isNotEmpty() && grants.all { it == PackageManager.PERMISSION_GRANTED }) begin()
 }
 override fun onDestroy() { stopScan(); history.close(); super.onDestroy() }
}