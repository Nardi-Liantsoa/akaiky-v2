package mg.nosytech.akaiky

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaPlayer
import java.io.File
import android.util.Log
import kotlin.math.PI
import kotlin.math.sign
import kotlin.math.sin

/**
 * Sirène du SOS (NAR-151) : son synthétisé ici (balayage 650 → 1350 Hz aller-retour en
 * une seconde, onde à moitié carrée pour porter loin), aucun fichier ni droit d'auteur.
 * Flux « alarme » poussé au maximum (le volume d'avant est rendu à l'arrêt) : sonne même
 * téléphone en silencieux. Mise en pause pendant un appel (on ne s'entendrait pas).
 *
 * Son choisi en mode parent (NAR-331, SirenSound) : joué en boucle par MediaPlayer, mêmes flux,
 * volume et règles ; toute erreur (préparation, lecture) bascule aussitôt sur le son synthétisé,
 * un SOS n'est jamais muet. `sound` : copie privée à jouer (défaut : celle gardée ; null : synthétisé).
 * `uri` (NAR-336, écoute seulement) : son du téléphone lu directement, avant tout choix.
 * `savedVolume` : volume d'avant ce SOS, gardé par le service pour une reprise après la mort du
 * processus (sinon le maximum poussé serait « rendu »). Une seule source joue à la fois.
 */
class Siren(context: Context, private val sound: File? = SirenSound.get(context), private val uri: android.net.Uri? = null, private val savedVolume: Int? = null) {
    private val app = context.applicationContext
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var track: AudioTrack? = null
    private var player: MediaPlayer? = null
    /** Source réellement jouée : "sound" (son choisi) ou "synth" (sirène Akaiky) ; null avant start. */
    var source: String? = null
        private set
    private var previousVolume = -1
    var playing = false
        private set
    private var stopped = false
    val isStopped get() = stopped

    /** `play` faux : sirène prête mais muette (un appel est peut-être en cours), `resume` la lance. */
    fun start(play: Boolean = true) {
        if (track != null || player != null || stopped) return
        try {
            previousVolume = SirenGate.volumeToRestore(savedVolume, audio.getStreamVolume(AudioManager.STREAM_ALARM))
            audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
        } catch (e: Exception) {
            Log.w(TAG, "Volume de l'alarme illisible", e)
        }
        if (uri != null && startSound(play) { it.setDataSource(app, uri) }) return
        if (uri == null && sound != null && startSound(play) { it.setDataSource(sound.path) }) return
        startSynth(play)
    }

    /** Son choisi, en boucle sur le flux alarme ; faux (rien ne joue) au moindre échec. */
    private fun startSound(play: Boolean, setSource: (MediaPlayer) -> Unit): Boolean {
        val p = MediaPlayer()
        return try {
            p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            setSource(p)
            p.isLooping = true
            // Erreur en cours de lecture : le son synthétisé prend le relais, à l'état de pause près.
            p.setOnErrorListener { mp, what, extra ->
                Log.w(TAG, "Son de la sirène en erreur ($what/$extra) : sirène Akaiky")
                val wasPlaying = playing
                try { mp.release() } catch (e: Exception) { }
                if (player === mp) player = null
                if (!stopped) startSynth(play = wasPlaying)
                true
            }
            p.prepare()
            if (play) p.start()
            player = p
            playing = play
            source = "sound"
            Log.i(TAG, "Sirène lancée (son choisi)")
            true
        } catch (e: Exception) {
            Log.w(TAG, "Son de la sirène illisible : sirène Akaiky", e)
            try { p.release() } catch (e2: Exception) { }
            false
        }
    }

    /** `play` faux : prête mais muette (sirène en pause pendant un appel), `resume` la lance. */
    private fun startSynth(play: Boolean = true) {
        try {
            val pcm = samples()
            val t = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(pcm.size * 2)
                .build()
            t.write(pcm, 0, pcm.size)
            t.setLoopPoints(0, pcm.size, -1)
            if (play) t.play()
            track = t
            playing = play
            source = "synth"
            Log.i(TAG, "Sirène lancée")
        } catch (e: Exception) {
            Log.w(TAG, "Sirène impossible", e)
        }
    }

    fun pause() {
        if (!playing) return
        try { track?.pause() } catch (e: Exception) { }
        try { player?.pause() } catch (e: Exception) { }
        playing = false
    }

    fun resume() {
        if (stopped || playing || (track == null && player == null)) return
        try { track?.play(); player?.start(); playing = true } catch (e: Exception) { }
    }

    fun stop() {
        if (stopped) return
        stopped = true
        playing = false
        try { track?.stop() } catch (e: Exception) { }
        track?.release()
        track = null
        try { player?.stop() } catch (e: Exception) { }
        try { player?.release() } catch (e: Exception) { }
        player = null
        if (previousVolume >= 0) try { audio.setStreamVolume(AudioManager.STREAM_ALARM, previousVolume, 0) } catch (e: Exception) { }
        Log.i(TAG, "Sirène arrêtée")
    }

    private fun samples(): ShortArray {
        val n = RATE
        val out = ShortArray(n)
        var phase = 0.0
        for (i in 0 until n) {
            val x = i.toDouble() / n
            val f = 650 + 700 * (if (x < 0.5) x * 2 else (1 - x) * 2)
            phase += 2 * PI * f / RATE
            val s = sin(phase)
            out[i] = ((0.6 * sign(s) + 0.4 * s) * 0.9 * Short.MAX_VALUE).toInt().toShort()
        }
        return out
    }

    companion object {
        private const val TAG = "AkaikySos"
        private const val RATE = 22050
    }
}
