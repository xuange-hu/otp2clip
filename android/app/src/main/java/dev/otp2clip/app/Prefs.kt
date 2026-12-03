package dev.otp2clip.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** 配置与状态持久化（单账号 v1 + 历史 + UID 去重账本） */
class Prefs(ctx: Context) {
    private val sp: SharedPreferences = ctx.getSharedPreferences("otp2clip", Context.MODE_PRIVATE)

    // ---------- 账号 ----------

    data class Account(
        val provider: String,
        val host: String,
        val port: Int,
        val user: String,
        val secret: String,
        val maxAgeHours: Int = 24,
    )

    fun saveAccount(a: Account) {
        sp.edit()
            .putString("provider", a.provider)
            .putString("host", a.host)
            .putInt("port", a.port)
            .putString("user", a.user)
            .putString("secret", a.secret)
            .putInt("maxAgeHours", a.maxAgeHours)
            .apply()
    }

    fun account(): Account? {
        val user = sp.getString("user", null) ?: return null
        val secret = sp.getString("secret", null) ?: return null
        val host = sp.getString("host", null) ?: return null
        return Account(
            provider = sp.getString("provider", "qq") ?: "qq",
            host = host,
            port = sp.getInt("port", 993),
            user = user,
            secret = secret,
            maxAgeHours = sp.getInt("maxAgeHours", 24),
        )
    }

    // ---------- 开关 ----------

    var watchEnabled: Boolean
        get() = sp.getBoolean("watchEnabled", false)
        set(v) = sp.edit().putBoolean("watchEnabled", v).apply()

    // ---------- UID 去重账本（UIDVALIDITY 变化即清空） ----------

    fun loadValidity(): Long = sp.getLong("uidValidity", 0)
    fun saveValidity(v: Long) = sp.edit().putLong("uidValidity", v).apply()

    fun seenUids(): Set<Long> =
        (sp.getString("seenUids", "") ?: "").split(',').mapNotNull { it.toLongOrNull() }.toSet()

    fun markSeen(uid: Long) {
        val cur = seenUids().toMutableSet()
        cur.add(uid)
        if (cur.size > 500) {
            val list = cur.sortedDescending().take(500).toSet()
            sp.edit().putString("seenUids", list.sorted().joinToString(",")).apply()
        } else {
            sp.edit().putString("seenUids", cur.sorted().joinToString(",")).apply()
        }
    }

    fun clearSeen() = sp.edit().putString("seenUids", "").apply()

    // ---------- 历史 ----------

    data class HistoryItem(val code: String, val subject: String, val ts: Long)

    fun history(limit: Int = 50): List<HistoryItem> {
        val arr = JSONArray(sp.getString("history", "[]") ?: "[]")
        return (0 until arr.length()).take(limit).map { i ->
            val o = arr.getJSONObject(i)
            HistoryItem(o.getString("code"), o.optString("subject"), o.optLong("ts"))
        }
    }

    fun appendHistory(code: String, subject: String, ts: Long) {
        val arr = JSONArray(sp.getString("history", "[]") ?: "[]")
        val o = JSONObject().put("code", code).put("subject", subject).put("ts", ts)
        val next = JSONArray()
        next.put(o)
        for (i in 0 until arr.length().coerceAtMost(49)) next.put(arr.getJSONObject(i))
        sp.edit().putString("history", next.toString()).apply()
    }

    var latestCode: String?
        get() = sp.getString("latestCode", null)
        set(v) = sp.edit().putString("latestCode", v).apply()
}
