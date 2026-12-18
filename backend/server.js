import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { initializeDatabase, pool } from './db.js'
import portfolioRoutes from './routes/portfolioRoutes.js'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 5000

app.use(cors())
app.use(express.json())

app.use('/api', portfolioRoutes)
app.use('/api/portfolio', portfolioRoutes)
app.get('/', (req, res) => res.json({ message: 'Portfolio API running' }))

async function start() {
    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required. Configure your PostgreSQL connection before starting the API.')
    }
    if (!process.env.JWT_SECRET) {
        throw new Error('JWT_SECRET is required. Configure a strong secret before starting the API.')
    }

    await initializeDatabase()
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
