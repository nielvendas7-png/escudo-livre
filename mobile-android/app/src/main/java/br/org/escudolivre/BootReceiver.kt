package br.org.escudolivre

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService

/**
 * Religamento automatico apos desligar ou reiniciar o celular.
 * Se a protecao ja foi configurada uma vez, volta monitorando sozinha sem perguntar nada.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_LOCKED_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (ShieldPrefs.isArmed(context) &&
                LicenseGuard.canRunProtection(context)
            ) {
                ShieldWatchdogReceiver.schedule(context)
                if (VpnService.prepare(context) == null) {
                    val vpnIntent = Intent(context, CasinoVpnService::class.java).apply {
                        this.action = CasinoVpnService.ACTION_START
                    }
                    context.startForegroundService(vpnIntent)
                }
            }
        }
    }
}
