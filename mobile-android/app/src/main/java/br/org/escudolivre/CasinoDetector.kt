package br.org.escudolivre

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.util.Arrays
import java.util.concurrent.ConcurrentHashMap

/**
 * Motor heuristico e de catalogo offline Kotlin (equivalente ao shared/detector.js + mega-lista).
 * Suporta busca binaria O(log N) em 736 mil+ hashes FNV-1a (blocklist-hashes.bin)
 * alem de bloqueio silencioso de dominios DoH/DoT usados por navegadores para driblar o DNS.
 */
object CasinoDetector {

    private const val TAG = "CasinoDetector"

    private val allowlist = setOf(
        "gov.br", "cvv.org.br", "jogadoresanonimos.com.br", "saude.gov.br",
        "google.com", "google.com.br", "youtube.com", "whatsapp.com", "whatsapp.net",
        "nubank.com.br", "itau.com.br", "bradesco.com.br", "bb.com.br", "caixa.gov.br",
        "mercadolivre.com.br", "mercadopago.com.br", "g1.globo.com", "uol.com.br",
        "onrender.com", "github.com", "googleusercontent.com", "gstatic.com"
    )

    private val infraAndSafeDomains = setOf(
        "googleapis.com", "gvt1.com", "gvt2.com", "ggpht.com", "youtu.be",
        "googlevideo.com", "doubleclick.net", "googlesyndication.com",
        "googletagmanager.com", "google-analytics.com", "android.com",
        "facebook.com", "fbcdn.net", "instagram.com", "cdninstagram.com",
        "cloudflare.com", "cloudfront.net", "amazonaws.com", "akamaized.net",
        "akamaihd.net", "fastly.net", "jsdelivr.net", "unpkg.com", "sentry.io",
        "firebaseio.com", "crashlytics.com", "apple.com", "icloud.com",
        "microsoft.com", "live.com", "office.com", "githubusercontent.com",
        "digicert.com", "letsencrypt.org", "sectigo.com", "pki.goog",
        "hcaptcha.com", "recaptcha.net", "stripe.com", "globo.com",
        "folha.uol.com.br", "estadao.com.br", "amazon.com", "amazon.com.br",
        "shopee.com.br", "magazineluiza.com.br", "ifood.com.br", "uber.com",
        "netflix.com", "spotify.com", "tiktok.com", "samsung.com", "xiaomi.com",
        "miui.com", "motorola.com", "appsflyer.com", "adjust.com", "onesignal.com",
        "branch.io", "amplitude.com", "santander.com.br", "bancointer.com.br",
        "inter.co", "picpay.com", "c6bank.com.br", "pagbank.com.br"
    )

    private val twoPartPublicSuffixes = setOf(
        "com.br", "bet.br", "net.br", "org.br", "gov.br", "edu.br",
        "co.uk", "com.ar", "com.mx", "com.co", "com.pe"
    )

    private val dohBypassDomains = setOf(
        "use-application-dns.net",
        "mask.icloud.com",
        "mask-h2.icloud.com",
        "dns.google",
        "dns.google.com",
        "dns64.dns.google",
        "cloudflare-dns.com",
        "chrome.cloudflare-dns.com",
        "mozilla.cloudflare-dns.com",
        "one.one.one.one",
        "dns.quad9.net",
        "dns.adguard.com",
        "dns.adguard-dns.com",
        "dns.nextdns.io",
        "doh.opendns.com",
        "dns.opendns.com",
        "doh.cleanbrowsing.org",
        "doh.dns.sb",
        "dns.controld.com"
    )

