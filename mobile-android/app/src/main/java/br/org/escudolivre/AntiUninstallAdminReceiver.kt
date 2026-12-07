package br.org.escudolivre

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Dificulta a desinstalacao impulsiva durante crises de recaida,
 * exibindo uma mensagem de reflexao caso o usuario tente desativar o administrador.
 */
class AntiUninstallAdminReceiver : DeviceAdminReceiver() {
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        return "Pausa de proteção Escudo Livre: Se você está sentindo impulso para apostar agora, feche esta tela, respire fundo por 60 segundos e ligue para alguém de confiança ou CVV (188)."
    }
}
