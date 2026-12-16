import { loadConfig } from './config.js'
import { createPool, migrate, verifySchema } from './db.js'
import { createMailer } from './mailer.js'
import { buildApp } from './app.js'
import { startJobs } from './jobs.js'
import { createPushProvider } from './push.js'

const config = loadConfig()
const db = createPool(config.databaseUrl)

// La base peut démarrer après l'application (et un redémarrage de la base ne
// doit pas tuer l'API) : on réessaie. En mode `verify`, l'application ne joue
// aucune migration : elle vérifie qu'elles sont passées, inchangées (empreinte), et
// que son rôle SQL n'est pas privilégié (voir ops/runtime-role.sql).
async function waitForDb(log) {
  for (let i = 1; ; i++) {
    try {
      if (config.migrations !== 'verify') {
        const { backfilled } = await migrate(db)
        // Confiance au premier usage : fichiers présents pris pour référence, sans contrôle possible.
        if (backfilled.length) log.warn({ migrations: backfilled }, 'empreintes de migration enregistrées comme référence (premier usage)')
        return
      }
      const { unchecked } = await verifySchema(db)
      // Empreintes absentes : acceptées, enregistrées au prochain migrate (propriétaire).
      if (unchecked.length) log.warn({ migrations: unchecked }, 'migrations sans empreinte : lancer server/bin/migrate.js')
      return
    } catch (e) {
      // Migration modifiée après application : aucun nouvel essai n'y changera rien.
      if (i >= 30 || e.code === 'MIGRATION_DRIFT') throw e
      log.warn({ attempt: i, err: e.message }, 'base indisponible, nouvel essai')
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
}

const mailLog = { info: (obj, msg) => console.log(JSON.stringify({ level: 30, time: Date.now(), msg, ...obj })) }
const app = await buildApp({ config, db, mailer: createMailer(config, mailLog), dbReady: false })
// Écoute immédiate : /health répond même si la base n'est pas encore là.
await app.listen({ port: config.port, host: '0.0.0.0' })
// Purge à échéance (NAR-153) et file push (NAR-141) : lancées une fois la base prête, arrêtée avec l'API.
// Rien n'est lancé si l'arrêt a déjà commencé.
let stopJobs = async () => {}
let stopping = false
waitForDb(app.log).then(() => {
  if (stopping) return
  app.dbReady = true; app.log.info('base prête'); stopJobs = startJobs(db, app.log, { push: { provider: createPushProvider(config.push), config }, databaseUrl: config.databaseUrl, presence: app.presence })
})
  .catch((e) => { app.log.fatal({ err: e.message }, 'base injoignable'); process.exit(1) })

// Arrêt propre sur SIGTERM (NosyHost, docker stop) : PID 1 dans le conteneur.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, async () => {
    stopping = true
    app.log.info({ sig }, 'arrêt')
    // HTTP cesse d'accepter tout de suite, même pendant une purge (jusqu'à 10 min) ;
    // le pool ne ferme qu'une fois le tour de purge en cours fini.
    try {
      await Promise.all([app.close(), stopJobs()])
      // Pings reçus pendant la fermeture (NAR-316) : écrits avant de fermer le pool.
      await app.presence.flush().catch(() => {})
      await db.end()
    } finally { process.exit(0) }
  })
}
