package br.org.escudolivre

/**
 * Analisador offline de texto capturado na tela (OCR ML Kit).
 * Calibrado para:
 * 1) Detectar tentativas de desinstalar/desligar o Escudo Livre quando armado com PIN (Anti-Sabotagem);
 * 2) Identificar cassinos mobile (inclusive clandestinos chineses e bets com links disfarcados)
 *    sem falsos positivos em bancos reais ou telas de recuperacao.
 */
object ScreenCasinoAnalyzer {

    data class VisualResult(
        val blocked: Boolean,
        val score: Int,
        val reasons: List<String>,
        val detectedDomain: String?,
        val isTamperAttempt: Boolean = false
    )

    private data class Rule(
        val regex: Regex,
        val weight: Int,
        val label: String
    )

    // Telas proprias do Escudo Livre / educacao / recuperacao: retorno seguro imediato
    private val appAndHelpSafeRegex = Regex(
        "tempo\\s*livre\\s*das\\s*apostas|prote[cç][aã]o\\s*do\\s*celular|jogadores\\s*an[oô]nimos|cvv\\s*188|como\\s*(parar|sair|vencer|largar)\\s*(de\\s*jogar|de\\s*apostar|das\\s*apostas|o\\s*v[ií]cio)|v[ií]cio\\s*em\\s*(jogos|apostas)|ludopatia|play\\s*protect",
        RegexOption.IGNORE_CASE
    )

    // Regras anti-desinstalacao / anti-sabotagem quando o app esta travado pelo PIN do Guardiao
    private val escudoNameRegex = Regex("cartad[a4]\\s*fin[a4]l|escud[o0]\\s*livr[e3]?|br\\.org\\.escudolivre", RegexOption.IGNORE_CASE)
    private val uninstallOrStopRegex = Regex(
        "\\b(desinstalar|excluir|remover|apagar|desativar|uninstall|delete|remove)\\b|for[cç]ar\\s*parada|limpar\\s*(dados|armazenamento|cache)|informa[cç][oõ]es\\s*do\\s*app|detalhes\\s*do\\s*app|armazenamento\\s*e\\s*cache|force\\s*stop|clear\\s*(data|storage)|app\\s*info|deseja\\s*desinstalar|quer\\s*desinstalar|desinstalar\\s*este",
        RegexOption.IGNORE_CASE
    )
    private val appInfoOnlyRegex = Regex(
        "informa[cç][oõ]es\\s*do\\s*app|detalhes\\s*do\\s*app|app\\s*info|configura[cç][oõ]es\\s*restritas|restricted\\s*settings",
        RegexOption.IGNORE_CASE
    )
    private val vpnSabotageRegex = Regex(
        "desconectar|esquecer\\s*vpn|excluir\\s*perfil\\s*vpn|remover\\s*vpn|desativar\\s*vpn|encerrar\\s*vpn|parar\\s*servi[cç]o|disconnect|forget\\s*vpn|delete\\s*vpn",
        RegexOption.IGNORE_CASE
    )
    private val overlayRevokeRegex = Regex(
        "sobrepor\\s*a\\s*outros|aparecer\\s*sobre\\s*outros|exibir\\s*sobre\\s*outros|display\\s*over\\s*other\\s*apps",
        RegexOption.IGNORE_CASE
    )

    // Telas de banco real (so ignoram se NAO houver termos explicitos de cassino juntos)
    private val realBankContextRegex = Regex(
        "extrato\\s*banc[aá]rio|comprovante\\s*(pix|de\\s*transfer[eê]ncia)|fatura\\s*do\\s*cart[aã]o|conta\\s*corrente|ag[eê]ncia\\s*e\\s*conta|open\\s*finance|meus\\s*investimentos|pagar\\s*boleto",
        RegexOption.IGNORE_CASE
    )
    private val explicitCasinoInBankRegex = Regex(
        "cassino|casino|slots?|fortune\\s*tiger|tigrinho|aviator|roleta|apostas?\\s*esportivas?",
        RegexOption.IGNORE_CASE
    )

