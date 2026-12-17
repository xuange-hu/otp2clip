package dev.otp2clip.app

import android.os.Bundle
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText

class SetupActivity : AppCompatActivity() {

    private data class Preset(val label: String, val provider: String, val host: String, val port: Int, val hint: String)

    private val presets = listOf(
        Preset("QQ 邮箱", "qq", "imap.qq.com", 993,
            "网页版 mail.qq.com → 设置 → 账户 → 开启 IMAP/SMTP 服务 → 手机发短信 → 得到授权码"),
        Preset("163 邮箱", "163", "imap.163.com", 993,
            "网页版设置 → POP3/SMTP/IMAP → 开启 IMAP → 短信验证 → 客户端授权码"),
        Preset("126 邮箱", "126", "imap.126.com", 993, "同 163，生成客户端授权码"),
        Preset("Gmail", "gmail", "imap.gmail.com", 993,
            "需两步验证 → myaccount.google.com/apppasswords → 生成 16 位应用专用密码（去掉空格）"),
        Preset("Outlook/Hotmail", "outlook", "outlook.office365.com", 993,
            "微软已停用密码登录；用应用专用密码或 OAuth2，且网页版开启「允许 IMAP」"),
        Preset("iCloud", "icloud", "imap.mail.me.com", 993,
            "appleid.apple.com → App 专用密码（需双重认证）"),
        Preset("Yahoo", "yahoo", "imap.mail.yahoo.com", 993, "账户安全 → 生成应用专用密码"),
        Preset("自定义 IMAP", "custom", "", 993, "填服务器地址（如 imap.edu.cn）+ 登录密码或专用密码"),
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_setup)

        val prefs = Prefs(this)
        val providerInput = findViewById<AutoCompleteTextView>(R.id.providerInput)
        val hostInput = findViewById<TextInputEditText>(R.id.hostInput)
        val portInput = findViewById<TextInputEditText>(R.id.portInput)
        val userInput = findViewById<TextInputEditText>(R.id.userInput)
        val secretInput = findViewById<TextInputEditText>(R.id.secretInput)
        val hintText = findViewById<android.widget.TextView>(R.id.hintText)

        providerInput.setAdapter(
            ArrayAdapter(this, android.R.layout.simple_list_item_1, presets.map { it.label }),
        )
        providerInput.setOnItemClickListener { _, _, pos, _ ->
            val p = presets[pos]
            hostInput.setText(p.host)
            portInput.setText(p.port.toString())
            hintText.text = p.hint
        }

        // 回填已有配置
        prefs.account()?.let { acc ->
            val p = presets.find { it.provider == acc.provider }
            if (p != null) {
                providerInput.setText(p.label, false)
                hintText.text = p.hint
            } else {
                providerInput.setText("自定义 IMAP", false)
                hintText.text = presets.first { it.provider == "custom" }.hint
            }
            hostInput.setText(acc.host)
            portInput.setText(acc.port.toString())
            userInput.setText(acc.user)
            secretInput.setText(acc.secret)
        }

        findViewById<MaterialButton>(R.id.saveBtn).setOnClickListener {
            val label = providerInput.text?.toString() ?: ""
            val preset = presets.find { it.label == label }
            val host = hostInput.text?.toString()?.trim() ?: ""
            val port = portInput.text?.toString()?.toIntOrNull() ?: 993
            val user = userInput.text?.toString()?.trim() ?: ""
            val secret = secretInput.text?.toString()?.trim() ?: ""
            if (host.isEmpty() || user.isEmpty() || secret.isEmpty()) {
                Toast.makeText(this, "服务器、邮箱、授权码都要填", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            // 服务商判定：选中的预设且服务器没被改过 → 预设服务商；否则一律 custom。
            // 旧逻辑 label 对不上就回落 presets[0]（QQ），自定义服务器被错标成 qq，
            // 后续按服务商走的差异化逻辑（端口/提示/服务商名）全错。
            val provider = when {
                preset != null && preset.host.isNotEmpty() && host == preset.host -> preset.provider
                else -> "custom"
            }
            prefs.saveAccount(Prefs.Account(provider, host, port, user, secret))
            prefs.watchEnabled = true
            WatchService.start(this)
            PollWorker.schedule(this)
            Toast.makeText(this, "已保存，开始监听", Toast.LENGTH_SHORT).show()
            finish()
        }
    }
}
