package br.org.escudolivre

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.SystemClock
import android.util.Log

/**
 * Watchdog oficial via AlarmManager (sem acessibilidade / sem root):
 * Garante que a VPN local volte automaticamente em segundo plano mesmo se o usuario
 * fechar o app nos recentes ou se o sistema liberar memoria.
 */
class ShieldWatchdogReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "EscudoWatchdog"
        private const val ACTION_WATCHDOG = "br.org.escudolivre.WATCHDOG_CHECK"
        private const val REQ_PERIODIC = 4101
        private const val REQ_QUICK = 4102

        fun schedule(context: Context) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val intent = Intent(context, ShieldWatchdogReceiver::class.java).apply {
                    action = ACTION_WATCHDOG
                }
                val pi = PendingIntent.getBroadcast(
                    context,
                    REQ_PERIODIC,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val firstTrigger = SystemClock.elapsedRealtime() + 15 * 60 * 1000L
                am.setInexactRepeating(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    firstTrigger,
                    AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                    pi
                )
            } catch (e: Exception) {
                Log.w(TAG, "Nao foi possivel agendar watchdog periodico: ${e.message}")
            }
        }

        fun scheduleQuickRestart(context: Context) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val intent = Intent(context, ShieldWatchdogReceiver::class.java).apply {
                    action = ACTION_WATCHDOG
                }
                val pi = PendingIntent.getBroadcast(
                    context,
                    REQ_QUICK,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val triggerAt = SystemClock.elapsedRealtime() + 2500L
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
            } catch (e: Exception) {
                Log.w(TAG, "Nao foi possivel agendar reinicio rapido: ${e.message}")
            }
        }

        fun cancel(context: Context) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                for (req in listOf(REQ_PERIODIC, REQ_QUICK)) {
                    val intent = Intent(context, ShieldWatchdogReceiver::class.java).apply {
                        action = ACTION_WATCHDOG
                    }
                    val pi = PendingIntent.getBroadcast(
                        context,
                        req,
                        intent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    am.cancel(pi)
                }
            } catch (_: Exception) {}
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        if (!ShieldPrefs.isArmed(context)) return
        if (!LicenseGuard.canRunProtection(context)) return
        if (CasinoVpnService.isRunning.get()) return
        if (VpnService.prepare(context) != null) return

        try {
            val vpnIntent = Intent(context, CasinoVpnService::class.java).apply {
                action = CasinoVpnService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(vpnIntent)
            } else {
                context.startService(vpnIntent)
            }
            Log.i(TAG, "Watchdog religou a VPN em segundo plano.")
        } catch (e: Exception) {
            Log.w(TAG, "Falha ao religar VPN no watchdog: ${e.message}")
        }
    }
}