    // Sinais inequivocos (+60: bloqueio imediato)
    private val highConfidenceRules = listOf(
        Rule(
            Regex("fortune\\s*(tiger|ox|rabbit|mouse|dragon|gems|gods)|jogo\\s*do\\s*tigr(inho|e)|\\btigrinho\\b|pg\\s*soft|pragmatic\\s*play|spribe|evolution\\s*gaming|hacksaw\\s*gaming", RegexOption.IGNORE_CASE),
            60,
            "Slot clandestino (Fortune/Tigrinho/Provedor)"
        ),
        Rule(
            Regex("cassino\\s*(online|ao\\s*vivo)|casa\\s*de\\s*apostas|apostas?\\s*esportivas?|cupom\\s*de\\s*apostas?|boletim\\s*de\\s*apostas?|aposta\\s*(simples|m[uú]ltipla)", RegexOption.IGNORE_CASE),
            60,
            "Interface explicita de cassino ou boletim esportivo"
        ),
        Rule(
            Regex("gates\\s*of\\s*olympus|sweet\\s*bonanza|sugar\\s*rush|big\\s*bass|crazy\\s*time|roleta\\s*ao\\s*vivo|ca[cç]a[- ]n[ií]quel|plataforma\\s*(nova\\s*)?pagando|hor[aá]rios?\\s*pagantes|bug\\s*do\\s*tigrinho|alavancagem\\s*de\\s*banca|mostrando\\s+\\d+\\s+de\\s+\\d+\\s+jogos", RegexOption.IGNORE_CASE),
            60,
            "Jogo ou isca de cassino detectado na tela"
        ),
        Rule(
            Regex("rodadas?\\s*gr[aá]tis|giros?\\s*gr[aá]tis|free\\s*spins|b[oô]nus\\s*de\\s*(boas[- ]vindas|primeiro\\s*dep[oó]sito)", RegexOption.IGNORE_CASE),
            60,
            "Promocao tipica de apostas (bonus/rodadas gratis)"
        ),
        Rule(
            Regex("\\b(betano|bet365|blaze|superbet|pixbet|betnacional|estrelabet|sportingbet|novibet|kto|esportes\\s*da\\s*sorte|1win|1xbet|brazino777|brabet|vaidebet|jonbet|bet7k|7games|stake|betesporte|realsbet|h2bet|iwild|slotcatalog|88ouro|qbnn4|b1bet|f12\\.?bet|luva\\.?bet|galera\\.?bet|mrjack|pagbet|mcgames|bateubet|sortenabet|segurobet|bullsbet|jogodeouro|playpix|betpix365)\\b", RegexOption.IGNORE_CASE),
            60,
            "Marca de casa de apostas visivel na tela"
        )
    )

    // Grupo A (+26 cada termo distinto, max 2 = +52)
    private val groupATerms = listOf(
        "cassino" to Regex("\\b(cassino|casino)\\b", RegexOption.IGNORE_CASE),
        "slots" to Regex("\\bslots?\\b", RegexOption.IGNORE_CASE),
        "jackpot" to Regex("\\bjackpot\\b", RegexOption.IGNORE_CASE),
        "aviator" to Regex("\\baviator\\b", RegexOption.IGNORE_CASE),
        "spaceman" to Regex("\\bspaceman\\b", RegexOption.IGNORE_CASE),
        "plinko" to Regex("\\bplinko\\b", RegexOption.IGNORE_CASE),
        "blackjack" to Regex("\\bblackjack\\b", RegexOption.IGNORE_CASE),
        "baccarat" to Regex("\\bbaccarat\\b", RegexOption.IGNORE_CASE),
        "roleta" to Regex("\\b(roleta|roulette)\\b", RegexOption.IGNORE_CASE),
        "poker" to Regex("\\bpoker\\b", RegexOption.IGNORE_CASE),
        "bingo" to Regex("\\bbingo\\b", RegexOption.IGNORE_CASE),
        "crash" to Regex("\\bcrash\\b", RegexOption.IGNORE_CASE),
        "mines" to Regex("\\bmines\\b", RegexOption.IGNORE_CASE),
        "pescaria" to Regex("\\bpescaria\\b", RegexOption.IGNORE_CASE),
        "apostas" to Regex("\\b(apostas?|apostar)\\b", RegexOption.IGNORE_CASE),
        "odds" to Regex("\\bodds\\b", RegexOption.IGNORE_CASE),
        "banca" to Regex("\\bbanca\\b", RegexOption.IGNORE_CASE),
        "rollover" to Regex("\\brollover\\b", RegexOption.IGNORE_CASE),
        "cashout" to Regex("\\b(cash\\s*out|encerrar\\s*aposta)\\b", RegexOption.IGNORE_CASE)
    )

    private val depositRegex = Regex("\\b(dep[oó]sito|depositar)\\b", RegexOption.IGNORE_CASE)
    private val withdrawRegex = Regex("\\b(saque|sacar|retirada|retirar)\\b", RegexOption.IGNORE_CASE)

    // Grupo B (+18 cada termo distinto, max 2 = +36)
    private val groupBTerms = listOf(
        "bonus" to Regex("\\bb[oô]nus\\b", RegexOption.IGNORE_CASE),
        "vip" to Regex("\\bvip\\s*\\d*\\b", RegexOption.IGNORE_CASE),
        "convidar" to Regex("\\bconvidar\\b", RegexOption.IGNORE_CASE),
        "agente" to Regex("\\bagente\\b", RegexOption.IGNORE_CASE),
        "comissao" to Regex("\\bcomiss[aã]o\\b", RegexOption.IGNORE_CASE),
        "giros" to Regex("\\b(giros?|rodadas?)\\b", RegexOption.IGNORE_CASE),
        "multiplicador" to Regex("\\bmultiplicador\\b", RegexOption.IGNORE_CASE),
        "aposta_minima" to Regex("\\baposta\\s*m[ií]nima\\b", RegexOption.IGNORE_CASE),
        "jogue_agora" to Regex("\\bjogue\\s*agora\\b", RegexOption.IGNORE_CASE),
        "aposte_agora" to Regex("\\baposte\\s*agora\\b", RegexOption.IGNORE_CASE),
        "saldo_bonus" to Regex("\\bsaldo\\s*b[oô]nus\\b", RegexOption.IGNORE_CASE),
        "promocao" to Regex("\\bpromo[cç][aã]o\\b", RegexOption.IGNORE_CASE)
    )