    private val exactBlocklist = ConcurrentHashMap.newKeySet<String>().apply {
        addAll(
            listOf(
                "blaze.com", "blaze.bet", "blaze.bet.br", "betano.com", "betano.bet.br",
                "bet365.com", "bet365.bet.br", "betnacional.com", "betnacional.bet.br",
                "pixbet.com", "pixbet.bet.br", "sportingbet.com", "sportingbet.bet.br",
                "superbet.com", "superbet.bet.br", "estrelabet.com", "estrelabet.bet.br",
                "kto.com", "kto.bet.br", "novibet.com", "novibet.bet.br",
                "1xbet.com", "1win.com", "stake.com", "stake.bet.br", "roobet.com",
                "bc.game", "brazino777.com", "brabet.com", "brabet.vip", "jonbet.com",
                "jonbet.bet.br", "vaidebet.com", "vaidebet.bet.br", "f12.bet", "f12.bet.br",
                "luva.bet", "luva.bet.br", "bet7k.com", "7k.bet.br", "7games.bet",
                "tigrinho777.vip", "fortunetiger.vip", "pgslot.vip", "afun.com",
                "p9.com", "aaajogo.com", "kkjogo.com", "qqjogo.com",
                "betesporte.com", "betesporte.bet.br", "esportesdasorte.com",
                "esportesdasorte.bet.br", "h2bet.com", "h2.bet.br", "realsbet.com",
                "realsbet.bet.br", "seu.bet", "seubet.bet.br", "mcgames.bet.br",
                "vbet.com", "vbet.bet.br", "bateubet.com", "bateu.bet.br",
                "bandbet.bet.br", "sortenabet.bet.br", "segurobet.com", "seguro.bet.br",
                "b1bet.com", "b1.bet.br", "flabet.bet.br", "faz1bet.com", "faz1.bet.br",
                "bullsbet.com", "bullsbet.bet.br", "jogodeouro.bet.br", "vera.bet.br",
                "up.bet.br", "cassino.bet.br", "galera.bet", "galera.bet.br",
                "mrjack.bet", "mrjack.bet.br", "pagbet.com", "pagbet.bet.br",
                "apostaganha.bet", "apostaganha.bet.br", "aposta1.com", "aposta1.bet.br",
                "casadeapostas.com", "casadeapostas.bet.br", "betsson.com", "betsson.bet.br",
                "betfair.com", "betfair.bet.br", "bwin.com", "bwin.bet.br",
                "betway.com", "betway.bet.br", "pinnacle.com", "betwarrior.bet",
                "betmotion.com", "netbet.com", "donald.bet", "donald.bet.br",
                "playpix.com", "playpix.bet.br", "betpix365.com", "betpix365.bet.br",
                "alfabet.bet.br", "onabet.com", "onabet.bet.br", "esportiva.bet",
                "esportiva.bet.br", "betmgm.com", "betmgm.bet.br", "reidopitaco.com",
                "reidopitaco.com.br", "reidopitaco.bet.br", "pagol.bet.br", "lottoland.com",
                "lottoland.bet.br", "sorteonline.com.br", "megaloterias.com.br", "betboo.com",
                "betboo.bet.br", "parimatch.com", "parimatch.bet.br", "duelbits.com",
                "shuffle.com", "gamdom.com", "csgoroll.com", "cloudbet.com", "bitcasino.io",
                "sportsbet.io", "fortunejack.com", "mbitcasino.io", "metaspins.com",
                "trustdice.win", "fairspin.io", "winz.io", "b2x.bet.br", "multibet.bet.br",
                "cbet.gg", "br4bet.com", "br4.bet.br", "betfast.io", "betfast.bet.br",
                "ganhabet.com", "cassinopix.com", "cassinopix.bet.br", "777jogo.com",
                "betmais.com", "betclic.com", "winamax.fr", "188bet.com", "22bet.com",
                "888casino.com", "888poker.com", "888sport.com", "williamhill.com",
                "unibet.com", "ladbrokes.com", "paddypower.com", "skybet.com",
                "draftkings.com", "fanduel.com", "caesars.com", "bovada.lv",
                "betonline.ag", "mybookie.ag", "ignitioncasino.eu", "bet77.com",
                "bet77.bet.br", "betpark.com", "betvip.com", "betvip.bet.br",
                "pixbet365.com", "pix365.com", "apostaonline.com", "bichopix.com"
            )
        )
    }

    @Volatile
    private var megaHashes: LongArray = LongArray(0)

    @Volatile
    private var assetsLoaded = false

    private val loadLock = Any()

