package br.org.escudolivre

/**
 * Motor heuristico Kotlin (equivalente ao shared/detector.js) para bloquear
 * cassinos conhecidos e dominios clandestinos recem-criados diretamente no DNS do Android.
 */
object CasinoDetector {

    private val allowlist = setOf(
        "gov.br", "cvv.org.br", "jogadoresanonimos.com.br", "saude.gov.br",
        "google.com", "google.com.br", "youtube.com", "whatsapp.com", "whatsapp.net",
        "nubank.com.br", "itau.com.br", "bradesco.com.br", "bb.com.br", "caixa.gov.br",
        "mercadolivre.com.br", "mercadopago.com.br", "g1.globo.com", "uol.com.br"
    )

    private val exactBlocklist = mutableSetOf(
        "blaze.com", "blaze.bet", "betano.com", "betano.bet.br", "bet365.com", "bet365.bet.br",
        "betnacional.com", "betnacional.bet.br", "pixbet.com", "pixbet.bet.br",
        "sportingbet.com", "superbet.com", "estrelabet.com", "kto.com", "novibet.com",
        "1xbet.com", "1win.com", "stake.com", "roobet.com", "bc.game", "brazino777.com",
        "brabet.com", "brabet.vip", "jonbet.com", "vaidebet.com", "f12.bet", "luva.bet",
        "bet7k.com", "7games.bet", "tigrinho777.vip", "fortunetiger.vip", "pgslot.vip",
        "afun.com", "p9.com", "aaajogo.com", "kkjogo.com", "qqjogo.com"
    )

    private val strictTlds = listOf(".bet", ".bet.br", ".casino", ".poker", ".bingo", ".lotto")
    private val suspiciousTlds = listOf(".vip", ".win", ".top", ".xyz", ".cc", ".club", ".game", ".games")

    private val highRiskTokens = listOf(
        "tigrinho", "fortunetiger", "fortune-tiger", "fortuneox", "fortunerabbit",
        "pgsoft", "pgslot", "pgslots", "cassino", "casino", "slots", "roleta",
        "aviator", "spaceman", "brazino", "bet777", "777bet", "bet888", "888bet",
        "pixbet", "apostas", "tigrebet", "jogodotigre", "cassinopix", "br777",
        "brabet", "jonbet", "estrelabet", "vaidebet", "superbet", "betnacional",
        "betano", "bet365", "1win", "1xbet", "pin-up", "mostbet", "melbet",
        "rabona", "wazamba", "nomini", "sportaza", "amunra", "myempire", "quickwin",
        "greatwin", "betinia", "fezbet", "powbet", "librabet", "casinia", "frumzi",
        "slotspalace", "dollycasino", "sgcasino", "posido", "casinoly", "spinanga",
        "paripesa", "megapari", "linebet", "betwinner", "ivibet", "hellspin",
        "icecasino", "vulkanvegas", "ninecasino", "bitstarz", "roobet", "rollbit", "bcgame",
        "20bet", "22bet", "1xslots", "dafabet", "pinnacle", "betfair", "betway", "betsson",
        "leovegas", "pokerstars", "ggpoker", "bodog", "bwin", "rivalo", "7games", "bet7k",
        "gxmble", "gamble", "gambling", "sportsbook", "wager", "rainbet", "jackbit",
        "donbet", "mystake", "freshbet", "rolletto", "velobet", "cosmobet", "megadice",
        "luckyblock", "betpanda", "cryptorino", "jokersino", "metawin", "wildio", "vave",
        "slotcatalog", "slotstemple", "slotjava", "demoslot", "vegasslotsonline",
        "askgamblers", "casinoguru", "bonusfinder", "sitesdeapostas", "cassinosonline",
        "iwildcasino", "iwildmedia", "88ouro", "qbnn4"
    )

    private val safeBetWords = Regex("(alphabet|alfabet|diabet|bethesd|elizabet|tibet|better|between|betray|bethel|sorbet|sherbet|gabinet|beterrab|betoneir|beta([^a-z]|$))", RegexOption.IGNORE_CASE)
    private val safeSlotWords = Regex("(sloth|timeslot|slotcar|slotted)", RegexOption.IGNORE_CASE)