    private val shortProvidersRegex = Regex(
        "\\b(pg|pp|jili|jdb|tada|fachai|cq9|habanero|bgaming)\\b",
        RegexOption.IGNORE_CASE
    )

    private val urlDomainRegex = Regex(
        "(?<![a-z0-9-])([a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:com\\.br|bet\\.br|net\\.br|org\\.br|co\\.uk|com|net|org|bet|vip|top|xyz|win|cc|io|app|site|online|club|game|games|pro|space|fun|live|shop|store|cfd|sbs|cyou|icu|click|buzz|lat|asia|gg|me|co|info|biz|tv|pw|br))(?![a-z0-9-])",
        RegexOption.IGNORE_CASE
    )

    fun analyze(
        ocrText: String?,
        isArmed: Boolean = false,
        overlayAlreadyGranted: Boolean = false
    ): VisualResult {
        val text = ocrText?.trim() ?: ""
        if (text.length < 8) {
            return VisualResult(false, 0, emptyList(), null, false)
        }

        val isOwnAppScreen = appAndHelpSafeRegex.containsMatchIn(text)

        if (isArmed && !isOwnAppScreen && escudoNameRegex.containsMatchIn(text)) {
            val isExplicitDeleteOrStop = uninstallOrStopRegex.containsMatchIn(text)
            val isUnlockingRestrictedSettings = !overlayAlreadyGranted && appInfoOnlyRegex.containsMatchIn(text) && !Regex("deseja\\s*desinstalar|quer\\s*desinstalar", RegexOption.IGNORE_CASE).containsMatchIn(text)
            val isUninstall = isExplicitDeleteOrStop && !isUnlockingRestrictedSettings
            val isVpnStop = vpnSabotageRegex.containsMatchIn(text) && !Regex("ativar\\s*vpn", RegexOption.IGNORE_CASE).containsMatchIn(text)
            val isOverlayRevoke = overlayAlreadyGranted && overlayRevokeRegex.containsMatchIn(text)
            if (isUninstall || isVpnStop || isOverlayRevoke) {
                return VisualResult(
                    blocked = true,
                    score = 100,
                    reasons = listOf("Tentativa de desinstalar ou desligar o Cartada Final"),
                    detectedDomain = null,
                    isTamperAttempt = true
                )
            }
        }

        if (isOwnAppScreen) {
            return VisualResult(false, 0, emptyList(), null, false)
        }
        if (realBankContextRegex.containsMatchIn(text) && !explicitCasinoInBankRegex.containsMatchIn(text)) {
            return VisualResult(false, 0, emptyList(), null, false)
        }

        var score = 0
        val reasons = ArrayList<String>()

        for (rule in highConfidenceRules) {
            if (rule.regex.containsMatchIn(text)) {
                score += rule.weight
                reasons.add(rule.label)
            }
        }

        val hitsA = ArrayList<String>()
        for ((name, rx) in groupATerms) {
            if (rx.containsMatchIn(text)) {
                hitsA.add(name)
                if (hitsA.size >= 2) break
            }
        }
        if (hitsA.isNotEmpty()) {
            score += hitsA.size * 26
            reasons.add("Termos de cassino/aposta na tela (${hitsA.joinToString(", ")})")
        }

        if (depositRegex.containsMatchIn(text)) {
            score += 20
            reasons.add("Botao/texto de deposito")
        }
        if (withdrawRegex.containsMatchIn(text)) {
            score += 20
            reasons.add("Botao/texto de saque")
        }

        val hitsB = ArrayList<String>()
        for ((name, rx) in groupBTerms) {
            if (rx.containsMatchIn(text)) {
                hitsB.add(name)
                if (hitsB.size >= 2) break
            }
        }
        if (hitsB.isNotEmpty()) {
            score += hitsB.size * 18
            reasons.add("UI tipica de cassino (${hitsB.joinToString(", ")})")
        }

        if (score >= 20 && shortProvidersRegex.containsMatchIn(text)) {
            score += 22
            reasons.add("Sigla de provedor de slots detectada")
        }

        val detectedDomain = extractTopBarDomain(text)
        val clamped = score.coerceAtMost(100)
        return VisualResult(
            blocked = clamped >= 55,
            score = clamped,
            reasons = reasons,
            detectedDomain = detectedDomain,
            isTamperAttempt = false
        )
    }

    private fun extractTopBarDomain(text: String): String? {
        val headerLines = text.lines().take(10).joinToString(" ")
        val matches = urlDomainRegex.findAll(headerLines)
        for (m in matches) {
            val candidate = m.groupValues[1].lowercase().removePrefix("www.")
            if (!CasinoDetector.isSafeOrInfraDomain(candidate)) {
                return candidate
            }
        }
        return null
    }
}