    private val strictTlds = listOf(".bet", ".bet.br", ".casino", ".poker", ".bingo", ".lotto")
    private val suspiciousTlds = listOf(
        ".vip", ".win", ".top", ".xyz", ".cc", ".club", ".game", ".games",
        ".app", ".site", ".online", ".fun", ".live", ".space", ".lat",
        ".cfd", ".sbs", ".cyou", ".icu", ".click", ".buzz", ".pw", ".gg", ".pro", ".store"
    )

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
        "iwildcasino", "iwildmedia", "88ouro", "qbnn4",
        "esportesdasorte", "betesporte", "h2bet", "realsbet", "mcgames", "bateubet",
        "bandbet", "sortenabet", "segurobet", "flabet", "faz1bet", "bullsbet",
        "jogodeouro", "apostaganha", "casadeapostas", "betwarrior", "betmotion",
        "playpix", "betpix365", "galerabet", "mrjack", "donald",
        "onabet", "esportiva", "betmgm", "reidopitaco", "pagol", "lottoland",
        "betboo", "parimatch", "duelbits", "gamdom", "csgoroll", "cloudbet",
        "bitcasino", "sportsbet", "fortunejack", "mbitcasino", "metaspins",
        "trustdice", "fairspin", "multibet", "br4bet", "betfast", "ganhabet",
        "betmais", "betclic", "winamax", "188bet", "888casino", "888poker",
        "888sport", "williamhill", "unibet", "ladbrokes", "paddypower", "skybet",
        "draftkings", "fanduel", "bovada", "betonline", "mybookie", "betvip",
        "bichopix", "jogodobicho", "tigrinhopix", "fortunepix", "slotsbr"
    )

    private val safeBetWords = Regex("(alphabet|alfabet|diabet|bethesd|elizabet|tibet|better|between|betray|bethel|sorbet|sherbet|gabinet|beterrab|betoneir|beta([^a-z]|$))", RegexOption.IGNORE_CASE)
    private val safeSlotWords = Regex("(sloth|timeslot|slotcar|slotted)", RegexOption.IGNORE_CASE)

    private val mediumTokens = listOf(
        "bet", "tigre", "tiger", "fortune", "slot", "jackpot", "spin", "crash",
        "mines", "plinko", "banca", "palpite", "odds", "jogo", "win", "pix", "saque"
    )

    fun fnv1a64(s: String): Long {
        var hash = -3750763034362895579L // 0xcbf29ce484222325uL.toLong()
        val bytes = s.toByteArray(Charsets.UTF_8)
        for (b in bytes) {
            hash = hash xor (b.toLong() and 0xFFL)
            hash *= 1099511628211L // 0x100000001b3L
        }
        return hash
    }

    fun ensureLoaded(context: Context) {
        if (assetsLoaded) return
        synchronized(loadLock) {
            if (assetsLoaded) return
            val appCtx = context.applicationContext

            try {
                exactBlocklist.addAll(ShieldPrefs.getLearnedDomains(appCtx))
            } catch (_: Exception) {}

            try {
                appCtx.assets.open("blocklist.json").use { stream ->
                    val jsonStr = stream.bufferedReader(Charsets.UTF_8).readText()
                    val arr = JSONObject(jsonStr).optJSONArray("domains")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val d = arr.optString(i, "").trim().lowercase().removePrefix("www.")
                            if (d.contains(".")) exactBlocklist.add(d)
                        }
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Nao carregou blocklist.json: ${e.message}")
            }

            try {
                appCtx.assets.open("blocklist-hashes.bin").use { raw ->
                    DataInputStream(BufferedInputStream(raw, 32768)).use { dis ->
                        val count = dis.readInt()
                        if (count in 1..2_000_000) {
                            val arr = LongArray(count)
                            for (i in 0 until count) {
                                arr[i] = dis.readLong()
                            }
                            megaHashes = arr
                            Log.i(TAG, "Mega blocklist offline carregada: $count dominios.")
                        }
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Nao carregou blocklist-hashes.bin: ${e.message}")
            }

            assetsLoaded = true
        }
    }

    fun getMegaCount(): Int = megaHashes.size

    fun extractRegistrableRoot(rawDomain: String): String {
        val clean = rawDomain.trim().lowercase().removePrefix("www.").removeSuffix(".")
        val parts = clean.split('.').filter { it.isNotEmpty() }
        if (parts.size <= 2) return clean
        val lastTwo = "${parts[parts.size - 2]}.${parts[parts.size - 1]}"
        return if (parts.size >= 3 && twoPartPublicSuffixes.contains(lastTwo)) {
            "${parts[parts.size - 3]}.$lastTwo"
        } else {
            lastTwo
        }
    }

    fun isSafeOrInfraDomain(rawDomain: String): Boolean {
        val host = rawDomain.trim().lowercase().removePrefix("www.").removeSuffix(".")
        if (host.isEmpty() || !host.contains(".")) return true
        if (matchesSet(host, allowlist) || matchesSet(host, infraAndSafeDomains) || matchesSet(host, dohBypassDomains)) {
            return true
        }
        return false
    }

    fun addBlockedDomains(domains: Collection<String>) {
        domains.forEach { d ->
            val clean = d.trim().lowercase().removePrefix("www.").removeSuffix(".")
            if (clean.contains(".") && !isSafeOrInfraDomain(clean)) {
                exactBlocklist.add(clean)
                val root = extractRegistrableRoot(clean)
                if (root.contains(".") && !isSafeOrInfraDomain(root)) {
                    exactBlocklist.add(root)
                }
            }
        }
    }

    fun isDohBypassDomain(rawDomain: String): Boolean {
        val host = rawDomain.trim().lowercase().removePrefix("www.").removeSuffix(".")
        if (host.isEmpty() || !host.contains(".")) return false
        return matchesSet(host, dohBypassDomains)
    }

    private fun matchesMegaHash(host: String): Boolean {
        val hashes = megaHashes
        if (hashes.isEmpty()) return false
        var current = host
        while (current.contains(".")) {
            if (Arrays.binarySearch(hashes, fnv1a64(current)) >= 0) {
                return true
            }
            val dot = current.indexOf('.')
            if (dot < 0 || dot + 1 >= current.length) break
            current = current.substring(dot + 1)
        }
        return false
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
        if (matchesMegaHash(host)) return true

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
        val registrableSld = extractRegistrableRoot(host).substringBefore(".")
        val targetLabels = listOf(registrableSld, firstLabel).filter { it.isNotEmpty() }.distinct()

        val hasExplicitBet = targetLabels.any { lbl ->
            val sldClean = lbl.replace(safeBetWords, "")
            Regex("(^|[-0-9])bet([-0-9]|$)", RegexOption.IGNORE_CASE).containsMatchIn(sldClean) ||
                Regex("(play|go|win|top|vip|br|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|game|jogo|slot|spin|live|online|casa|ona|estrela|vai|jon|luva|mr|pag|seguro|sorte|bateu|band|fla|faz|bulls|ganha|mais|nova|prime|turbo|master|alfa|b1|b2|f12|h2|7k)bet", RegexOption.IGNORE_CASE).containsMatchIn(sldClean) ||
                Regex("bet(play|go|win|top|vip|br|pix|fast|super|mega|max|pro|star|gold|ouro|real|cash|club|king|royal|lucky|sport|esporte|game|jogo|slot|spin|live|online|casa|ano|365|7k|77|88|99|nacional|esporte|fair|way|sson|boo|mgm|clic|warrior|motion|mais|park)", RegexOption.IGNORE_CASE).containsMatchIn(sldClean)
        }
        if (!matchedHigh && hasExplicitBet) score += 75
        if (!matchedHigh && targetLabels.any { it.replace(safeSlotWords, "").contains("slot", ignoreCase = true) }) score += 75

        val hasMirrorSuffix = targetLabels.any { Regex("^[a-z0-9]{3,16}-\\d{2,5}$").matches(it) }
        val hasInternalLeet = targetLabels.any { Regex("[a-z][013457][a-z]").containsMatchIn(it) }
        if (hasMirrorSuffix) score += 26
        if (hasInternalLeet && (hasMirrorSuffix || hasSuspTld || matchedHigh)) score += 32

        val labels = deLeetVariants(host.substringBeforeLast(".")).joinToString(" ")
        val mediumHits = mediumTokens.count { labels.contains(it) }
        if (mediumHits >= 2) score += 45 else if (mediumHits == 1) score += 22

        val hasNumbers = targetLabels.any { Regex("(777|888|999|365|555|77|88)").containsMatchIn(it) }
        if (targetLabels.any { Regex("(^|[^0-9])(777|888)($|[^0-9])").containsMatchIn(it) && !Regex("boeing|airbus|flight", RegexOption.IGNORE_CASE).containsMatchIn(it) }) {
            score += 55
        }
        if (hasNumbers && (mediumHits >= 1 || hasSuspTld)) score += 30

        if (targetLabels.any { Regex("^[a-z]{1,4}\\d{2,4}$").matches(it) } && hasSuspTld) {
            score += 42
        }

        return score >= 50
    }
}
