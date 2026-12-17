package dev.otp2clip.app

import android.Manifest
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView

class MainActivity : AppCompatActivity() {

    private lateinit var prefs: Prefs
    private lateinit var statusText: TextView
    private lateinit var codeText: TextView
    private lateinit var subText: TextView
    private lateinit var copyBtn: MaterialButton
    private lateinit var toggleBtn: MaterialButton
    private lateinit var historyList: ListView

    private val codeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val code = intent.getStringExtra(WatchService.EXTRA_CODE) ?: return
            val subject = intent.getStringExtra(WatchService.EXTRA_SUBJECT) ?: ""
            showCode(code, subject)
        }
    }

    private val notifPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)

        statusText = findViewById(R.id.statusText)
        codeText = findViewById(R.id.codeText)
        subText = findViewById(R.id.subText)
        copyBtn = findViewById(R.id.copyBtn)
        toggleBtn = findViewById(R.id.toggleBtn)
        historyList = findViewById(R.id.historyList)

        findViewById<MaterialCardView>(R.id.codeCard).setOnClickListener { copyLatest() }
        copyBtn.setOnClickListener { copyLatest() }
        toggleBtn.setOnClickListener { toggleService() }
        findViewById<MaterialButton>(R.id.setupBtn).setOnClickListener {
            startActivity(Intent(this, SetupActivity::class.java))
        }
        findViewById<MaterialButton>(R.id.guideBtn).setOnClickListener {
            startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(
                "https://github.com/xuange-hu/otp2clip/blob/main/docs/SETUP-GUIDE.md")))
        }

        askNotifPermission()
        handleCopyIntent(intent)
        refresh()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleCopyIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refresh()
        ContextCompat.registerReceiver(
            this, codeReceiver,
            IntentFilter(WatchService.ACTION_NEW_CODE),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun onPause() {
        super.onPause()
        runCatching { unregisterReceiver(codeReceiver) }
    }

    /** 通知点按（action=COPY）→ 前台安全复制 */
    private fun handleCopyIntent(intent: Intent?) {
        if (intent?.action != "COPY") return
        val code = intent.getStringExtra(WatchService.EXTRA_CODE) ?: return
        clipboard(code)
        Toast.makeText(this, "验证码 $code 已复制", Toast.LENGTH_SHORT).show()
        showCode(code, prefs.latestSubject ?: prefs.history(1).firstOrNull()?.subject ?: "")
    }

    private fun copyLatest() {
        val code = prefs.latestCode
        if (code.isNullOrEmpty()) {
            Toast.makeText(this, "暂无验证码", Toast.LENGTH_SHORT).show()
            return
        }
        clipboard(code)
        Toast.makeText(this, "验证码 $code 已复制", Toast.LENGTH_SHORT).show()
    }

    private fun clipboard(code: String) {
        val cm = getSystemService(ClipboardManager::class.java)
        cm.setPrimaryClip(ClipData.newPlainText("otp", code))
    }

    private fun toggleService() {
        if (!prefs.watchEnabled) {
            if (prefs.account() == null) {
                Toast.makeText(this, "请先配置邮箱账号", Toast.LENGTH_SHORT).show()
                startActivity(Intent(this, SetupActivity::class.java))
                return
            }
            prefs.watchEnabled = true
            WatchService.start(this)
            PollWorker.schedule(this)
        } else {
            prefs.watchEnabled = false
            WatchService.stop(this)
        }
        refresh()
    }

    private fun showCode(code: String, subject: String) {
        codeText.text = code
        subText.text = subject.ifEmpty { "刚刚收到" }
    }

    private fun refresh() {
        val acc = prefs.account()
        statusText.text = when {
            acc == null -> "未配置 · 请先设置邮箱"
            prefs.watchEnabled -> "监听中 · ${acc.user}"
            else -> "已停止"
        }
        toggleBtn.text = if (prefs.watchEnabled) "停止监听" else "启动监听"
        prefs.latestCode?.let { codeText.text = it }
        if (codeText.text.isNullOrBlank() || codeText.text.toString() == "——") {
            codeText.text = "——"
            subText.text = "还没有收到验证码"
        }
        val items = prefs.history(20)
        historyList.adapter = ArrayAdapter(this, android.R.layout.simple_list_item_1, items.map { "${it.code}   ${it.subject.take(18)}" })
        // 历史条目点按即复制（旧版点列表没反应，用户以为应用卡死）
        historyList.setOnItemClickListener { _, _, pos, _ ->
            val it = items[pos]
            clipboard(it.code)
            Toast.makeText(this, "验证码 ${it.code} 已复制", Toast.LENGTH_SHORT).show()
        }
    }

    private fun askNotifPermission() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
