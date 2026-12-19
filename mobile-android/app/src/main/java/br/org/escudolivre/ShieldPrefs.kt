package br.org.escudolivre

import android.content.Context
import java.security.MessageDigest

/**
 * Persistencia permanente no Android (nao se perde ao desligar/reiniciar o celular).
 * Armazena o estado de blindagem ativa, o hash SHA-256 do PIN do Guardiao e o cache offline do app.
 */
object ShieldPrefs {
    private const val PREF_NAME = "escudo_livre_permanent_prefs"
    private const val KEY_ARMED = "shield_armed"
    private const val KEY_PIN_HASH = "guardian_pin_hash"
    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_PROFILE_ID = "profile_id"
    private const val KEY_LOCAL_STATE = "local_app_state_json"
    private const val KEY_LEARNED_DOMAINS = "learned_casino_domains"
    private const val DEFAULT_SERVER_URL = "https://cartada-final.onrender.com"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    private fun sha256(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { "%02x".format(it) }
    }

    fun isArmed(context: Context): Boolean = prefs(context).getBoolean(KEY_ARMED, false)

    fun armWithGuardianPin(context: Context, pin: String) {
        prefs(context).edit()
            .putBoolean(KEY_ARMED, true)
            .putString(KEY_PIN_HASH, sha256("escudo:$pin"))
            .apply()
    }

    fun verifyGuardianPin(context: Context, pin: String): Boolean {
        val saved = prefs(context).getString(KEY_PIN_HASH, null) ?: return false
        return saved == sha256("escudo:$pin")
    }

    fun disarm(context: Context) {
        prefs(context).edit().putBoolean(KEY_ARMED, false).apply()
    }

    fun setSyncConfig(context: Context, serverUrl: String, profileId: String) {
        prefs(context).edit()
            .putString(KEY_SERVER_URL, serverUrl.trim())
            .putString(KEY_PROFILE_ID, profileId.trim().ifEmpty { "default" })
            .apply()
    }

    fun getServerUrl(context: Context): String {
        val p = prefs(context)
        if (!p.contains(KEY_SERVER_URL)) return DEFAULT_SERVER_URL
        val saved = p.getString(KEY_SERVER_URL, "") ?: ""
        if (saved.trimEnd('/').equals("https://escudo-livre.onrender.com", ignoreCase = true)) {
            return DEFAULT_SERVER_URL
        }
        return saved
    }

    fun getProfileId(context: Context): String = prefs(context).getString(KEY_PROFILE_ID, "default") ?: "default"

    fun getLocalAppState(context: Context): String = prefs(context).getString(KEY_LOCAL_STATE, "") ?: ""

    fun saveLocalAppState(context: Context, json: String) {
        prefs(context).edit().putString(KEY_LOCAL_STATE, json).apply()
    }

    fun getLearnedDomains(context: Context): Set<String> {
        return prefs(context).getStringSet(KEY_LEARNED_DOMAINS, emptySet())?.toSet() ?: emptySet()
    }

    fun addLearnedDomain(context: Context, domain: String) {
        val clean = domain.trim().lowercase().removePrefix("www.").removeSuffix(".")
        if (clean.isEmpty() || !clean.contains(".")) return
        val current = HashSet(getLearnedDomains(context))
        if (current.add(clean)) {
            prefs(context).edit().putStringSet(KEY_LEARNED_DOMAINS, current).apply()
        }
    }
}
