package mg.nosytech.akaiky

/**
 * Notification de l'app parent construite par la coque (NAR-311), règle pure (testée sur la JVM).
 *
 * Le serveur (server/src/push-texts.js, `native: true`) envoie à une coque qui l'a déclaré
 * (`nativeDisplay` de PUT /api/push/token) un message « data » : type, identifiant, textes déjà
 * traduits (prénom seul), canal, étiquette, texte de l'écran verrouillé et libellés des boutons.
 * Tout est relu ici dans une liste fermée : type connu, identifiants au format uuid, canal connu,
 * boutons permis pour ce type seulement. Rien d'autre ne passe dans l'intent qui ouvre l'app.
 */
data class ParentNotificationSpec(
    val type: String,
    val title: String,
    val body: String,
    val channel: String,
    /** Étiquette de la notification : une par alerte SOS (`sos-<id>`, retirée par l'app), sinon par ressource. */
    val tag: String,
    val lockTitle: String,
    val lockBody: String,
    /** Boutons (identifiant de la liste fermée, libellé), dans l'ordre du serveur. */
    val actions: List<Pair<String, String>>,
    /** Extras de l'intent ouvert au toucher : lus par le greffon Firebase (`google.message_id`) et l'écran. */
    val extras: Map<String, String>,
) {
    val urgent get() = type == "sos"

    /** Extras d'un toucher (`action` nul) ou d'un bouton ; un bouton retire aussi la notification. */
    fun extrasFor(action: String?): Map<String, String> =
        if (action == null) extras else extras + mapOf(ParentNotification.EXTRA_ACTION to action, ParentNotification.EXTRA_CANCEL_TAG to tag)
}

object ParentNotification {
    const val SOS_CHANNEL = "sos"
    const val DEFAULT_CHANNEL = "alertes"
    const val EXTRA_ACTION = "action"
    const val EXTRA_CANCEL_TAG = "akaiky.cancel_tag"
    /** Clé qui fait reconnaître le toucher par le greffon Firebase (notificationActionPerformed). */
    const val EXTRA_MESSAGE_ID = "google.message_id"

    private val VISIBLE = setOf("message", "battery_low", "sim_absent", "silent", "sos", "sos_cancelled", "test")
    private val ACTIONS = mapOf("sos" to listOf("call", "coming"), "message" to listOf("read", "call"))
    private val UUID = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val SOS_TAG = Regex("^sos-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private const val MAX_TEXT = 200
    private const val MAX_LABEL = 40

    private fun clean(v: String?, max: Int): String? =
        v?.replace(Regex("[\\u0000-\\u001f\\u007f]"), " ")?.trim()?.take(max)?.takeIf { it.isNotEmpty() }

    /** Null : pas une notification de la coque (réveil, notification ordinaire, données invalides). */
    fun from(data: Map<String, String>, messageId: String?): ParentNotificationSpec? {
        val type = data["type"]?.takeIf { it in VISIBLE } ?: return null
        val title = clean(data["title"], MAX_TEXT) ?: return null
        val body = clean(data["body"], MAX_TEXT) ?: ""
        val id = data["id"]?.takeIf { UUID.matches(it) }?.lowercase()
        val child = data["child"]?.takeIf { type == "message" && UUID.matches(it) }?.lowercase()
        val channel = data["channel"]?.takeIf { it == SOS_CHANNEL || it == DEFAULT_CHANNEL } ?: DEFAULT_CHANNEL
        val tag = data["tag"]?.takeIf { type.startsWith("sos") && SOS_TAG.matches(it) }?.lowercase()
            ?: "akaiky-$type-${id ?: "0"}"
        val actions = if (id == null) emptyList() else ACTIONS[type].orEmpty()
            .filter { it != "call" || type != "message" || child != null }
            .mapNotNull { a -> clean(data["a_$a"], MAX_LABEL)?.let { a to it } }
        val extras = buildMap {
            put(EXTRA_MESSAGE_ID, messageId?.takeIf { it.isNotBlank() } ?: tag)
            put("type", type)
            id?.let { put("id", it) }
            child?.let { put("child", it) }
        }
        return ParentNotificationSpec(
            type = type,
            title = title,
            body = body,
            channel = channel,
            tag = tag,
            lockTitle = clean(data["lock_title"], MAX_TEXT) ?: "Akaiky",
            lockBody = clean(data["lock_body"], MAX_TEXT) ?: "",
            actions = actions,
            extras = extras,
        )
    }
}
