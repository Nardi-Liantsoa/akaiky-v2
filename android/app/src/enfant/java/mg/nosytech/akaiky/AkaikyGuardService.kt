package mg.nosytech.akaiky

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.telecom.TelecomManager
import android.os.SystemClock
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Garde du verrou (NAR-261) : service d'accessibilité de l'app enfant, activé une fois sur le
 * téléphone par le parent (le Device Owner ne peut pas l'activer seul).
 *
 * Device Owner : pendant le verrou, il referme les écrans de réglages ouverts depuis le composeur
 * (transfert d'appel, numéros bloqués…) et ramène l'app (règle : GuardPolicy.shouldClose). Il ne lit
 * que le paquet et la classe de la fenêtre qui s'ouvre.
 *
 * Mode simple (NAR-317, sans Device Owner) : en plus, il touche lui-même « OK » dans la boîte
 * « Épingler l'application ? » (seule boîte dont il lit le contenu, dans les 5 s qui suivent un
 * épinglage demandé par l'app), relit l'épinglage toutes les 200 ms pour ré-épingler (ou désépingler
 * pour un appel, KioskPolicy.partialPin), et referme menu d'arrêt, « mode sans échec », Réglages,
 * Play Store et installateur (GuardPolicy.partialAction). Rien pendant la sortie du parent. Jamais
 * rien d'écrit dans les journaux sur l'écran, hors le type d'un contournement.
 */
class AkaikyGuardService : AccessibilityService() {
    // Retours arrière rapprochés : un écran qui ne se ferme pas (retour intercepté) renvoie à l'accueil.
    private var backs = 0
    private var firstBackAt = 0L
    private val handler = Handler(Looper.getMainLooper())
    /** Dernier menu d'arrêt refermé (horloge monotone) : la boîte « mode sans échec » le suit. */
    private var powerMenuAt = 0L
    /** Épinglée au tour précédent (désépinglage sans raison : contournement noté). */
    private var wasPinned = false

    private val tick = object : Runnable {
        override fun run() {
            var next = IDLE_POLL_MS
            try { next = onTick() } catch (e: Exception) { Log.w(TAG, "Garde en échec", e) }
            handler.postDelayed(this, next)
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        current = java.lang.ref.WeakReference(this)
        handler.removeCallbacks(tick)
        handler.post(tick)
    }

    override fun onUnbind(intent: Intent?): Boolean {
        handler.removeCallbacks(tick)
        if (current?.get() === this) current = null
        // Garde coupée (réglages d'accessibilité) pendant le verrou du mode simple : contournement.
        try {
            val app = applicationContext
            if (Kiosk.isPartial(app) && Kiosk.isArmed(app) && !Kiosk.isUnlocked(app)) ProtectionEvents.report(app, ProtectionEvents.Kind.GUARD_OFF)
        } catch (e: Exception) { Log.w(TAG, "Garde en échec", e) }
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    /** Tour du mode simple ; rend le délai avant le suivant. */
    private fun onTick(): Long {
        val app = applicationContext
        if (!Kiosk.isPartial(app)) { wasPinned = false; return IDLE_POLL_MS }
        val now = SystemClock.elapsedRealtime()
        val pinned = Kiosk.isInLockTask(app)
        // Boîte d'épinglage : cherchée à chaque tour des 5 s qui suivent la demande (elle n'envoie pas
        // toujours d'événement de fenêtre).
        if (!pinned && GuardPolicy.shouldConfirmPin(GuardPolicy.SYSTEM_UI, pinAgo(now))) confirmPin()
        if (!Kiosk.isArmed(app)) {
            wasPinned = false
            // Épinglée sans verrou voulu (« OK » touché après le délai de l'assistant) : défait.
            if (pinned && (pinAgo(now) ?: Long.MAX_VALUE) > LATE_PIN_MS) Kiosk.unpin(app)
            // Pas encore protégé : lecture lente, sauf pendant une demande d'épinglage.
            return if (GuardPolicy.shouldConfirmPin(GuardPolicy.SYSTEM_UI, pinAgo(now))) KioskPolicy.PIN_POLL_MS else IDLE_POLL_MS
        }
        val inputs = Kiosk.pinInputs(app)
        if (wasPinned && !inputs.pinned && !inputs.parentWindow && inputs.inCall != true && inputs.exit == KioskPolicy.Exit.NONE && !inputs.sos) {
            ProtectionEvents.report(app, ProtectionEvents.Kind.UNPINNED)
        }
        wasPinned = inputs.pinned
        if (inputs.pinned) Kiosk.notePinned()
        when (KioskPolicy.partialPin(inputs)) {
            KioskPolicy.PinAction.PIN -> Kiosk.repin(app)
            KioskPolicy.PinAction.UNPIN -> Kiosk.unpin(app)
            KioskPolicy.PinAction.NONE -> {}
        }
        return KioskPolicy.PIN_POLL_MS
    }

    private fun pinAgo(now: Long): Long? = Kiosk.pinRequestedAt.takeIf { it > 0 }?.let { now - it }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        try {
            val app = applicationContext
            val pkg = event.packageName?.toString()
            val cls = event.className?.toString()
            if (Kiosk.isPartial(app)) { onPartialEvent(app, event, pkg, cls); return }
            val locked = Kiosk.isArmed(app) && !Kiosk.isUnlocked(app)
            if (!GuardPolicy.shouldClose(pkg, cls, locked, app.packageName, dialers(app))) return
            Log.i(TAG, "Écran de réglages refermé pendant le verrou")
            back(app)
        } catch (e: Exception) {
            Log.w(TAG, "Garde en échec", e)
        }
    }

    private fun onPartialEvent(app: Context, event: AccessibilityEvent, pkg: String?, cls: String?) {
        val now = SystemClock.elapsedRealtime()
        if (GuardPolicy.shouldConfirmPin(pkg, pinAgo(now)) && confirmPin()) return
        val locked = Kiosk.isArmed(app) && !Kiosk.isUnlocked(app)
        if (!locked) return
        val ctx = GuardPolicy.Partial(
            locked = true,
            pinned = Kiosk.isInLockTask(app),
            exit = Kiosk.exit(app),
            own = app.packageName,
            dialers = dialers(app),
            sincePowerMenuMs = powerMenuAt.takeIf { it > 0 }?.let { now - it },
            inCall = Kiosk.inCall(app),
            sos = Kiosk.sosActive(),
        )
        // Texte lu seulement pour une boîte générique du paquet `android` (« mode sans échec »).
        val text = if (pkg == "android") event.text.joinToString(" ") else null
        when (GuardPolicy.partialAction(pkg, cls, text, ctx)) {
            GuardPolicy.Action.BACK -> {
                if (GuardPolicy.isPowerMenu(pkg, cls)) {
                    powerMenuAt = now
                    ProtectionEvents.report(app, ProtectionEvents.Kind.POWER_MENU)
                } else if (GuardPolicy.isSafeModeDialog(pkg, cls, ctx.sincePowerMenuMs, text)) {
                    ProtectionEvents.report(app, ProtectionEvents.Kind.SAFE_MODE_ATTEMPT)
                }
                Log.i(TAG, "Écran refermé pendant le verrou (mode simple)")
                back(app)
            }
            GuardPolicy.Action.BRING_BACK -> Kiosk.bringToFront(app)
            GuardPolicy.Action.NONE -> {}
        }
    }

    /**
     * Retour arrière : l'écran est fermé (pas seulement caché, il reviendrait au prochain composeur).
     * Chaque écran interdit qui s'ouvre ensuite est refermé à son tour. Au-delà de 6 retours en 3 s :
     * accueil et app ramenée.
     */
    private fun back(app: Context) {
        val now = SystemClock.elapsedRealtime()
        if (now - firstBackAt > 3_000) { firstBackAt = now; backs = 0 }
        if (++backs <= 6) performGlobalAction(GLOBAL_ACTION_BACK)
        else { performGlobalAction(GLOBAL_ACTION_HOME); Kiosk.bringToFront(app) }
    }

    /**
     * Touche « OK » de la boîte d'épinglage : par l'identifiant du bouton (AOSP), sinon par son texte
     * dans une boîte de l'interface système qui parle d'épinglage. Vrai si touché.
     */
    private fun confirmPin(): Boolean {
        val roots = buildList {
            try { windows.forEach { w -> w.root?.let { add(it) } } } catch (e: Exception) { /* fenêtres illisibles */ }
            rootInActiveWindow?.let { add(it) }
        }
        for (root in roots) {
            if (root.packageName?.toString() != GuardPolicy.SYSTEM_UI) continue
            // Parcours de l'arbre plutôt que findAccessibilityNodeInfosBy* : sur Android 14 (émulateur),
            // ces recherches ne trouvent rien dans la fenêtre de la boîte, dont l'arbre est pourtant lisible.
            val nodes = ArrayList<AccessibilityNodeInfo>()
            collect(root, 0, nodes)
            nodes.firstOrNull { it.viewIdResourceName == GuardPolicy.PIN_BUTTON_ID }?.let { if (click(it)) return true }
            if (!GuardPolicy.isPinBox(nodes.map { it.text?.toString() })) continue
            for (n in nodes) if (GuardPolicy.isPinButtonText(n.text?.toString()) && click(n)) return true
        }
        return false
    }

    /** Nœuds d'une fenêtre, en profondeur bornée (la boîte d'épinglage en a une dizaine). */
    private fun collect(node: AccessibilityNodeInfo?, depth: Int, out: MutableList<AccessibilityNodeInfo>) {
        if (node == null || depth > MAX_DEPTH || out.size >= MAX_NODES) return
        out.add(node)
        for (k in 0 until node.childCount) collect(node.getChild(k), depth + 1, out)
    }

    private fun click(node: AccessibilityNodeInfo): Boolean {
        var n: AccessibilityNodeInfo? = node
        while (n != null) {
            if (n.isClickable && n.isEnabled) {
                val ok = n.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                if (ok) Log.i(TAG, "Épinglage confirmé par la garde")
                return ok
            }
            n = n.parent
        }
        return false
    }

    override fun onInterrupt() {}

    companion object {
        private const val TAG = "AkaikyGuard"
        /** Hors mode simple, ou verrou non voulu : relecture lente. */
        private const val IDLE_POLL_MS = 2_000L
        /** Épinglée sans verrou voulu plus de 12 s après la demande (au-delà des 10 s de KioskPlugin.pin) : défaite. */
        private const val LATE_PIN_MS = 12_000L
        /** Bornes du parcours d'une fenêtre de l'interface système. */
        private const val MAX_DEPTH = 12
        private const val MAX_NODES = 200

        /** Garde liée en ce moment (pour la couper elle-même, NAR-347). */
        @Volatile private var current: java.lang.ref.WeakReference<AkaikyGuardService>? = null

        /**
         * Retrait demandé par le parent, téléphone ouvert (NAR-347) : la garde se coupe elle-même
         * (`disableSelf`, retirée des réglages d'accessibilité). Faux si elle n'est pas liée.
         */
        fun disable(): Boolean {
            val g = current?.get() ?: return false
            return try { g.disableSelf(); true } catch (e: Exception) { Log.w(TAG, "Garde non coupée", e); false }
        }

        private fun dialers(context: Context): Set<String> {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            val system = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) telecom?.systemDialerPackage else null
            return setOfNotNull(telecom?.defaultDialerPackage, system)
        }

        /** Garde activée dans les réglages d'accessibilité ET liée par le système (en marche). */
        /** Garde activée dans les réglages d'accessibilité, liée ou non par le système. */
        fun isSwitchedOn(context: Context): Boolean {
            val me = ComponentName(context, AkaikyGuardService::class.java)
            val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            return enabled.split(':').any { it.equals(me.flattenToString(), ignoreCase = true) }
        }

        fun isEnabled(context: Context): Boolean {
            val me = ComponentName(context, AkaikyGuardService::class.java)
            if (!isSwitchedOn(context)) return false
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager ?: return false
            return am.getEnabledAccessibilityServiceList(android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                .any { it.resolveInfo?.serviceInfo?.let { s -> ComponentName(s.packageName, s.name) } == me }
        }
    }
}
