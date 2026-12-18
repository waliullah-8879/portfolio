import dotenv from 'dotenv'
import { pool } from './db.js'
import app, { initializeAppDatabase } from './index.js'

dotenv.config()

const PORT = process.env.PORT || 5000

async function start() {
    await initializeAppDatabase()
    const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`))

    const shutdown = async () => {
        server.close(async () => {
            await pool.end()
            process.exit(0)
        })
    }
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
}

start().catch(async error => {
    console.error('Unable to start the portfolio API:', error.message)
    await pool.end()
    process.exitCode = 1
})