    private val mediumTokens = listOf(
        "bet", "tigre", "tiger", "fortune", "slot", "jackpot", "spin", "crash",
        "mines", "plinko", "banca", "palpite", "odds", "jogo", "win", "pix", "saque"
    )

    fun addBlockedDomains(domains: Collection<String>) {
        domains.forEach { d ->
            val clean = d.trim().lowercase().removePrefix("www.")
            if (clean.contains(".")) exactBlocklist.add(clean)
        }
    }

    private fun matchesSet(host: String, set: Set<String>): Boolean {
        return set.any { entry -> host == entry || host.endsWith(".$entry") }
    }

    private fun deLeetVariants(str: String): List<String> {
        val base = str.lowercase()
        val v1 = base.replace('0', 'o').replace('1', 'i').replace('3', 'e').replace('4', 'a').replace('5', 's').replace('7', 't').replace('8', 'b')
        val v2 = base.replace('0', 'o').replace('1', 'l').replace('3', 'e').replace('4', 'a').replace('5', 's').replace('7', 't').replace('8', 'b')
        return listOf(base, v1, v2).distinct()
    }

    fun shouldBlockDomain(rawDomain: String): Boolean {
        val host = rawDomain.trim().lowercase().removePrefix("www.").removeSuffix(".")
        if (host.isEmpty() || !host.contains(".")) return false
        if (matchesSet(host, allowlist)) return false
        if (matchesSet(host, exactBlocklist)) return true

        var score = 0
        if (strictTlds.any { host.endsWith(it) }) score += 85
        val hasSuspTld = suspiciousTlds.any { host.endsWith(it) }
        if (hasSuspTld) score += 18

        val variants = deLeetVariants(host)
        val compacts = variants.map { it.replace(Regex("[^a-z0-9]"), "") }
        val matchedHigh = highRiskTokens.any { token ->
            val clean = token.replace("-", "")
            variants.any { it.contains(token) } || compacts.any { it.contains(clean) }
        }
        if (matchedHigh) score += 75

        val firstLabel = host.substringBefore(".")
        val sldClean = firstLabel.replace(safeBetWords, "")
        val hasExplicitBet = Regex("(^|[-0-9])bet([-0-9]|$)", RegexOption.IGNORE_CASE).containsMatchIn(sldClean) ||
            Regex("(play|go|win|top|vip|br|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|game|jogo|slot|spin|live|online|casa)bet", RegexOption.IGNORE_CASE).containsMatchIn(sldClean) ||
            Regex("bet(play|go|win|top|vip|br|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|game|jogo|slot|spin|live|online|casa)", RegexOption.IGNORE_CASE).containsMatchIn(sldClean)
        if (!matchedHigh && hasExplicitBet) score += 75
        if (!matchedHigh && firstLabel.replace(safeSlotWords, "").contains("slot", ignoreCase = true)) score += 75

        val hasMirrorSuffix = Regex("^[a-z0-9]{3,16}-\\d{2,5}$").matches(firstLabel)
        val hasInternalLeet = Regex("[a-z][013457][a-z]").containsMatchIn(firstLabel)
        if (hasMirrorSuffix) score += 26
        if (hasInternalLeet && (hasMirrorSuffix || hasSuspTld || matchedHigh)) score += 32

        val labels = deLeetVariants(host.substringBeforeLast(".")).joinToString(" ")
        val mediumHits = mediumTokens.count { labels.contains(it) }
        if (mediumHits >= 2) score += 45 else if (mediumHits == 1) score += 22

        val hasNumbers = Regex("(777|888|999|365|555|77|88)").containsMatchIn(firstLabel)
        if (Regex("(^|[^0-9])(777|888)($|[^0-9])").containsMatchIn(firstLabel) && !Regex("boeing|airbus|flight", RegexOption.IGNORE_CASE).containsMatchIn(firstLabel)) {
            score += 55
        }
        if (hasNumbers && (mediumHits >= 1 || hasSuspTld)) score += 30

        if (Regex("^[a-z]{1,4}\\d{2,4}$").matches(firstLabel) && hasSuspTld) {
            score += 42
        }

        return score >= 50
    }
}
